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

export const LOCAL_API='http://127.0.0.1:54321'
export const LOCAL_APP='http://127.0.0.1:5174'
export const LIFETIME_MS=15*60_000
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
 assert.ok(gateway.NetworkSettings.Ports['8000/tcp'].some(p=>p.HostPort==='54321'),'local_gateway_port_mismatch')
 const config=checkLocalConfig(loadEnv('development',process.cwd(),'VITE_'))
 assert.equal(await owner('select count(*) from supabase_migrations.schema_migrations;'),'25')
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
export async function beginFixture({count=2,onRegistered=async()=>{}}={}) {
 assert.ok(count===2||count===3)
 const config=await preflight(),before=await protectedData()
 assert.equal(before.users.count,6)
 const ids=JSON.parse(await owner('select jsonb_agg(id order by id) from auth.users;'))
 const cohort=await protectedCohort(ids),startedAt=new Date().toISOString()
 const f=await publicationFixture({count,dailyFixed:true})
 const run={f,config,before,ids,cohort,startedAt,accounts:[]}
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
  await setRelative(f,"p.expires_at-interval '15 minutes'")
  await owner(`select pg_advisory_xact_lock(2101,1);update private.synthetic_publication_scopes set clock_mode='elapsed',clock_anchor=clock_timestamp() where round_id=${q(f.round)};`)
  run.match=f.matches[0]
  run.pair=[run.match.low,run.match.high].map(id=>run.accounts.find(a=>a.id===id))
  await verifyProtected(run)
  return run
 }catch(error){await cleanupPublicationFixture(f.round);throw error}
}
export async function verifyProtected(run) {
 assert.deepEqual(await protectedCohort(run.ids),run.cohort,'protected_records_changed_stop')
}
export async function authenticatedClient(run,account) {
 assert.ok(run.accounts.includes(account),'fixture_member_required')
 const client=createClient(run.config.url,run.config.key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}})
 const {data,error}=await client.auth.signInWithPassword({email:account.email,password:account.password})
 if(error||data.user?.id!==account.id)throw Error(`synthetic_password_login_failed:${error?.status??'identity'}:${/^[a-z_]+$/.test(error?.code??'')?error.code:'unknown'}`)
 return client
}
export async function finishFixture(run) {
 let preserved=true
 try{await verifyProtected(run)}catch{preserved=false}
 const exchanged=await owner(`select count(distinct sender_id)=2 from private.messages where conversation_id=${q(run.match?.conversation??'00000000-0000-0000-0000-000000000000')};`)==='t'
 await cleanupPublicationFixture(run.f.round)
 const after=await protectedData()
 try{await assertMessagingClean(run.before)}catch{throw Error('protected_records_changed_or_fixture_cleanup_incomplete')}
 assert.ok(preserved,'protected_records_changed_stop')
 return {real_messages_from_both_members:exchanged,synthetic_cleanup:true,protected_full_rows_unchanged:true,production_release_enabled:false,before:run.before,after}
}
