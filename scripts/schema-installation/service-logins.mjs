// Credential-free LOCAL packaging only. No connection, password generation,
// provisioning, provider call or activation. Separate owner authority is needed.
import{readFile,writeFile,mkdir,lstat}from'node:fs/promises'
import{join,resolve}from'node:path'
import{createHash}from'node:crypto'
import{emailIdentitySql}from'../serverless/safety-email.mjs'
import{privacyRpcSignatures}from'../account-privacy/cloud.mjs'
export const serviceLogins=Object.freeze([
 {login:'beyuno_privacy_login',capability:'account_privacy_backend',rpc:privacyRpcSignatures(63)},
 {login:'beyuno_push_login',capability:'push_delivery_backend',rpc:['private.push_ready()','private.push_tick()','private.push_claim()','private.push_authorize(uuid,uuid)','private.push_result(uuid,uuid,text,integer)']},
 {login:'beyuno_safety_email_login',capability:'safety_email_backend',rpc:['private.safety_email_claim()','private.safety_email_finish(uuid,uuid,boolean)','private.safety_email_attempt(uuid,uuid,text)','private.safety_email_attempt_result(uuid,uuid,text,boolean)']},
])
const quote=s=>"'"+s.replaceAll("'","''")+"'",sha=b=>createHash('sha256').update(b).digest('hex')
const owner=`if current_database()<>'postgres' or current_user<>'postgres' or session_user<>'postgres' or current_setting('role')<>'none' or auth.uid() is not null then raise exception 'SLOGIN63_OWNER';end if;
if (select count(*) from supabase_migrations.schema_migrations)<>63 or (select encode(sha256(convert_to(jsonb_agg(to_jsonb(m) order by version)::text,'UTF8')),'hex') from supabase_migrations.schema_migrations m)<>'f86db9b45fd464514ab2e17256954cdc122908d5d7d52fe8fc1cd38d12b398a7' then raise exception 'SLOGIN63_LEDGER';end if;
if (select count(*) from public.legal_documents)<>2 or not exists(select 1 from public.legal_documents where document_type='terms' and version='beyuno-terms-en-beta-v3' and is_active) or not exists(select 1 from public.legal_documents where document_type='privacy' and version='beyuno-privacy-en-beta-v5' and is_active) then raise exception 'SLOGIN63_LEGAL';end if;
if exists(select 1 from auth.users) or exists(select 1 from public.profiles) or exists(select 1 from storage.objects) or exists(select 1 from public.legal_acceptances) then raise exception 'SLOGIN63_DATA_NOT_EMPTY';end if;
if not (select not production_enabled from private.operational_boundary where singleton) or not (select not clean_initialized from private.beta_environment where singleton) or not (select not enabled from private.notification_config where singleton) or to_regclass('cron.job') is not null then raise exception 'SLOGIN63_GATES';end if;`
function contractSql(s){
 const start=emailIdentitySql.indexOf(' and (select count(*)=2');if(start<0)throw Error('SLOGIN_CATALOG_BOUNDARY')
 return ('select true'+emailIdentitySql.slice(start)).replaceAll('$1',quote(s.login)).replaceAll('$2',quote(s.capability)).replaceAll('$3','array['+s.rpc.map(quote).join(',')+']')
}
export function serviceLoginSql(){
 const names=serviceLogins.map(s=>quote(s.login)).join(',')
 let pre=owner+`\nif exists(select 1 from pg_roles where rolname in(${names})) then raise exception 'SLOGIN63_ROLE_COLLISION';end if;\n`
 for(const s of serviceLogins)pre+=`if not exists(select 1 from pg_roles where rolname=${quote(s.capability)} and not rolcanlogin and not rolinherit and not rolsuper and not rolcreatedb and not rolcreaterole and not rolreplication and not rolbypassrls) then raise exception 'SLOGIN63_CAPABILITY';end if;\n`
 pre+="if not pg_try_advisory_xact_lock(2101,1) then raise exception 'SLOGIN63_BUSY';end if;\n"
 let verify=`if (select count(*) from pg_roles where rolname in(${names}))<>3 then raise exception 'SLOGIN63_REQUIRED_ROLES';end if;\n`
 for(const s of serviceLogins)verify+=`if (${contractSql(s)}) is not true then raise exception 'SLOGIN63_RESTRICTED_CONTRACT';end if;
if has_schema_privilege(${quote(s.login)},'private','USAGE') or not has_database_privilege(${quote(s.login)},'postgres','CONNECT') or not has_schema_privilege(${quote(s.login)},'supabase_migrations','USAGE') or not has_table_privilege(${quote(s.login)},'supabase_migrations.schema_migrations','SELECT') or has_schema_privilege(${quote(s.login)},'supabase_migrations','CREATE') or has_table_privilege(${quote(s.login)},'supabase_migrations.schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then raise exception 'SLOGIN63_METADATA_GRANTS';end if;\n`
 const create=serviceLogins.map(s=>`create role ${s.login} login noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls password null;
grant ${s.capability} to ${s.login} with admin false,inherit false,set true;
grant connect on database postgres to ${s.login};grant usage on schema supabase_migrations to ${s.login};grant select on supabase_migrations.schema_migrations to ${s.login};`).join('\n')
 return {install:`begin;set local statement_timeout='5s';set local lock_timeout='2s';do $pre$ begin\n${pre}end $pre$;\n${create}\ndo $verify$ begin\n${verify}end $verify$;\ncommit;select 'SLOGIN63_COMMITTED' as code;\n`,verify:`begin read only;set local statement_timeout='5s';do $verify$ begin\n${owner}\n${verify}end $verify$;select 'SLOGIN63_READONLY_VERIFIED' as code;rollback;\n`}
}
export async function prepareServiceLoginBundle(output){
 const root=resolve(output);try{await lstat(root);throw Error('SLOGIN_OUTPUT_EXISTS')}catch(e){if(e.code!=='ENOENT')throw e}await mkdir(root,{recursive:true,mode:0o700});const sql=serviceLoginSql(),files={'01-create-service-logins.sql':sql.install,'90-verify-service-logins.sql':sql.verify,'roles.json':JSON.stringify(serviceLogins,null,2)+'\n','README.md':'# Credential-free service LOGIN candidate\n\nExact Cloud63/closed/empty/legal guards. Creates only three passwordless LOGIN identities, sole NOINHERIT/SET capability memberships and metadata-only grants. No credentials, usable password authentication, service secrets, business authority or activation are provisioned. No migrations/ledger writes. Separate owner credential-authority approval and exact executable artifact approval are required before hosted execution. Unique SCRAM credential establishment and each service hosted read-only acceptance remain separate. CurrentCloud64 requires a separately reconciled exact64 package; never bypass the63 guard.\n'};const hashes={};for(const[p,b]of Object.entries(files)){await writeFile(join(root,p),b,{mode:0o600,flag:'wx'});hashes[p]=sha(b)}const sourceHashes={};for(const p of['scripts/schema-installation/service-logins.mjs','scripts/serverless/safety-email.mjs','scripts/account-privacy/cloud.mjs'])sourceHashes[p]=sha(await readFile(p));const m=JSON.stringify({project:'exampleprojectrefabc',expectedLedger:63,approved:false,credentialsIncluded:false,scope:'three passwordless restricted service LOGIN identities only',sourceHashes,hashes},null,2)+'\n';await writeFile(join(root,'manifest.json'),m,{mode:0o600,flag:'wx'});return{root,manifestSha256:sha(m),hashes}
}
