import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {messagingFixture,sendSql,member,owner,q,setRelative,protectedData,assertMessagingClean} from '../scripts/messaging-acceptance.mjs'
import {psql,auth,clockSql} from '../scripts/matching-synthetic-publication-fixtures.mjs'
import {beginFixture,authenticatedClient,finishFixture} from '../scripts/chat-local-fixture.mjs'
import {enroll,prepareProfiles,checkDisclosure,fixtureAge,disclosureSql} from '../scripts/profile-disclosure-fixtures.mjs'

const denied=async(u,cid)=>assert.equal((await member(u,disclosureSql(cid),true)).stderr.match(/ERROR:\s+([0-9A-Z]{5}):/)?.[1],'42501')
const read=async(u,cid)=>JSON.parse(await member(u,disclosureSql(cid)))
const sqlDenied=async sql=>assert.equal((await psql(sql,{role:null,raw:true})).stderr.match(/ERROR:\s+([0-9A-Z]{5}):/)?.[1],'42501')
const add=async(m,u,n)=>{if(n)await member(u,Array.from({length:n},()=>sendSql(m.conversation,'Hello!',randomUUID())).join(''))}

test('automatic disclosure: real database grants, milestones, enrollment and lifecycle',{
 skip:process.env.RUN_LOCAL_MATCHING_DB_TESTS!=='1',timeout:900000,
},async t=>{
 const before=await protectedData();assert.equal(before.users.count,6)
 assert.equal(await owner('select count(*) from private.profile_disclosure_enrollments;'),'0')
 await messagingFixture(async f=>{
  const [m,unequal,blocked,suspended,deleting,excluded,revoked]=f.matches
  await prepareProfiles(f,m)
  await t.test('unreleased/scheduled conversation denies disclosure even with fixture enrollment',async()=>{
   await enroll(f);await denied(m.low,m.conversation)
  })
  await setRelative(f,'p.activation_at')
  const age=await fixtureAge(m)
  let self=0,other=0
  for(const [a,b,level] of [[0,0,0],[3,2,1],[6,4,2],[9,6,3],[12,8,4]])await t.test(`level ${level}: ${a}+${b}, exact peer field allowlist and no photos`,async()=>{
   await add(m,m.low,a-self);await add(m,m.high,b-other);self=a;other=b
   for(const [i,u] of [m.low,m.high].entries())checkDisclosure(await read(u,m.conversation),level,{name:i?'River':'Sky',bio:i?'Quiet trails and books.':'Music and long walks.',age})
  })
  await t.test('9+1 remains anonymous despite the total threshold',async()=>{
   await add(unequal,unequal.low,9);await add(unequal,unequal.high,1)
   checkDisclosure(await read(unequal.low,unequal.conversation),0)
  })
  await t.test('null/blank bio is omitted; current allowed profile edits are reflected',async()=>{
   for(const bio of ['null',q('   ')]){
    await owner(`update public.profiles set bio=${bio} where id=${q(m.high)};`)
    checkDisclosure(await read(m.low,m.conversation),4,{name:'Sky',bio:null,age})
   }
   await prepareProfiles(f,m)
  })
  await t.test('a missing peer profile returns no invented values (rolled-back synthetic deletion)',async()=>{
   // Fixture inputs were admitted on a future synthetic round date. Advance the
   // EXISTING private history clock for this rollback, rather than moving it back.
   const result=await owner(clockSql(f,'20:04',`delete from public.profiles where id=${q(m.high)};`)+auth(m.low,disclosureSql(m.conversation))+'rollback;')
   checkDisclosure(JSON.parse(result.split('\n').at(-1)),4,{absent:true})
  })
  await t.test('null first name, date of birth and bio are omitted (rolled-back incomplete synthetic profile)',async()=>{
   const result=await owner(clockSql(f,'20:04',`update public.profiles set onboarding_completed_at=null,first_name=null,birth_date=null,bio=null where id=${q(m.high)};`)+auth(m.low,disclosureSql(m.conversation))+'rollback;')
   checkDisclosure(JSON.parse(result.split('\n').at(-1)),4,{absent:true})
  })
  await t.test('peer full-profile RLS remains closed; no private column grants or new public table',async()=>{
   assert.equal(await member(m.low,`select count(*) from public.profiles where id=${q(m.high)};`),'0')
   assert.equal(await owner(`select relrowsecurity from pg_class where oid='private.profile_disclosure_enrollments'::regclass;`),'t')
   assert.equal(await owner(`select count(*) from pg_publication_tables where schemaname='private' and tablename='profile_disclosure_enrollments';`),'0')
   for(const role of ['anon','authenticated','service_role','matching_shadow_worker']){
    for(const op of ['select count(*) from','delete from','update']){
     const sql=op==='update'?'update private.profile_disclosure_enrollments set revoked_at=null':`${op} private.profile_disclosure_enrollments`
     await sqlDenied(`set local role ${role};${sql};`)
    }
    await sqlDenied(`set local role ${role};insert into private.profile_disclosure_enrollments select * from private.profile_disclosure_enrollments;`)
    await sqlDenied(`set local role ${role};select private.profile_disclosure_enroll_fixture(${q(f.round)},${q(m.low)});`)
    await sqlDenied(`set local role ${role};select private.profile_disclosure_cleanup_fixture(${q(f.round)});`)
    if(role!=='authenticated'){
     await sqlDenied(`set local role ${role};${disclosureSql(m.conversation)}`)
     await sqlDenied(`set local role ${role};select public.revoke_profile_disclosure_enrollment();`)
    }
   }
  })
  await t.test('nonmember, unknown/null conversation and anonymous JWT deny neutrally',async()=>{
   await denied(unequal.low,m.conversation);await denied(m.low,randomUUID())
   await sqlDenied(`set local role authenticated;select public.get_conversation_disclosure(null);`)
   const r=await member(m.low,'select public.get_conversation_disclosure(null);',true)
   assert.match(r.stderr,/42501/)
  })
  await t.test('trusted enrollment rejects out-of-scope identities even when given a valid fixture round',async()=>{
   // Never select or exercise a protected developer account, even for denial.
   await sqlDenied(`select private.profile_disclosure_enroll_fixture(${q(f.round)},${q(randomUUID())});`)
   assert.equal(await owner(`select count(*) from private.profile_disclosure_enrollments where not(user_id=any(array[${f.users.map(u=>q(u)+'::uuid').join(',')}]));`),'0')
  })
  await t.test('own revocation is private, idempotent and bilateral; trusted replay cannot reenroll',async()=>{
   await member(revoked.low,'select public.revoke_profile_disclosure_enrollment();')
   await member(revoked.low,'select public.revoke_profile_disclosure_enrollment();')
   await enroll(f,[revoked.low])
   assert.equal(await owner(`select revision=2 and revoked_at is not null from private.profile_disclosure_enrollments where user_id=${q(revoked.low)};`),'t')
   await denied(revoked.low,revoked.conversation);await denied(revoked.high,revoked.conversation)
   await sqlDenied(`update private.profile_disclosure_enrollments set revoked_at=null where user_id=${q(revoked.low)};`)
   // Revocation does not change immutable messages or the separate progress API.
   assert.equal(JSON.parse(await member(revoked.high,`select public.get_conversation_reveal_progress(${q(revoked.conversation)});`)).unlocked_level,0)
  })
  await t.test('Block denies both members immediately; Unblock cannot resurrect disclosure',async()=>{
   await read(blocked.low,blocked.conversation)
   await owner(clockSql(f,'20:01',auth(blocked.low,`select public.block_matching_user(${q(blocked.high)},1,gen_random_uuid());`)))
   await denied(blocked.low,blocked.conversation);await denied(blocked.high,blocked.conversation)
   await owner(clockSql(f,'20:02',auth(blocked.low,`select public.unblock_matching_user(${q(blocked.high)},2,gen_random_uuid());`)))
   await denied(blocked.low,blocked.conversation)
  })
  for(const [c,column] of [[suspended,'suspended_at'],[deleting,'deleting_at'],[excluded,'safety_excluded']])await t.test(`${column}: both directions denied without exposing restriction`,async()=>{
   await read(c.low,c.conversation)
   await owner(clockSql(f,'20:03',`update private.matching_account_state set ${column}=${column==='safety_excluded'?'true':'clock_timestamp()'} where user_id=${q(c.high)};`))
   await denied(c.low,c.conversation);await denied(c.high,c.conversation)
  })
  await t.test('mutual Keep preserves disclosure on the same permanent conversation; End denies both',async()=>{
   for(const u of [m.low,m.high])await member(u,`select public.set_match_vote(${q(m.match)},'keep',0,gen_random_uuid());`)
   await setRelative(f,'p.expires_at');assert.equal(await owner(`select private.lifecycle_finalize(${q(m.match)});`),'kept')
   checkDisclosure(await read(m.low,m.conversation),4,{name:'Sky',bio:'Music and long walks.',age:await fixtureAge(m)})
   const connection=await owner(`select id from private.connections where conversation_id=${q(m.conversation)};`)
   await member(m.high,`select public.end_connection(${q(connection)},true,gen_random_uuid());`)
   await denied(m.low,m.conversation);await denied(m.high,m.conversation)
  })
  await t.test('expiration at exact deadline denies; non-Keep closure cannot restore fields',async()=>{
   await denied(unequal.low,unequal.conversation)
   assert.equal(await owner(`select private.lifecycle_finalize(${q(unequal.match)});`),'closed')
   await denied(unequal.high,unequal.conversation)
  })
 },{count:14})
 await t.test('NEW GoTrue JWT clients: missing/one-sided enrollment, all levels and revocation over HTTP',async()=>{
  const run=await beginFixture(),clients=[]
  try{
   for(const account of run.pair)clients.push(await authenticatedClient(run,account))
   const args={p_conversation:run.match.conversation},counts=[0,0],age=await fixtureAge(run.match)
   for(const c of clients)assert.equal((await c.rpc('get_conversation_disclosure',args)).error?.code,'42501')
   await enroll(run.f,[run.match.low])
   for(const c of clients)assert.equal((await c.rpc('get_conversation_disclosure',args)).error?.code,'42501')
   await enroll(run.f);await prepareProfiles(run.f,run.match)
   for(const [a,b,level] of [[0,0,0],[3,2,1],[6,4,2],[9,6,3],[12,8,4]]){
    for(const [i,n] of [[0,a],[1,b]])while(counts[i]<n){
     assert.ok(!(await clients[i].rpc('send_message',{...args,p_body:'Hello!',p_request_id:randomUUID()})).error);counts[i]++
    }
    for(const [i,c] of clients.entries()){
     const r=await c.rpc('get_conversation_disclosure',args);assert.ok(!r.error,'http_disclosure_failed')
     checkDisclosure(r.data,level,{name:i?'River':'Sky',bio:i?'Quiet trails and books.':'Music and long walks.',age})
    }
   }
   assert.ok(!(await clients[0].rpc('revoke_profile_disclosure_enrollment')).error)
   for(const c of clients)assert.equal((await c.rpc('get_conversation_disclosure',args)).error?.code,'42501')
  }finally{try{for(const c of clients)await c.auth.signOut()}finally{await finishFixture(run)}}
 })
 await t.test('exact cleanup: six protected accounts and full associated fingerprints unchanged',async()=>{
  await assertMessagingClean(before)
  assert.equal(await owner('select count(*) from private.profile_disclosure_enrollments;'),'0')
 })
})
