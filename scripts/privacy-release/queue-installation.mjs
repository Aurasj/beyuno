// Builds the incremental ledger-66 -> 67 privacy-queue installer locally.
// Owner authorization is recorded separately from legal approval/review.
import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {transactionBody,beforeReadOnlyRollback} from '../schema-installation/sql-boundaries.mjs'

const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const q=value=>"'"+value.replaceAll("'","''")+"'"
const sourcePath='supabase/pending-migrations/20261116190000_privacy_deletion_queue.sql'
const parentPath='.local/beta-readiness/open-beta64-to-66-preference-admission-20261116-v2/manifest.json'
const expectedStart='df357360e73eab0391e9d7896824d91507689b0ad4b5ff16cc8fad88410b3492'
const expectedFinal='ffd6a8c81c49101ed0f17d688c5b4ed12accb0db3fb8aff240557dbc880cbe2c'
const version='20261116190000',name='privacy_deletion_queue'
const activity=`do $activity$ begin
 if exists(select 1 from pg_stat_activity where pid<>pg_backend_pid() and backend_type='client backend' and (state='active' or state like 'idle in transaction%' or state is null))
  or exists(select 1 from pg_locks where pid<>pg_backend_pid() and not granted) then raise exception 'PRIVACY67_ACTIVITY_UNCONFIRMED';end if;
end $activity$;\n`

function ledgerGuard({count,fingerprint,source,marker}){
 const sourcePredicate=source?`or not exists(select 1 from supabase_migrations.schema_migrations where version=${q(version)} and name=${q(name)} and statements=array[${q(source)}]::text[])`:''
 return `do $verify$ declare n integer;fp text;begin
 if current_database()<>'postgres' or current_user<>'postgres' or session_user<>'postgres' or current_setting('role')<>'none'
  or current_setting('server_version_num')::int not between 170000 and 179999 then raise exception 'PRIVACY67_OWNER_OR_VERSION';end if;
 select count(*) into n from supabase_migrations.schema_migrations;
 select encode(sha256(convert_to(jsonb_agg(to_jsonb(m) order by version)::text,'UTF8')),'hex') into fp from supabase_migrations.schema_migrations m;
 if n<>${count} or fp<>${q(fingerprint)} ${sourcePredicate} then raise exception 'PRIVACY67_LEDGER';end if;
 ${marker==='PREFLIGHT_VERIFIED'?`if to_regclass('private.account_deletion_queue') is not null or to_regprocedure('private.privacy_claim_next()') is not null then raise exception 'PRIVACY67_ALREADY_PRESENT';end if;
 if exists(select 1 from auth.users) or exists(select 1 from public.profiles) or exists(select 1 from public.legal_acceptances) or exists(select 1 from storage.objects)
  or exists(select 1 from private.beta_admissions) or exists(select 1 from private.daily_matches where published_at is not null)
  or exists(select 1 from private.matching_participation where enabled)
  or not exists(select 1 from private.operational_boundary where singleton and not production_enabled)
  or not exists(select 1 from private.beta_environment where singleton and not clean_initialized)
  or exists(select 1 from private.public_registration_policy where enabled or google_enabled)
  or exists(select 1 from private.notification_config where enabled) then raise exception 'PRIVACY67_CLOSED_EMPTY_PRECONDITION';end if;`:`if not exists(select 1 from supabase_migrations.schema_migrations where version=${q(version)} and name=${q(name)} and statements=array[${q(source)}]::text[]) then raise exception 'PRIVACY67_SOURCE';end if;
 if to_regclass('private.account_deletion_queue') is null or to_regclass('private.account_deletion_queue_events') is null then raise exception 'PRIVACY67_TABLES';end if;
 if not exists(select 1 from pg_class where oid='private.account_deletion_queue'::regclass and relrowsecurity and pg_get_userbyid(relowner)='postgres')
  or not exists(select 1 from pg_class where oid='private.account_deletion_queue_events'::regclass and relrowsecurity and pg_get_userbyid(relowner)='postgres') then raise exception 'PRIVACY67_RLS';end if;
 if not exists(select 1 from pg_trigger where tgrelid='private.account_deletions'::regclass and tgname='account_deletion_enqueue' and tgenabled='O') then raise exception 'PRIVACY67_ENQUEUE_TRIGGER';end if;
 if (select count(*) from private.account_deletion_queue)<>0 or (select count(*) from private.account_deletion_queue_events)<>0 then raise exception 'PRIVACY67_EMPTY_QUEUE';end if;
 if exists(select 1 from unnest(array[
  'private.privacy_claim_next()','private.privacy_queue_renew(uuid,uuid,bigint)','private.privacy_queue_job(uuid,uuid,bigint)',
  'private.privacy_queue_object_verified(uuid,text,uuid,bigint)','private.privacy_queue_finish_operational(uuid,uuid,bigint)',
  'private.privacy_queue_complete(uuid,uuid,bigint)','private.privacy_queue_fail(uuid,uuid,bigint,text,text)','private.privacy_queue_status()',
  'private.privacy_queue_actor()','private.privacy_queue_assert(uuid,uuid,bigint)','private.privacy_enqueue_deletion()']::text[]) s
  where to_regprocedure(s) is null) then raise exception 'PRIVACY67_RPC_MISSING';end if;
 if exists(select 1 from pg_proc p where p.oid=any(array(select to_regprocedure(s)::oid from unnest(array[
  'private.privacy_claim_next()','private.privacy_queue_renew(uuid,uuid,bigint)','private.privacy_queue_job(uuid,uuid,bigint)',
  'private.privacy_queue_object_verified(uuid,text,uuid,bigint)','private.privacy_queue_finish_operational(uuid,uuid,bigint)',
  'private.privacy_queue_complete(uuid,uuid,bigint)','private.privacy_queue_fail(uuid,uuid,bigint,text,text)','private.privacy_queue_status()',
  'private.privacy_queue_actor()','private.privacy_queue_assert(uuid,uuid,bigint)','private.privacy_enqueue_deletion()']::text[]) s))
  and (not p.prosecdef or pg_get_userbyid(p.proowner)<>'postgres' or p.proconfig is distinct from array['search_path=""']))
  then raise exception 'PRIVACY67_RPC_SECURITY';end if;
 if exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
  where p.oid=any(array(select to_regprocedure(s)::oid from unnest(array[
   'private.privacy_claim_next()','private.privacy_queue_renew(uuid,uuid,bigint)','private.privacy_queue_job(uuid,uuid,bigint)',
   'private.privacy_queue_object_verified(uuid,text,uuid,bigint)','private.privacy_queue_finish_operational(uuid,uuid,bigint)',
   'private.privacy_queue_complete(uuid,uuid,bigint)','private.privacy_queue_fail(uuid,uuid,bigint,text,text)','private.privacy_queue_status()']::text[]) s))
  and a.grantee<>p.proowner and not(a.grantee='account_privacy_backend'::regrole and a.privilege_type='EXECUTE' and not a.is_grantable))
  then raise exception 'PRIVACY67_RPC_ACL';end if;
 if exists(select 1 from pg_class c cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
  where c.oid in ('private.account_deletion_queue'::regclass,'private.account_deletion_queue_events'::regclass)
  and a.grantee<>c.relowner) or has_sequence_privilege('account_privacy_backend','private.account_deletion_queue_events_id_seq','USAGE,SELECT,UPDATE')
  then raise exception 'PRIVACY67_TABLE_ACL';end if;
 if not exists(select 1 from pg_roles where rolname='beyuno_privacy_login' and rolcanlogin and not rolinherit and not rolsuper
  and not rolcreatedb and not rolcreaterole and not rolreplication and not rolbypassrls)
  or not (select count(*)=1 and bool_and(r.rolname='account_privacy_backend' and m.set_option and not m.admin_option and not m.inherit_option)
   from pg_auth_members m join pg_roles r on r.oid=m.roleid where m.member=(select oid from pg_roles where rolname='beyuno_privacy_login'))
  or has_table_privilege('account_privacy_backend','private.account_deletion_queue','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
  then raise exception 'PRIVACY67_ROLE_CONTRACT';end if;
 if not exists(select 1 from private.operational_boundary where singleton and not production_enabled)
  or not exists(select 1 from private.beta_environment where singleton and not clean_initialized)
  or exists(select 1 from private.public_registration_policy where enabled or google_enabled)
  or exists(select 1 from private.notification_config where enabled) then raise exception 'PRIVACY67_GATES';end if;`}
end $verify$;\n`
}

export async function preparePrivacyQueueInstallation(output,{ownerAuthorization='user-request-2026-11-16'}={}){
 const root=resolve(output)
 if(['public','dist'].some(p=>root===resolve(p)||root.startsWith(resolve(p)+'/')))throw Error('PRIVACY67_PUBLIC_OUTPUT')
 const source=await readFile(sourcePath,'utf8')
 const pin=JSON.parse(await readFile('scripts/privacy-release/queue-candidate.json','utf8'))
 const parentBytes=await readFile(parentPath)
 const parent=JSON.parse(parentBytes.toString('utf8'))
 if(parent.approved!==false||parent.installable!==false||parent.installsLedger!==66||pin.version!==version||pin.name!==name||pin.requiresLedger!==66||pin.installsLedger!==67||pin.approved!==false||pin.installable!==false||sha(source)!==pin.sha256)throw Error('PRIVACY67_SOURCE_OR_PARENT')
 try{await readFile(join(root,'manifest.json'));throw Error('PRIVACY67_OUTPUT_EXISTS')}catch(e){if(e.code!=='ENOENT')throw e}
 await mkdir(root,{recursive:true,mode:0o700})
 const write=async(path,bytes)=>writeFile(join(root,path),bytes,{flag:'wx',mode:0o600})
 const pre=ledgerGuard({count:66,fingerprint:expectedStart,marker:'PREFLIGHT_VERIFIED'})
 const post=ledgerGuard({count:67,fingerprint:expectedFinal,source,marker:'READONLY_VERIFIED'})
 const preflight=`begin isolation level repeatable read read only;set local statement_timeout='5s';set local lock_timeout='2s';\n${activity}${pre}\nselect 'PRIVACY67_PREFLIGHT_VERIFIED' as code;rollback;\n`
 const install=`begin;set local statement_timeout='60s';set local lock_timeout='5s';\nselect pg_advisory_xact_lock(2101,1);\n${activity}${ledgerGuard({count:66,fingerprint:expectedStart,marker:'PREFLIGHT_VERIFIED'})}\n${transactionBody(source)}\ninsert into supabase_migrations.schema_migrations(version,name,statements) values(${q(version)},${q(name)},array[${q(source)}]::text[]);\n${post}\ncommit;\nselect 'PRIVACY67_COMMITTED' as code;\n`
 const verify=`begin isolation level repeatable read read only;set local statement_timeout='5s';set local lock_timeout='2s';\n${post}\nselect 'PRIVACY67_READONLY_VERIFIED' as code;rollback;\n`
 const reconcile=`begin isolation level repeatable read read only;set local statement_timeout='5s';set local lock_timeout='2s';\nselect count(*)::int as ledger_count,encode(sha256(convert_to(jsonb_agg(to_jsonb(m) order by version)::text,'UTF8')),'hex') as ledger_fingerprint from supabase_migrations.schema_migrations m;\nselect version,name,case when cardinality(statements)=1 then encode(sha256(convert_to(statements[1],'UTF8')),'hex') end as source_sha256 from supabase_migrations.schema_migrations order by version;\nrollback;\n`
 const files={'00-preflight.sql':preflight,'01-install.sql':install,'90-verify.sql':verify,'95-reconcile-readonly.sql':reconcile,'migration.sql':source,'README.md':`# Beyuno privacy queue migration 67\n\nIncremental 66 -> 67 installation only. This artifact records explicit owner authorization separately from technical qualification and legal review. It does not enable public registration, matching, photos, push, email or schedules.\n\nExpected start fingerprint: ${expectedStart}. Expected final fingerprint: ${expectedFinal}. Parent ledger 64 -> 66 manifest SHA-256: ${sha(parentBytes)}.\n\nRun 00-preflight.sql, then 01-install.sql exactly once, then independently run 90-verify.sql. Require PRIVACY67_PREFLIGHT_VERIFIED, PRIVACY67_COMMITTED and PRIVACY67_READONLY_VERIFIED. Stop on any mismatch or ambiguous result; use only 95-reconcile-readonly.sql to inspect an uncertain state. This artifact is not a claim of independent review.\n`}
 const hashes={}
 for(const [path,bytes]of Object.entries(files)){await write(path,bytes);hashes[path]=sha(bytes)}
 const sourceHashes={}
 for(const path of [sourcePath,'scripts/privacy-release/queue-candidate.json','scripts/privacy-release/queue-installation.mjs','scripts/schema-installation/sql-boundaries.mjs','scripts/account-privacy/cloud.mjs','scripts/account-privacy/queue.mjs','scripts/account-privacy/worker.mjs','scripts/hosted-privacy.mjs','scripts/supabase-edge/handlers.mjs','scripts/supabase-edge/schedule.mjs','tests/privacy-queue.test.mjs','tests/privacy-queue-installation.test.mjs','tests/privacy-scheduler.test.mjs'])sourceHashes[path]=sha(await readFile(path))
 const manifest={schemaVersion:1,project:'exampleprojectrefabc',requiresLedger:66,installsLedger:67,expectedStartFingerprint:expectedStart,expectedFinalFingerprint:expectedFinal,parentManifest:{path:parentPath,sha256:sha(parentBytes)},ownerAuthorization:{recorded:true,scope:'install migration 67 only after pinned preflight and independent verification',basis:ownerAuthorization,independentReview:'not_claimed'},legalApproval:false,activation:'none',qualification:'pending',installable:false,sourceHashes,hashes}
 const bytes=JSON.stringify(manifest,null,2)+'\n';await write('manifest.json',bytes)
 return{root,manifestSha256:sha(bytes),files:Object.keys(hashes).length,ownerAuthorized:true,independentReview:false,installable:false}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const output=process.argv[2];if(!output){console.error('PRIVACY67_OUTPUT_REQUIRED');process.exitCode=2}else preparePrivacyQueueInstallation(output).then(result=>console.log(JSON.stringify(result))).catch(()=>{console.error('PRIVACY67_PREPARATION_FAILED');process.exitCode=1})
}
