import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {sqlStatements} from '../scripts/schema-installation/sql-boundaries.mjs'
import {openBetaDatabase,installSource,enablePublic,seedAccount,setActor,complete,emailMetadata,id} from './fixtures/open-beta-db.mjs'
import {installAdmissionFixture} from './fixtures/admission-fixture.mjs'

const q=async(db,sql,args=[])=> (await db.query(sql,args)).rows
const sourceFunction=(sql,signature)=>{
 const escaped=signature.replaceAll('.','\\.')
 const found=sqlStatements(sql).filter(s=>new RegExp('^create (?:or replace )?function '+escaped+'\\(','i').test(s.text))
 assert.equal(found.length,1,`expected one source definition for ${signature}`)
 return found[0].text.replace(/^create function /i,'create or replace function ')
}

async function finishProfile(db,user,session,{withPreferences=false}={}){
 await db.query('insert into private.matching_account_state(user_id,deleting_at,safety_excluded) values($1,null,false) on conflict(user_id) do nothing',[user])
 if(withPreferences) await db.query(`insert into public.dating_preferences values($1,array['woman'],18,99,'figuring_out') on conflict(user_id) do nothing`,[user])
 await db.query(`update public.profiles set first_name='Test',gender='woman',city='Bucharest' where id=$1`,[user])
 await setActor(db,user,session)
 await q(db,'select public.complete_onboarding()')
}

test('migration 65→66 requires preferences for admission, cohort capacity, and fairness baseline',{timeout:120000},async t=>{
 const db=await openBetaDatabase();t.after(()=>db.close())
 await installSource(db);await installAdmissionFixture(db)
 const onboarding=await readFile('supabase/migrations/20261008182248_create_profiles.sql','utf8')
 await db.exec(sourceFunction(onboarding,'private.finish_onboarding'))
 await db.exec(sourceFunction(onboarding,'public.complete_onboarding'))
 await enablePublic(db)

 // A registration admitted by the old behavior becomes a preserved legacy row.
 const legacy=await seedAccount(db,{n:710,metadata:emailMetadata()})
 assert.equal((await q(db,'select count(*)::int as n from private.beta_admissions where user_id=$1',[legacy.user]))[0].n,1)
 assert.equal((await q(db,'select count(*)::int as n from public.profiles where id=$1 and onboarding_completed_at is not null',[legacy.user]))[0].n,0)

 const migration=await readFile('supabase/pending-migrations/20261116101357_defer_beta_admission_until_onboarding.sql','utf8')
 await db.exec(migration)
 const preferenceMigration=await readFile('supabase/pending-migrations/20261116121022_require_preferences_for_beta_admission.sql','utf8')
 await db.exec(preferenceMigration)
 const registrationBody=(await q(db,"select prosrc from pg_proc where oid='public.complete_public_registration(date,text,text,text,text,boolean,boolean,boolean,uuid)'::regprocedure"))[0].prosrc
 assert.doesNotMatch(registrationBody,/beta_admit_new|beta_auto_participate/)
 const captureBody=(await q(db,"select prosrc from pg_proc where oid='private.beta_auth_capture()'::regprocedure"))[0].prosrc
 assert.match(captureBody,/onboarding_completed_at is not null/)
 const protectedFunctions=await q(db,`select p.prosecdef,p.proconfig from pg_proc p where p.oid=any(array[
  'private.beta_admit_new(uuid)'::regprocedure,'private.beta_setup_capture()'::regprocedure,
  'private.beta_auth_capture()'::regprocedure,'public.complete_public_registration(date,text,text,text,text,boolean,boolean,boolean,uuid)'::regprocedure,
  'private.production_release_enabled()'::regprocedure,'private.authorize_production_round(date,uuid[],uuid,text,text)'::regprocedure,
  'private.beta_seed_round_baselines(uuid)'::regprocedure])`)
 assert.equal(protectedFunctions.length,7)
 assert.ok(protectedFunctions.every(fn=>fn.prosecdef&&fn.proconfig?.some(setting=>/^search_path=/.test(setting))))
 const registrationAcl=(await q(db,`select has_function_privilege('authenticated','public.complete_public_registration(date,text,text,text,text,boolean,boolean,boolean,uuid)','execute') as member_ok,
  has_function_privilege('anon','public.complete_public_registration(date,text,text,text,text,boolean,boolean,boolean,uuid)','execute') as anonymous_ok`))[0]
 assert.deepEqual(registrationAcl,{member_ok:true,anonymous_ok:false})
 assert.equal((await q(db,'select count(*)::int as n from private.beta_admissions where user_id=$1 and revoked_at is null',[legacy.user]))[0].n,1)
 await finishProfile(db,legacy.user,legacy.session)
 assert.equal((await q(db,'select count(*)::int as n from private.beta_admissions where user_id=$1 and revoked_at is null',[legacy.user]))[0].n,1)
 assert.equal((await q(db,'select count(*)::int as n from public.dating_preferences where user_id=$1',[legacy.user]))[0].n,0)

 const email=await seedAccount(db,{n:711,metadata:emailMetadata()})
 assert.equal((await q(db,'select count(*)::int as n from private.beta_admissions where user_id=$1',[email.user]))[0].n,0)
 assert.equal((await q(db,'select count(*)::int as n from private.matching_participation where user_id=$1',[email.user]))[0].n,0)

 const google=await seedAccount(db,{n:712,google:true,metadata:{}})
 await setActor(db,google.user,google.session)
 await complete(db)
 assert.equal((await q(db,'select state from private.public_registration_records where user_id=$1',[google.user]))[0].state,'complete')
 assert.equal((await q(db,'select count(*)::int as n from private.beta_admissions where user_id=$1',[google.user]))[0].n,0)
 assert.equal((await q(db,'select count(*)::int as n from private.matching_participation where user_id=$1',[google.user]))[0].n,0)

 // Preferences saved before profile completion do not admit early; finalization
 // admits once and preserves the existing eligible participation path.
 await finishProfile(db,google.user,google.session,{withPreferences:true})
 assert.equal((await q(db,'select count(*)::int as n from private.beta_admissions where user_id=$1',[google.user]))[0].n,1)
 assert.equal((await q(db,'select count(*)::int as n from private.matching_participation where user_id=$1 and enabled',[google.user]))[0].n,1)
 await q(db,'select public.complete_onboarding()')
 assert.equal((await q(db,'select count(*)::int as n from private.beta_admissions where user_id=$1',[google.user]))[0].n,1)
 assert.equal((await q(db,'select count(*)::int as n from private.matching_participation where user_id=$1',[google.user]))[0].n,1)

 // Email registration also waits. Onboarding without preferences consumes
 // neither admission nor participation; a later preference save admits once.
 await finishProfile(db,email.user,email.session)
 assert.equal((await q(db,'select count(*)::int as n from private.beta_admissions where user_id=$1',[email.user]))[0].n,0)
 assert.equal((await q(db,'select count(*)::int as n from private.matching_participation where user_id=$1',[email.user]))[0].n,0)
 await q(db,`insert into public.dating_preferences values($1,array['woman'],18,99,'figuring_out')`,[email.user])
 assert.equal((await q(db,'select count(*)::int as n from private.beta_admissions where user_id=$1',[email.user]))[0].n,1)
 assert.equal((await q(db,'select count(*)::int as n from private.matching_participation where user_id=$1 and enabled',[email.user]))[0].n,1)
 await Promise.all(Array.from({length:8},()=>q(db,`update public.dating_preferences set preferred_genders=array['woman'] where user_id=$1`,[email.user])))
 await q(db,'select public.complete_onboarding()')
 assert.equal((await q(db,'select count(*)::int as n from private.beta_admissions where user_id=$1',[email.user])).at(0).n,1)
 assert.equal((await q(db,'select count(*)::int as n from private.matching_participation where user_id=$1',[email.user])).at(0).n,1)

 // Add enough valid synthetic accounts to exercise the full 32-person cap.
 const cohort=[email.user,google.user]
 for(let n=730;n<760;n++){
  const account=await seedAccount(db,{n,metadata:emailMetadata()})
  await finishProfile(db,account.user,account.session,{withPreferences:true})
  cohort.push(account.user)
 }
 assert.equal(cohort.length,32)
 assert.equal((await q(db,'select count(*)::int as n from private.beta_admissions where user_id=any($1::uuid[])',[cohort]))[0].n,32)
 assert.equal((await q(db,'select count(*)::int as n from private.beta_admissions where user_id=$1 and revoked_at is null',[legacy.user]))[0].n,1)
 assert.equal((await q(db,'select count(*)::int as n from private.matching_participation where user_id=any($1::uuid[]) and enabled',[cohort]))[0].n,32)
 assert.equal((await q(db,'select production_enabled from private.operational_boundary where singleton'))[0].production_enabled,false)
 // The preserved legacy row without preferences does not enter the exact
 // owner-authorized cohort and therefore does not consume a cohort slot.
 await q(db,`select private.authorize_production_round(
  (clock_timestamp() at time zone 'Europe/Bucharest')::date,$1::uuid[],$2::uuid,$3,'owner-approved-invited-beta-round'
 )`,[cohort,id(799),'a'.repeat(64)])
 assert.equal((await q(db,'select private.production_release_enabled() as enabled'))[0].enabled,true)
 assert.equal((await q(db,'select revoked_at from private.beta_admissions where user_id=$1',[legacy.user]))[0].revoked_at,null)
 await assert.rejects(q(db,`select private.authorize_production_round(
  (clock_timestamp() at time zone 'Europe/Bucharest')::date,$1::uuid[],$2::uuid,$3,'owner-approved-invited-beta-round'
 )`,[[...cohort,id(779)],id(778),'c'.repeat(64)]))

 // Round baseline/fairness initialization includes completed members only;
 // the preserved abandoned account gets no operational baseline or head.
 await q(db,'update private.operational_boundary set production_enabled=true where singleton')
 await q(db,"update private.beta_admissions set admitted_at=clock_timestamp()-interval '2 minutes' where user_id=any($1::uuid[])",[cohort])
 const round=id(798)
 await q(db,`insert into private.matching_rounds values($1,'preparing',(clock_timestamp() at time zone 'Europe/Bucharest')::date,clock_timestamp()-interval '1 minute',clock_timestamp()+interval '1 day')`,[round])
 await q(db,`insert into private.operational_rounds values($1,'production',null,'preparing')`,[round])
 await q(db,'select private.beta_seed_round_baselines($1)',[round])
 assert.equal((await q(db,'select count(*)::int as n from private.operational_baselines'))[0].n,32)
 assert.equal((await q(db,'select count(*)::int as n from private.operational_baselines where user_id=$1',[legacy.user]))[0].n,0)
 assert.equal((await q(db,'select count(*)::int as n from private.operational_fairness_heads'))[0].n,32)
 assert.equal((await q(db,'select count(*)::int as n from private.beta_admissions where user_id=$1 and revoked_at is null',[legacy.user]))[0].n,1)
})
