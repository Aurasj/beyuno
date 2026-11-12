// Pure generation. No CLI/API/database access or credentials.
import {readFile,writeFile,mkdir,lstat} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {transactionBody,verifierBlock} from '../schema-installation/sql-boundaries.mjs'
import * as release from './candidate.mjs'
import * as push from '../push/restricted-candidate.mjs'
import * as email from '../email/fence-candidate.mjs'
import {emailFenceVerifier} from '../email/fence-installation.mjs'
const hash=b=>createHash('sha256').update(b).digest('hex'),q=s=>"'"+s.replaceAll("'","''")+"'"
export async function prepareMatchingRelease(output){
 const root=resolve(output)
 try{await lstat(root);throw Error('RELEASE_OUTPUT_EXISTS')}catch(e){if(e.code!=='ENOENT')throw e}
 const source=await readFile('supabase/pending-migrations/'+release.filename,'utf8'),previous=await readFile('supabase/pending-migrations/'+push.filename,'utf8'),fence=await readFile('supabase/pending-migrations/'+email.filename,'utf8')
 if(hash(source)!==release.sha256||hash(previous)!==push.sha256||hash(fence)!==email.sha256||!source.endsWith('commit;\n'))throw Error('RELEASE_SOURCE_CHANGED')
 const verified58=emailFenceVerifier(fence,previous)
 const guard=verifierBlock(verified58,'verify58','EMAIL58_READONLY_VERIFIED'),guard59=guard.replace('schema_migrations)<>58','schema_migrations)<>59')
 if(guard===guard59)throw Error('RELEASE_BASELINE_PARSE_REJECTED')
 const historical=await readFile('supabase/migrations/20261019080000_matching_control_fail_closed.sql','utf8')
 const expression='(select production_enabled from private.operational_boundary where singleton)'
 const targets=[...historical.matchAll(/CREATE OR REPLACE FUNCTION private\.(\w+)\((.*?)\)\n[\s\S]*?AS \$function\$([\s\S]*?)\$function\$;/g)].filter(m=>m[3].includes(expression))
 if(targets.length!==6||targets.some(m=>!source.includes(hash(m[3]))))throw Error('RELEASE_TARGET_SOURCE_CHANGED')
 const bodyChecks=targets.map(m=>`if not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname=${q(m[1])} and prosecdef and pg_get_userbyid(proowner)='postgres' and cardinality(proconfig)=1 and proconfig && array['search_path=','search_path=""'] and encode(sha256(convert_to(prosrc,'UTF8')),'hex')=${q(hash(m[3].replaceAll(expression,'private.production_release_enabled()')))}) then raise exception 'RELEASE59_FUNCTION_SOURCE';end if;`).join('\n')
 const state=`do $release$ begin
 if (select count(*) from private.production_round_permits)<>0 or not exists(select 1 from pg_class where oid='private.production_round_permits'::regclass and relrowsecurity)
 or not exists(select 1 from supabase_migrations.schema_migrations where version=${q(release.version)} and name='matching_beta_release' and statements=array[${q(source)}]::text[]) then raise exception 'RELEASE59_STATE';end if;
 if exists(select 1 from unnest(array['anon','authenticated','service_role','matching_contract_worker']) r where has_table_privilege(r,'private.production_round_permits','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
 or has_function_privilege(r,'private.authorize_production_round(date,uuid[],uuid,text,text)','EXECUTE') or has_function_privilege(r,'private.revoke_production_round(uuid)','EXECUTE')) then raise exception 'RELEASE59_PERMISSIONS';end if;
 ${bodyChecks}
 end $release$;\n`
 const limits="set local statement_timeout='5s';set local lock_timeout='2s';\n"
 const activity="do $activity$ begin if exists(select 1 from pg_stat_activity where pid<>pg_backend_pid() and backend_type='client backend' and (state='active' or state like 'idle in transaction%')) or exists(select 1 from pg_locks where pid<>pg_backend_pid() and not granted) then raise exception 'RELEASE59_ACTIVITY_UNCONFIRMED';end if;end $activity$;\n"
 const install='begin;\n'+limits+"do $lock$ begin if not pg_try_advisory_xact_lock(2101,1) then raise exception 'RELEASE59_BUSY';end if;end $lock$;\n"+guard+transactionBody(source)+`insert into supabase_migrations.schema_migrations(version,name,statements) values(${q(release.version)},'matching_beta_release',array[${q(source)}]::text[]);\n`+guard59+state+"commit;select 'RELEASE59_COMMITTED' as code;\n"
 const files={'00-preflight.sql':'begin isolation level repeatable read read only;\n'+limits+guard+activity+"select 'RELEASE59_PREFLIGHT_VERIFIED' as code,58 as ledger;rollback;\n",['059-'+release.filename]:install,'90-verify.sql':'begin isolation level repeatable read read only;\n'+limits+guard59+state+"select 'RELEASE59_READONLY_VERIFIED' as code,59 as ledger;rollback;\n",'95-reconcile-readonly.sql':"begin isolation level repeatable read read only;"+limits+"select count(*)::int as ledger from supabase_migrations.schema_migrations;select to_regclass('private.production_round_permits') is not null as permit_schema_present;select production_enabled from private.operational_boundary where singleton;rollback;\n",'README.md':'Source-only candidate59. No authorization to install or arm. First install57/58 and register approved legal metadata at ledger58, while Auth/app/object counts remain empty. Fresh authoritative project/Free/health/Auth closure/identity/activity/locks and exact source hashes are mandatory. Require RELEASE59_PREFLIGHT_VERIFIED/58, install once/RELEASE59_COMMITTED, independent RELEASE59_READONLY_VERIFIED/59. Installation creates zero permits and preserves the original hard false constraint. On uncertainty STOP, use95 read-only reconcile, no retry/ledger repair/schema rollback. Owner must separately authorize date/cohort/evidence and runtime activation after acceptance; no real-user photo scope until erasure decision. See docs/beyuno-production-release.md.\n'}
 await mkdir(root,{recursive:true,mode:0o700});const hashes={}
 for(const [p,b]of Object.entries(files)){await writeFile(join(root,p),b,{mode:0o600,flag:'wx'});hashes[p]=hash(b)}
 const manifest=JSON.stringify({project:'exampleprojectrefabc',requiresLedger:58,source:release.filename,sourceSha256:release.sha256,installed:false,activation:'none',hashes},null,2)+'\n'
 await writeFile(join(root,'manifest.json'),manifest,{mode:0o600,flag:'wx'})
 return {root,manifestSha256:hash(manifest),hostedOperations:'not_executed'}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){if(process.argv.length!==3)throw Error('RELEASE_PRIVATE_OUTPUT_REQUIRED');prepareMatchingRelease(process.argv[2]).then(r=>console.log(JSON.stringify(r))).catch(()=>{console.error('RELEASE_LOCAL_PREPARATION_UNCONFIRMED');process.exitCode=1})}
