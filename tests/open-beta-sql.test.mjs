import test from 'node:test'
import assert from 'node:assert/strict'
import {openBetaDatabase,installSource,enablePublic,seedAccount,setActor,complete,emailMetadata,id} from './fixtures/open-beta-db.mjs'
const q=async(db,sql,args=[])=> (await db.query(sql,args)).rows
const owner=db=>db.query("select set_config('request.jwt.claims','{}',false)")
test('migration64 real SQL: default closure, public enrollment, exact legal choices and pending isolation',{timeout:120000},async t=>{
 const db=await openBetaDatabase();t.after(()=>db.close());await installSource(db)
 await t.test('exact source executes in actual postgres17 and leaves policy closed',async()=>{
  assert.equal((await q(db,'select current_database() as db'))[0].db,'postgres');assert.deepEqual((await q(db,'select public.get_public_registration_policy() as value'))[0].value,{mode:'public_open_beta',enabled:false,google_enabled:false})
  for(const google of [true,false])await assert.rejects(seedAccount(db,{google}),/Registration is closed/)
  assert.equal((await q(db,'select count(*)::int as n from auth.users'))[0].n,0)
 })
 await t.test('client cannot open policy or grant itself registration',async()=>{
  await db.exec('set role anon');await assert.rejects(db.exec("update private.public_registration_policy set enabled=true"));await assert.rejects(db.exec("select private.configure_public_registration(true,true,null,null,null,null,gen_random_uuid(),'owner-approved-public-open-beta-registration')"));await db.exec('reset role')
 })
 await enablePublic(db)
 await t.test('public email/password registration needs no invitation and records both policies',async()=>{
  const a=await seedAccount(db,{n:1});assert.equal((await q(db,'select count(*)::int as n from private.beta_invitations'))[0].n,0)
  assert.equal((await q(db,'select count(*)::int as n from private.beta_admissions'))[0].n,1)
  assert.equal((await q(db,'select count(*)::int as n from private.operational_baselines'))[0].n,0)
  const r=(await q(db,'select * from private.public_registration_records where user_id=$1',[a.user]))[0];assert.equal(r.state,'complete');assert.ok(r.terms_document&&r.privacy_document)
  assert.equal((await q(db,'select count(*)::int as n from public.legal_acceptances'))[0].n,1)
 })
 for(const [name,patch]of [['minor',{birth_date:'2020-01-01'}],['missing_birth',{birth_date:null}],['non_iso',{birth_date:'1/1/1990'}],['age_string',{age_confirmed:'true'}],['terms_string',{terms_accepted:'true'}],['privacy_string',{privacy_acknowledged:'true'}],['privacy_missing',{privacy_acknowledged:false}],['stale_terms',{terms_version:'dev-old'}],['stale_privacy',{privacy_version:'dev-old'}],['hash_mismatch',{privacy_sha256:'c'.repeat(64)}]])await t.test('email direct API cannot bypass '+name,async()=>{
  const metadata=emailMetadata(patch),event={user:{email:'synthetic@example.invalid',app_metadata:{provider:'email'},user_metadata:metadata}}
  const result=(await q(db,'select private.check_signup_age($1) as value',[event]))[0].value;assert.equal(result.error.http_code,403)
  await assert.rejects(seedAccount(db,{n:200,metadata}));assert.equal((await q(db,'select count(*)::int as n from auth.users where id=$1',[id(200)]))[0].n,0)
 })
 let google
 await t.test('Google identity remains pending with no profile, admission or access',async()=>{
  google=await seedAccount(db,{n:2,google:true,metadata:{birth_date:'1900-01-01',terms_accepted:true}})
  for(const table of ['public.profiles','private.beta_admissions'])assert.equal((await q(db,`select count(*)::int as n from ${table} where ${table==='public.profiles'?'id':'user_id'}=$1`,[google.user]))[0].n,0)
  await setActor(db,google.user,google.session);await assert.rejects(q(db,'select private.matching_verified_user()'));assert.equal((await q(db,'select private.privacy_available($1) as ok',[google.user]))[0].ok,false)
  await db.exec('set role authenticated');assert.equal((await q(db,'select count(*)::int as n from public.profiles'))[0].n,0);await assert.rejects(q(db,'insert into public.profiles(id,birth_date) values($1,\'1990-01-01\')',[google.user]));await assert.rejects(q(db,'select * from private.public_registration_records'));await db.exec('reset role')
 })
 for(const [name,index,value] of [['underage',0,'2020-01-01'],['age_refusal',5,false],['terms_refusal',6,false],['privacy_refusal',7,false],['stale_terms',1,'stale'],['stale_privacy',3,'stale'],['wrong_hash',4,'c'.repeat(64)],['no_request',8,null]])await t.test('Google completion refuses '+name,async()=>{
  await assert.rejects(complete(db,{overrides:[[index,value]]}));assert.equal((await q(db,'select state from private.public_registration_records where user_id=$1',[google.user]))[0].state,'pending')
 })
 await t.test('stale/revoked session cannot complete',async()=>{
  await setActor(db,google.user,id(999999));await assert.rejects(complete(db),/current verified session/);await setActor(db,google.user,google.session)
 })
 await t.test('unverified Google identity cannot complete despite Auth confirmation',async()=>{
  await q(db,"update auth.identities set identity_data=jsonb_set(identity_data,'{email_verified}','false') where user_id=$1",[google.user]);await assert.rejects(complete(db),/verified Google registration/)
  await q(db,"update auth.identities set identity_data=jsonb_set(identity_data,'{email_verified}','true') where user_id=$1",[google.user])
 })
 await t.test('completion is atomic and idempotent; competing payload cannot overwrite',async()=>{
  const r=(await complete(db)).rows[0].value;assert.deepEqual(r,{state:'complete',recorded:true});assert.deepEqual((await complete(db)).rows[0].value,r)
  await assert.rejects(complete(db,{request:id(1001)}),/request changed/)
  assert.equal((await q(db,'select count(*)::int as n from public.profiles where id=$1',[google.user]))[0].n,1)
  assert.equal((await q(db,'select count(*)::int as n from private.beta_admissions where user_id=$1',[google.user]))[0].n,1)
  assert.equal((await q(db,'select count(*)::int as n from private.matching_participation'))[0].n,0)
 })
 await t.test('closed registration preserves existing Google authentication availability',async()=>{
  await owner(db);await q(db,"select private.configure_public_registration(false,true,null,null,null,null,$1,'close-public-registration')",[id(109)])
  assert.deepEqual((await q(db,'select public.get_public_registration_policy() as value'))[0].value,{mode:'public_open_beta',enabled:false,google_enabled:true})
  await assert.rejects(seedAccount(db,{n:3,google:true}),/Registration is closed/);await assert.rejects(seedAccount(db,{n:3}),/Registration is closed/)
  await setActor(db,google.user,google.session);assert.equal((await q(db,'select public.get_public_registration_status() as value'))[0].value.state,'complete')
 })
 await t.test('policy cannot be enabled with old invited documents or null hashes',async()=>{
  await owner(db);await assert.rejects(q(db,"select private.configure_public_registration(true,true,'old',$1,'old',$2,$3,'owner-approved-public-open-beta-registration')",['a'.repeat(64),'b'.repeat(64),id(1)]))
  await assert.rejects(q(db,"select private.configure_public_registration(true,true,'beyuno-terms-en-open-beta-v1',null,'beyuno-privacy-en-open-beta-v1',null,$1,'owner-approved-public-open-beta-registration')",[id(1)]))
 })
 await t.test('fresh Google OAuth AMR passes only actual matching verified identity',async()=>{
  const amr=[{method:'oauth',timestamp:Math.floor(Date.now()/1000)}];await setActor(db,google.user,google.session,amr)
  assert.equal((await q(db,'select private.public_registration_recent_google($1) as ok',[google.user]))[0].ok,true)
  await setActor(db,google.user,google.session,[{method:'oauth',timestamp:1}]);assert.equal((await q(db,'select private.public_registration_recent_google($1) as ok',[google.user]))[0].ok,false)
  await setActor(db,id(1),id(9001),amr);assert.equal((await q(db,'select private.public_registration_recent_google($1) as ok',[id(1)]))[0].ok,false)
 })
 await t.test('bounded pending expiry revokes access and queues existing erasure without claiming success',async()=>{
  await owner(db);await q(db,"select private.configure_public_registration(true,true,'beyuno-terms-en-open-beta-v1',$1,'beyuno-privacy-en-open-beta-v1',$2,$3,'owner-approved-public-open-beta-registration')",['a'.repeat(64),'b'.repeat(64),id(103)])
  const a=await seedAccount(db,{n:4,google:true});await q(db,"update private.public_registration_records set pending_until=clock_timestamp()-interval '1 second' where user_id=$1",[a.user]);const result=(await q(db,'select private.expire_pending_public_registrations(1) as value'))[0].value
  assert.deepEqual(result,{expired:1,auth_erasure_complete:false,operator_followup_required:true});assert.equal((await q(db,'select count(*)::int as n from auth.sessions where user_id=$1',[a.user]))[0].n,0);assert.equal((await q(db,'select count(*)::int as n from private.account_deletions where user_id=$1',[a.user]))[0].n,1)
  assert.equal((await q(db,'select count(*)::int as n from auth.users where id=$1',[a.user]))[0].n,1)
 })
 await t.test('production matching and push seals remain false; immutable evidence is protected',async()=>{
  await owner(db);assert.equal((await q(db,'select production_enabled from private.operational_boundary'))[0].production_enabled,false);assert.equal((await q(db,'select enabled from private.notification_config'))[0].enabled,false)
  await assert.rejects(q(db,'delete from private.public_registration_events'),/immutable/)
  assert.equal((await q(db,'select count(*)::int as n from private.beta_invitations'))[0].n,0)
 })
})
