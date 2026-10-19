// Owner-only local integration tooling. Never imported by the frontend.
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {readFile} from 'node:fs/promises'
import {loadEnv} from 'vite'
import {createClient} from '@supabase/supabase-js'
import {assertLocalDocker} from './matching-worker-local-db.mjs'
import {publicationFixture,cleanupPublicationFixture,summaries,owner,q,setRelative,protectedData} from './matching-synthetic-publication-fixtures.mjs'
import {publishRound} from './matching-synthetic-publication.mjs'
import {assertMessagingClean} from './messaging-acceptance.mjs'
import {markEqualityFailure,markAcceptanceFailure} from './acceptance-diagnostics.mjs'

export const LOCAL_API='http://127.0.0.1:55321'
export const LOCAL_APP='http://127.0.0.1:5174'
export const LIFETIME_MS=15*60_000
export async function expectedMatchingMigrationCount(){
 const known=[['20261019010000','matching_beta_eligibility'],['20261019020000','matching_automation_preparation'],['20261019030000','matching_automation_recovery_hardening'],['20261019040000','matching_readiness_status'],['20261019050000','matching_canonical_round_admission'],['20261019060000','matching_release_replay_gate'],['20261019070000','matching_beta_baseline_activation'],['20261019080000','matching_control_fail_closed'],['20261019090000','matching_registered_shadow_scope']]
 known.push(['20261020010000','safety_reporting_moderation'],['20261020011000','safety_appeal_alias'],['20261020012000','safety_controls_and_history'],['20261020013000','safety_staff_operations'])
 let count=38
 for(const [version,name] of known){
  const n=Number(await owner(`select count(*) from supabase_migrations.schema_migrations where version=${q(version)} and name=${q(name)};`))
  assert.ok(n===0||n===1);count+=n
 }
 assert.equal(Number(await owner('select count(*) from supabase_migrations.schema_migrations;')),count,'unreviewed_migration_ledger')
 return count
}
export function checkLocalConfig(env) {
 if(env.VITE_SUPABASE_URL!==LOCAL_API||!env.VITE_SUPABASE_PUBLISHABLE_KEY)throw Error('local_api_configuration_required')
 const key=env.VITE_SUPABASE_PUBLISHABLE_KEY
 let publicKey=key.startsWith('sb_publishable_')
 if(!publicKey)try{publicKey=JSON.parse(Buffer.from(key.split('.')[1],'base64url').toString()).role==='anon'}catch{/* reject non-publishable material */}
 if(!publicKey)throw Error('publishable_key_required')
 return {url:LOCAL_API,key:env.VITE_SUPABASE_PUBLISHABLE_KEY}
}
export async function preflight() {
 if(process.env.NODE_ENV==='production')throw Error('development_only')
 assert.equal(JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8')).name,'dating-app')
 assert.equal(JSON.parse(await readFile('package.json','utf8')).name,'dating-app')
 assertLocalDocker()
 const socket=JSON.parse(execFileSync('docker',['context','inspect','--format','{{json .Endpoints.docker.Host}}'],{encoding:'utf8'}).trim())
 assert.match(socket,/^(npipe|unix):\/\//)
 const gateway=JSON.parse(execFileSync('docker',['--host',socket,'inspect','supabase_kong_dating-app'],{encoding:'utf8'}))[0]
 assert.equal(gateway.Config.Labels['com.supabase.cli.project'],'dating-app')
 assert.ok(gateway.NetworkSettings.Ports['8000/tcp'].some(p=>p.HostPort==='55321'),'local_gateway_port_mismatch')
 const config=checkLocalConfig(loadEnv('development',process.cwd(),'VITE_'))
 const revealMigration=Number(await owner("select count(*) from supabase_migrations.schema_migrations where version='20261015010000' and name='conversation_reveal_progress';"))
 const disclosureMigration=Number(await owner("select count(*) from supabase_migrations.schema_migrations where version='20261015020000' and name='conversation_profile_disclosure';"))
 const interestsMigration=Number(await owner("select count(*) from supabase_migrations.schema_migrations where version='20261015030000' and name='profile_interests';"))
 const enrollmentMigration=Number(await owner("select count(*) from supabase_migrations.schema_migrations where version='20261015040000' and name='informed_disclosure_enrollment';"))
 const conflictMigration=Number(await owner("select count(*) from supabase_migrations.schema_migrations where version='20261015041000' and name='profile_discovery_conflicts';"))
 const photoMigration=Number(await owner("select count(*) from supabase_migrations.schema_migrations where version='20261015050000' and name='private_profile_photos';"))
 const photoFence=Number(await owner("select count(*) from supabase_migrations.schema_migrations where version='20261015051000' and name='private_photo_storage_fencing';"))
 const galleryMigration=Number(await owner("select count(*) from supabase_migrations.schema_migrations where version='20261015060000' and name='private_photo_gallery';"))
 const bilateralMigration=Number(await owner("select count(*) from supabase_migrations.schema_migrations where version='20261015070000' and name='bilateral_photo_reveal';"))
 const connectionMigration=Number(await owner("select count(*) from supabase_migrations.schema_migrations where version='20261015080000' and name='connection_ui_contract';"))
 const approvalFence=Number(await owner("select count(*) from supabase_migrations.schema_migrations where version='20261015090000' and name='photo_approval_observation_fence';"))
 const operationalAuthority=Number(await owner("select count(*) from supabase_migrations.schema_migrations where version='20261016010000' and name='operational_release_authority';"))
 const operationalFairness=Number(await owner("select count(*) from supabase_migrations.schema_migrations where version='20261016011000' and name='operational_fairness_publication';"))
 const expected=await expectedMatchingMigrationCount()
 assert.equal(25+revealMigration+disclosureMigration+interestsMigration+enrollmentMigration+conflictMigration+photoMigration+photoFence+galleryMigration+bilateralMigration+connectionMigration+approvalFence+operationalAuthority+operationalFairness,38)
 assert.equal(await owner('select count(*) from supabase_migrations.schema_migrations;'),String(expected))
 assert.equal(await owner('select count(*) from private.matching_shadow_scopes;'),'0','existing_fixture_requires_exact_recovery')
 const health=await fetch(`${LOCAL_API}/auth/v1/health`,{headers:{apikey:config.key},signal:AbortSignal.timeout(5000)})
 assert.ok(health.ok,'local_auth_unavailable')
 return config
}
export async function protectedCohort(ids) {
 const a=`array[${ids.map(x=>q(x)+'::uuid').join(',')}]`
 const tables=[['auth_full','auth.users','id'],['profiles','public.profiles','id'],['preferences','public.dating_preferences','user_id'],['legal','public.legal_acceptances','user_id'],['safety','private.matching_account_state','user_id'],['participation','private.matching_participation','user_id'],['heads','private.matching_input_heads','user_id'],['versions','private.matching_input_versions','user_id']]
 const parts=tables.map(([label,table,key])=>`select ${q(label)} label,count(*) n,md5(coalesce(string_agg(to_jsonb(t)::text,'' order by to_jsonb(t)::text),'')) h from ${table} t where ${key}=any(${a})`)
 parts.push(`select 'auth_stable',count(*),md5(coalesce(string_agg((to_jsonb(t)-array['updated_at','last_sign_in_at'])::text,'' order by id),'')) from auth.users t where id=any(${a})`)
 parts.push(`select 'auth_activity',count(*),md5(coalesce(string_agg(jsonb_build_array(updated_at,last_sign_in_at)::text,'' order by id),'')) from auth.users where id=any(${a})`)
 return JSON.parse(await owner(`select jsonb_object_agg(label,jsonb_build_object('count',n,'hash',h)) from (${parts.join(' union all ')}) x;`))
}
export async function beginFixture({count=2,onRegistered=async()=>{},diagnostics}={}) {
 assert.ok(count===2||count===3)
 const config=await preflight(),before=await protectedData()
 assert.equal(before.users.count,6)
 const ids=JSON.parse(await owner('select jsonb_agg(id order by id) from auth.users;'))
 const cohort=await protectedCohort(ids),startedAt=new Date().toISOString()
 const f=await publicationFixture({count,dailyFixed:true})
 const run={f,config,before,ids,cohort,startedAt,accounts:[],diagnostics}
 try {
  await onRegistered(run)
  // These are NEW registered SQL fixtures, not legacy users. Normal signup's
  // profile/legal/safety triggers already ran. Supply only Auth's password-login
  // fields; never change metadata, legal clearance or any protected account.
  for(const id of f.users) {
   const password=`Aa1!${randomBytes(30).toString('base64url')}`
   await owner(`select private.synthetic_publication_provenance(${q(f.round)});
    update auth.users a set updated_at=clock_timestamp(),instance_id='00000000-0000-0000-0000-000000000000',aud='authenticated',role='authenticated',
     encrypted_password=extensions.crypt(${q(password)},extensions.gen_salt('bf')),confirmation_token='',recovery_token='',email_change_token_new='',email_change='',email_change_token_current='',reauthentication_token='',
     raw_app_meta_data=jsonb_build_object('provider','email','providers',jsonb_build_array('email'))
    from private.matching_shadow_scopes s where s.round_id=${q(f.round)} and a.id=${q(id)} and a.id=any(s.fixture_users) and a.created_at>=s.fixture_started_at;`)
   run.accounts.push({id,email:`${id}@worker-fixture.invalid`,password})
  }
  await publishRound(f.round);f.matches=await summaries(f)
  assert.equal(f.matches.length,1)
  // Admit the whole batch at its immutable A before advancing the PRIVATE clock.
  await setRelative(f,'p.activation_at')
  await owner(`select private.synthetic_publication_admit(${q(f.round)});`)
  // This HTTP fixture deliberately starts the disclosure tests UNENROLLED.
  // Its trusted test enrollment was required for the earlier synthetic round.
  // Remove ONLY this newly registered scope's test enrollment after activation;
  // this is not a production withdrawal API or permission to alter legacy users.
  if(await owner("select to_regprocedure('private.profile_disclosure_cleanup_fixture(uuid)') is not null;")==='t')await owner(`select private.profile_disclosure_cleanup_fixture(${q(f.round)});`)
  await setRelative(f,"p.expires_at-interval '15 minutes'")
  await owner(`select pg_advisory_xact_lock(2101,1);update private.synthetic_publication_scopes set clock_mode='elapsed',clock_anchor=clock_timestamp() where round_id=${q(f.round)};`)
  run.match=f.matches[0]
  run.pair=[run.match.low,run.match.high].map(id=>run.accounts.find(a=>a.id===id))
  await verifyProtected(run)
  return run
 }catch(error){
  diagnostics?.capture(error,'setup')
  try{await cleanupPublicationFixture(f.round)}catch(cleanupError){throw markAcceptanceFailure(cleanupError,'cleanup','fixture_cleanup_failed')}
  throw error
 }
}
export async function verifyProtected(run) {
 let after
 try{after=await protectedCohort(run.ids)}catch(error){throw markAcceptanceFailure(error,'preservation','fingerprint_read_failed')}
 run.diagnostics?.equality(run.cohort,after,'protected_cohort')
 try{assert.deepEqual(after,run.cohort,'protected_records_changed_stop')}
 catch(error){throw markEqualityFailure(error,run.cohort,after,'protected_cohort')}
}
export async function authenticatedClient(run,account) {
 assert.ok(run.accounts.includes(account),'fixture_member_required')
 const client=createClient(run.config.url,run.config.key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}})
 const {data,error}=await client.auth.signInWithPassword({email:account.email,password:account.password})
 if(error||data.user?.id!==account.id)throw Error(`synthetic_password_login_failed:${error?.status??'identity'}:${/^[a-z_]+$/.test(error?.code??'')?error.code:'unknown'}`)
 return client
}
export async function finishFixture(run) {
 let preserved=true,preservationError
 try{await verifyProtected(run)}catch(error){preserved=false;preservationError=error;run.diagnostics?.capture(error,'preservation')}
 const exchanged=await owner(`select count(distinct sender_id)=2 from private.messages where conversation_id=${q(run.match?.conversation??'00000000-0000-0000-0000-000000000000')};`)==='t'
 try{await cleanupPublicationFixture(run.f.round)}catch(error){throw markAcceptanceFailure(error,'cleanup','fixture_cleanup_failed')}
 let after
 try{after=await protectedData()}catch(error){throw markAcceptanceFailure(error,'preservation','fingerprint_read_failed')}
 run.diagnostics?.equality(run.before,after,'post_cleanup_snapshot')
 try{await assertMessagingClean(run.before)}catch(error){
  // Retain the tagged original assertion (and its category) through the wrapper.
  throw Error('protected_records_changed_or_fixture_cleanup_incomplete',{cause:markAcceptanceFailure(error,'cleanup','fixture_postcondition_failed')})
 }
 try{assert.ok(preserved,'protected_records_changed_stop')}catch(error){throw Error(error.message,{cause:preservationError})}
 return {real_messages_from_both_members:exchanged,synthetic_cleanup:true,protected_full_rows_unchanged:true,production_release_enabled:false,before:run.before,after}
}
