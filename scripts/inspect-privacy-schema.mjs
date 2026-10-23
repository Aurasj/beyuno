// Owner-run, pre-install catalog collection. No user rows, SQL arguments or state writes.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {inspectFresh} from './linux-fresh.mjs'
import {localInvocation,assertReceipts} from './linux-dev/runtime.mjs'
import {privacyMigration,ledgerRowsSql,migrationLedgerSql,assertMigrationLedger} from './linux-dev/schema.mjs'
import {runChild} from './linux-fresh/process.mjs'
import {STATE,STAGE,SOCKET,PROJECT,controlledEnvironment} from './linux-fresh/policy.mjs'
import {sqlLiteral as q} from './matching-worker-local-db.mjs'

// All existing relations/columns referenced directly by candidate 52. Contents
// are never queried. Types, owners, ACLs, policies and triggers are catalog data.
export const requiredColumns=Object.freeze({
 'auth.users':'id email created_at deleted_at is_anonymous email_confirmed_at banned_until encrypted_password raw_user_meta_data raw_app_meta_data confirmation_token recovery_token email_change_token_current email_change_token_new phone_change_token reauthentication_token reauthentication_sent_at',
 'auth.sessions':'id user_id not_after','auth.identities':'user_id identity_data','auth.one_time_tokens':'user_id','auth.mfa_factors':'user_id','auth.refresh_tokens':'user_id',
 'storage.objects':'bucket_id name',
 'public.profiles':'id first_name birth_date gender gender_custom city bio onboarding_completed_at created_at updated_at',
 'public.dating_preferences':'user_id preferred_genders min_age max_age relationship_intention updated_at',
 'public.legal_acceptances':'user_id document_id document_type accepted_at',
 'private.matching_account_state':'user_id deleting_at safety_excluded',
 'private.matching_participation':'user_id enabled eligible_from_round_date allow_second_chances second_chances_disclosure_version updated_at',
 'private.matching_shadow_scopes':'fixture_users','private.operational_baselines':'user_id',
 'private.profile_interests':'user_id selected_ids catalog_version updated_at',
 'private.profile_disclosure_enrollments':'user_id accepted_at revoked_at notice_version',
 'private.conversation_photo_approvals':'user_id approved revision',
 'private.photo_assets':'id user_id object_key created_at','private.photo_operations':'user_id state',
 'private.photo_accounts':'user_id active_asset','private.photo_gallery_items':'user_id',
 'private.photo_gallery_changes':'user_id','private.messages':'sender_id conversation_id body created_at id',
})
const routines=['auth.uid()','auth.jwt()','auth.role()','private.lifecycle_gate()','private.matching_verified_user()','private.photo_gallery_rows(uuid)','private.photo_gallery_guard()','private.beta_initialize_clean()']
export function privacyCatalogSql(migrations) {
 const required=Object.entries(requiredColumns).map(([table,columns])=>`(${q(table)},${q(columns)})`).join(',')
 return `begin isolation level repeatable read read only;
 set local search_path=pg_catalog;set local lock_timeout='5s';set local statement_timeout='15s';set local transaction_timeout='25s';
 do $identity$ begin
 if current_database()<>'postgres' or current_user<>'postgres' or session_user<>'postgres' or current_setting('role')<>'none'
 or current_setting('transaction_read_only')<>'on' or current_setting('server_version_num')::int/10000<>17
 or not exists(select 1 from pg_roles where rolname=current_user and not rolsuper)
 then raise exception 'PRIVACY_CATALOG_IDENTITY';end if;end $identity$;
 ${migrationLedgerSql(migrations)}
 with required(relation,columns) as (values ${required}),
 relations as (select r.relation,c.* from required r left join pg_class c on c.oid=to_regclass(r.relation)),
 missing as (select r.relation||'.'||col as item from required r cross join lateral unnest(string_to_array(r.columns,' ')) col
 where not exists(select 1 from pg_attribute a where a.attrelid=to_regclass(r.relation) and a.attname=col and a.attnum>0 and not a.attisdropped))
 select jsonb_build_object(
 'readOnly',current_setting('transaction_read_only')='on','postgresVersion',current_setting('server_version'),
 'ledger',(${ledgerRowsSql}),
 'missingColumns',coalesce((select jsonb_agg(item order by item) from missing),'[]'::jsonb),
 'missingRoutines',(select coalesce(jsonb_agg(sig),'[]'::jsonb) from unnest(array[${routines.map(q).join(',')}]::text[]) sig where to_regprocedure(sig) is null),
 'privacyArtifacts',jsonb_build_array(
 (select count(*) from pg_roles where rolname='account_privacy_backend'),
 (select count(*) from pg_class where oid in(to_regclass('private.account_deletions'),to_regclass('private.account_deletion_objects'))),
 (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='private' and p.proname like 'privacy_%') or (n.nspname='public' and p.proname in('request_my_account_deletion','get_account_deletion_status','export_my_personal_data'))),
 (select count(*) from pg_trigger where not tgisinternal and tgname in('privacy_write_fence','account_privacy_storage_fence','account_privacy_state_fence')),
 (select count(*) from pg_policy where polname in('privacy_profile_access','privacy_preferences_access','privacy_legal_access'))),
 'seals',jsonb_build_array(
 (select count(*)=1 and bool_and(not production_enabled) from private.operational_boundary),
 (select count(*)=1 and bool_and(not clean_initialized and initialized_at is null) from private.beta_environment),
 exists(select 1 from pg_constraint where conrelid='private.operational_boundary'::regclass and contype='c' and convalidated and pg_get_expr(conbin,conrelid)='(NOT production_enabled)')),
 'security',jsonb_build_array(
 not has_table_privilege('anon','auth.users','select'),
 not has_table_privilege('authenticated','private.messages','select'),
 not has_function_privilege('anon','private.beta_initialize_clean()','execute'),
 not has_function_privilege('authenticated','private.beta_initialize_clean()','execute'),
 (select bool_and(relrowsecurity) from pg_class where oid in('public.profiles'::regclass,'public.dating_preferences'::regclass,'public.legal_acceptances'::regclass,'storage.objects'::regclass))),
 'serviceSchemaVersions',jsonb_build_object(
 'auth',(select jsonb_agg(version order by version) from auth.schema_migrations),
 'storage',(select jsonb_agg(jsonb_build_array(id,name) order by id) from storage.migrations)),
 'extensions',(select jsonb_agg(jsonb_build_array(extname,extversion) order by extname) from pg_extension),
 'roles',(select jsonb_agg(jsonb_build_array(rolname,rolsuper,rolinherit,rolcreaterole,rolcreatedb,rolcanlogin,rolbypassrls) order by rolname) from pg_roles where rolname in('postgres','anon','authenticated','service_role','supabase_auth_admin','supabase_storage_admin','matching_contract_worker')),
 'namespaces',(select jsonb_agg(jsonb_build_array(nspname,pg_get_userbyid(nspowner),nspacl) order by nspname) from pg_namespace where nspname in('auth','storage','public','private')),
 'memberships',(select coalesce(jsonb_agg(jsonb_build_array(pg_get_userbyid(roleid),pg_get_userbyid(member),admin_option,inherit_option,set_option) order by roleid,member),'[]'::jsonb) from pg_auth_members),
 'defaultGrants',(select coalesce(jsonb_agg(jsonb_build_array(pg_get_userbyid(defaclrole),defaclnamespace::regnamespace::text,defaclobjtype,defaclacl) order by defaclrole,defaclnamespace,defaclobjtype),'[]'::jsonb) from pg_default_acl where defaclnamespace=0 or defaclnamespace in(select oid from pg_namespace where nspname in('auth','storage','public','private'))),
 'relations',(select jsonb_agg(jsonb_build_array(relation,relkind,pg_get_userbyid(relowner),relrowsecurity,relforcerowsecurity,relacl) order by relation) from relations),
 'columns',(select jsonb_agg(jsonb_build_array(r.relation,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull) order by r.relation,a.attnum) from relations r join pg_attribute a on a.attrelid=r.oid where a.attnum>0 and not a.attisdropped),
 'routines',(select jsonb_agg(jsonb_build_array(p.oid::regprocedure::text,pg_get_function_result(p.oid),pg_get_userbyid(p.proowner),p.prosecdef,
 exists(select 1 from unnest(p.proconfig) v where v in('search_path=','search_path=""')),p.proacl,
 encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')) order by p.oid::regprocedure::text)
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.prokind='f' and (n.nspname='private' or p.oid in(to_regprocedure('auth.uid()'),to_regprocedure('auth.jwt()'),to_regprocedure('auth.role()')))),
 'triggers',(select jsonb_agg(jsonb_build_array(r.relation,t.tgname,t.tgenabled,t.tgdeferrable,t.tginitdeferred,t.tgfoid::regprocedure::text,pg_get_userbyid(p.proowner),p.prosecdef,
 encode(sha256(convert_to(pg_get_triggerdef(t.oid),'UTF8')),'hex')) order by r.relation,t.tgname) from relations r join pg_trigger t on t.tgrelid=r.oid join pg_proc p on p.oid=t.tgfoid where not t.tgisinternal),
 'policies',(select jsonb_agg(jsonb_build_array(r.relation,p.polname,p.polcmd,p.polpermissive,p.polroles,
 encode(sha256(convert_to(coalesce(pg_get_expr(p.polqual,p.polrelid),''),'UTF8')),'hex'),
 encode(sha256(convert_to(coalesce(pg_get_expr(p.polwithcheck,p.polrelid),''),'UTF8')),'hex')) order by r.relation,p.polname) from relations r join pg_policy p on p.polrelid=r.oid),
 'constraints',(select jsonb_agg(jsonb_build_array(r.relation,c.conname,c.contype,c.convalidated,c.condeferrable,c.condeferred,c.confdeltype,
 encode(sha256(convert_to(pg_get_constraintdef(c.oid),'UTF8')),'hex')) order by r.relation,c.conname) from relations r join pg_constraint c on c.conrelid=r.oid)
 );rollback;`
}

// Docker formats only these metadata fields; no container environment is returned.
const servicePins={db:'postgres:17.11.0.004',auth:'gotrue:v2.197.0',storage:'storage-api:v1.82.1'}
export async function inspectVersions(run=runChild) {
 const result=[]
 for(const [kind,pin] of Object.entries(servicePins)) {
  const name='supabase_'+kind+'_'+PROJECT
  const template='{"id":{{json .Id}},"name":{{json .Name}},"image":{{json .Config.Image}},"imageId":{{json .Image}},"startedAt":{{json .State.StartedAt}},"running":{{json .State.Running}},"project":{{json (index .Config.Labels "com.supabase.cli.project")}}}'
  const c=JSON.parse(await run({file:'/usr/bin/docker',args:['--config',STATE+'/docker','--host',SOCKET,'inspect','--type','container','--format',template,name],cwd:STAGE,env:controlledEnvironment()},{timeoutMs:5000}))
  assert.equal(c.name,'/'+name);assert.equal(c.project,PROJECT);assert.equal(c.running,true)
  assert.match(c.id,/^[a-f0-9]{64}$/);assert.match(c.imageId,/^sha256:[a-f0-9]{64}$/)
  assert.ok(['supabase/'+pin,'public.ecr.aws/supabase/'+pin].includes(c.image),'service_version_rejected')
  result.push(c)
 }
 return result
}
export function validateCatalog(proof,migrations) {
 assert.deepEqual(Object.keys(proof).sort(),['readOnly','postgresVersion','ledger','missingColumns','missingRoutines','privacyArtifacts','seals','security','serviceSchemaVersions','extensions','roles','namespaces','memberships','defaultGrants','relations','columns','routines','triggers','policies','constraints'].sort(),'catalog_shape_rejected')
 assert.match(proof.postgresVersion,/^17\./)
 for(const field of ['extensions','roles','namespaces','relations','columns','routines','triggers','policies','constraints'])assert.ok(Array.isArray(proof[field])&&proof[field].length>0,'catalog_evidence_missing')
 for(const field of ['memberships','defaultGrants'])assert.ok(Array.isArray(proof[field]),'catalog_evidence_missing')
 for(const field of ['auth','storage'])assert.ok(Array.isArray(proof.serviceSchemaVersions?.[field])&&proof.serviceSchemaVersions[field].length>0,'service_migration_evidence_missing')
 assert.equal(proof.readOnly,true);assert.equal(assertMigrationLedger(proof.ledger,migrations),51,'pre_install_51_required')
 assert.deepEqual(proof.missingColumns,[]);assert.deepEqual(proof.missingRoutines,[])
 assert.deepEqual(proof.privacyArtifacts,[0,0,0,0,0],'partial_or_existing_privacy_installation')
 assert.deepEqual(proof.seals,[true,true,true]);assert.deepEqual(proof.security,[true,true,true,true,true])
 // Catalog collection is evidence for owner review, not equivalence to the
 // disposable database. In particular, inspect reported types/ACLs/body hashes.
 return proof
}
export async function inspectPrivacy({invocation=localInvocation,inspect=inspectFresh,receipts=assertReceipts,versions=inspectVersions,run=runChild,
 candidate=()=>readFileSync(new URL('../supabase/pending-migrations/20261022010000_account_privacy.sql',import.meta.url))}={}) {
 invocation()
 assert.equal(createHash('sha256').update(candidate()).digest('hex'),privacyMigration.sha256,'candidate_hash_rejected')
 const before=await inspect();receipts(before.docker.identity)
 const services=await versions();assert.equal(services[0].id,before.docker.identity.containerId,'database_identity_changed')
 const proof=validateCatalog(JSON.parse((await run(before.docker.psqlCommand('beyuno_privacy_catalog_read_only'),{input:privacyCatalogSql(before.migrations),timeoutMs:30000})).trim()),before.migrations)
 const after=await inspect();receipts(after.docker.identity)
 assert.deepEqual(after.docker.identity,before.docker.identity);assert.deepEqual(await versions(),services,'service_identity_changed')
 return {status:'catalog_collected_review_required',project:PROJECT,ledger:51,privacyInstalled:false,runtimeReceipts:'matched',candidateSha256:privacyMigration.sha256,services,catalog:proof}
}
export async function privacyInspectionMain(args,{inspect=inspectPrivacy,log=console.log,error=console.error}={}) {
 try {assert.deepEqual(args,['--read-only']);log(JSON.stringify(await inspect()));return 0}
 catch {error(JSON.stringify({code:'PRIVACY_CATALOG_INSPECTION_UNCONFIRMED',action:'stop_and_review',installation:'not_performed'}));return 1}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)process.exitCode=await privacyInspectionMain(process.argv.slice(2))
