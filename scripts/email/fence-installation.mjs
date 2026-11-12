// Pure preparation. Never connects, reads secrets or executes SQL.
import {createHash} from 'node:crypto'
import * as fence from './fence-candidate.mjs'
import * as push from '../push/restricted-candidate.mjs'
const hash=v=>createHash('sha256').update(v).digest('hex'),q=v=>"'"+v.replaceAll("'","''")+"'"
const oldPrefix='8736f198114f15ac1974e7ee95416b49769f10c9f53ffa2d3187073d4a3b98da'
function check(source,previous){if(hash(source)!==fence.sha256||hash(previous)!==push.sha256||!source.endsWith('commit;\n'))throw Error('EMAIL58_SOURCE_CHANGED')}
export function emailFenceBodies(source){
 if(hash(source)!==fence.sha256)throw Error('EMAIL58_SOURCE_CHANGED')
 const entries=[...source.matchAll(/create (?:or replace )?function private\.(safety_email_claim|safety_email_attempt|safety_email_attempt_result)\([^]*?set search_path='' as \$\$([^]*?)\$\$;/g)]
 if(entries.length!==3||new Set(entries.map(m=>m[1])).size!==3)throw Error('EMAIL58_FUNCTION_PARSE_REJECTED')
 return Object.fromEntries(entries.map(m=>[m[1],m[2]])) // Verbatim comments/line endings.
}
function assertions(source,previous,installed){
 const count=installed?58:57
 const fn=installed?Object.entries(emailFenceBodies(source)).map(([name,body])=>{
  const signature='private.'+name+(name==='safety_email_claim'?'()':name==='safety_email_attempt'?'(uuid,uuid,text)':'(uuid,uuid,text,boolean)')
  return `if not exists(select 1 from pg_proc where oid=to_regprocedure(${q(signature)}) and prosecdef and pg_get_userbyid(proowner)='postgres' and cardinality(proconfig)=1 and proconfig && array['search_path=','search_path=""'] and encode(sha256(convert_to(prosrc,'UTF8')),'hex')=${q(hash(body))}) or not has_function_privilege('safety_email_backend',${q(signature)},'EXECUTE') or has_function_privilege('anon',${q(signature)},'EXECUTE') or has_function_privilege('authenticated',${q(signature)},'EXECUTE') or has_function_privilege('service_role',${q(signature)},'EXECUTE') then raise exception 'EMAIL58_FUNCTION_SECURITY';end if;`
 }).join('\n'):''
 return `do $verify58$ begin
 if current_database()<>'postgres' or current_user<>'postgres' or session_user<>'postgres' or current_setting('role')<>'none' or current_setting('server_version_num')::int not between 170000 and 179999 then raise exception 'EMAIL58_IDENTITY';end if;
 if (select count(*) from supabase_migrations.schema_migrations)<>${count}
 or (select encode(sha256(convert_to(jsonb_agg(to_jsonb(m) order by version)::text,'UTF8')),'hex') from supabase_migrations.schema_migrations m where version<${q(push.version)}) is distinct from '${oldPrefix}'
 or not exists(select 1 from supabase_migrations.schema_migrations where version=${q(push.version)} and name=${q(push.filename.slice(15,-4))} and statements=array[${q(previous)}]::text[])
 ${installed?'or not exists(select 1 from supabase_migrations.schema_migrations where version='+q(fence.version)+' and name='+q(fence.filename.slice(15,-4))+' and statements=array['+q(source)+']::text[])':''}
 then raise exception 'EMAIL58_LEDGER';end if;
 if (select count(*) from auth.users)<>0 or (select count(*) from auth.identities)<>0 or (select count(*) from auth.sessions)<>0 or (select count(*) from public.profiles)<>0 or (select count(*) from storage.objects)<>0 or (select count(*) from storage.buckets)<>2
 or not exists(select 1 from storage.buckets where id='private-profile-photos' and name=id and public=false and file_size_limit=5000000 and allowed_mime_types=array['image/jpeg']::text[])
 or not exists(select 1 from storage.buckets where id='private-photo-quarantine' and name=id and public=false and file_size_limit=2500028 and allowed_mime_types=array['application/octet-stream']::text[]) then raise exception 'EMAIL58_PRESERVATION';end if;
 if not exists(select 1 from private.operational_boundary where singleton and not production_enabled) or not exists(select 1 from private.beta_environment where singleton and not clean_initialized) or not exists(select 1 from private.notification_config where singleton and not enabled) then raise exception 'EMAIL58_DISABLED_REQUIRED';end if;
 if not exists(select 1 from pg_class where oid='private.safety_email_outbox'::regclass and relrowsecurity) or has_table_privilege('safety_email_backend','private.safety_email_outbox','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') then raise exception 'EMAIL58_OUTBOX_SECURITY';end if;
 ${fn}
 end $verify58$;\n`
}
export function emailFencePreflight(source,previous){
 check(source,previous)
 return "begin isolation level repeatable read read only;set local statement_timeout='5s';set local lock_timeout='2s';\n"+assertions(source,previous,false)+
 "do $activity$ begin if exists(select 1 from pg_stat_activity where pid<>pg_backend_pid() and backend_type='client backend' and (state='active' or state like 'idle in transaction%')) or exists(select 1 from pg_locks where pid<>pg_backend_pid() and not granted) then raise exception 'EMAIL58_ACTIVITY_UNCONFIRMED';end if;end $activity$;\nselect 'EMAIL58_PREFLIGHT_VERIFIED' as code,57 as ledger;rollback;\n"
}
export function emailFenceInstaller(source,previous){
 check(source,previous)
 const pre="do $lock$ begin if not pg_try_advisory_xact_lock(2101,1) then raise exception 'EMAIL58_INSTALLATION_BUSY';end if;end $lock$;\n"+assertions(source,previous,false)
 return source.replace('begin;\n',"begin;\nset local statement_timeout='5s';set local lock_timeout='2s';\n"+pre).slice(0,-'commit;\n'.length)+
 `insert into supabase_migrations.schema_migrations(version,name,statements) values(${q(fence.version)},${q(fence.filename.slice(15,-4))},array[${q(source)}]::text[]);\n`+
 assertions(source,previous,true)+"commit;\nselect 'EMAIL58_COMMITTED' as code;\n"
}
export function emailFenceVerifier(source,previous){
 check(source,previous)
 return "begin isolation level repeatable read read only;set local statement_timeout='5s';set local lock_timeout='2s';\n"+assertions(source,previous,true)+"select 'EMAIL58_READONLY_VERIFIED' as code,58 as ledger;rollback;\n"
}
