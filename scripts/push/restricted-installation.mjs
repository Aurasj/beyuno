// Pure preparation only. No database connection, files, credentials or execution.
import {createHash} from 'node:crypto'
import {filename,version,sha256} from './restricted-candidate.mjs'
const hash=value=>createHash('sha256').update(value).digest('hex')
const literal=value=>"'"+value.replaceAll("'","''")+"'"
const prefix='8736f198114f15ac1974e7ee95416b49769f10c9f53ffa2d3187073d4a3b98da'
function checked(source){
 if(typeof source!=='string'||hash(source)!==sha256||!source.endsWith('commit;\n'))throw Error('RPUSH57_SOURCE_CHANGED')
 return source
}
function assertions(source){
 const body=source.match(/as \$body\$([\s\S]*?)\$body\$;/)?.[1]
 if(!body)throw Error('RPUSH57_SOURCE_CHANGED')
 return `do $verify57$ begin
 if current_database()<>'postgres' or current_user<>'postgres' or session_user<>'postgres' or current_setting('role')<>'none' then raise exception 'RPUSH57_IDENTITY';end if;
 if (select count(*) from supabase_migrations.schema_migrations)<>57
 or (select encode(sha256(convert_to(jsonb_agg(to_jsonb(m) order by m.version)::text,'UTF8')),'hex') from supabase_migrations.schema_migrations m where version<>${literal(version)}) is distinct from '${prefix}'
 or not exists(select 1 from supabase_migrations.schema_migrations where version=${literal(version)} and name=${literal(filename.slice(15,-4))} and statements=array[${literal(source)}]::text[])
 then raise exception 'RPUSH57_LEDGER';end if;
 if not exists(select 1 from pg_proc where oid='private.push_backend_guard()'::regprocedure and prosecdef and pg_get_userbyid(proowner)='postgres' and cardinality(proconfig)=1 and proconfig && array['search_path=','search_path=""'] and encode(sha256(convert_to(prosrc,'UTF8')),'hex')='${hash(body)}')
 or has_function_privilege('anon','private.push_backend_guard()','EXECUTE')
 or has_function_privilege('authenticated','private.push_backend_guard()','EXECUTE')
 or has_function_privilege('service_role','private.push_backend_guard()','EXECUTE')
 or has_function_privilege('push_delivery_backend','private.push_backend_guard()','EXECUTE')
 then raise exception 'RPUSH57_SECURITY';end if;
 if not exists(select 1 from private.notification_config where singleton and not enabled)
 or not exists(select 1 from private.operational_boundary where singleton and not production_enabled)
 or not exists(select 1 from private.beta_environment where singleton and not clean_initialized)
 then raise exception 'RPUSH57_DISABLED_REQUIRED';end if;
end $verify57$;\n`
}
export function restrictedPushInstaller(source){
 checked(source)
 // Keep the candidate's original BEGIN, advisory lock and all guards. Ledger and
 // postconditions are recorded before its sole COMMIT, never in a second request.
 return source.slice(0,-'commit;\n'.length)+
  `insert into supabase_migrations.schema_migrations(version,name,statements) values(${literal(version)},${literal(filename.slice(15,-4))},array[${literal(source)}]::text[]);\n`+
  assertions(source)+"commit;\nselect 'RPUSH57_COMMITTED' as code;\n"
}
export function restrictedPushVerifier(source){
 checked(source)
 return "begin isolation level repeatable read read only;\nset local statement_timeout='5s';set local lock_timeout='2s';\n"+
  assertions(source)+"select 'RPUSH57_READONLY_VERIFIED' as code,57 as ledger;\nrollback;\n"
}
