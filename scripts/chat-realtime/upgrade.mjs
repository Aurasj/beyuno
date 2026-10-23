// Fixed migration 54 only. SQL builders perform no I/O.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {approvedLedgers,ledgerRowsSql,chatRealtimeMigration as candidate} from '../linux-dev/schema.mjs'
import {sqlLiteral as q} from '../matching-worker-local-db.mjs'
export const marker='chat_realtime_54_install_verified'
export const routines=['chat_notification_eligible(uuid,uuid,uuid)','chat_notification_receive(text)','chat_notification_dispatch(uuid)','chat_notification_message()','chat_notification_relationship()']
export const operations=['PRECONDITIONS','BEFORE_SNAPSHOT','CANDIDATE','PRESERVATION','LEDGER','COMMIT']
const op=name=>`select 'P54_OP_${name}';\n`
const normal=e=>`regexp_replace(${e},'[[:space:]]','','g')`
const receive="((extension = 'broadcast'::text) AND private.chat_notification_receive(topic))"
const outside="(topic !~~ 'beyuno:chat:%'::text)"
const policies=[['receive','r',true,'authenticated',receive,null],['read_fence','r',false,'authenticated',`(${outside} OR ${receive})`,null],['anon_read_fence','r',false,'anon',outside,null],['write_fence','a',false,'anon,authenticated',null,outside],['update_fence','w',false,'anon,authenticated',outside,outside],['delete_fence','d',false,'anon,authenticated',outside,null]]
export function validateSource(source){assert.equal(createHash('sha256').update(source).digest('hex'),candidate.sha256,'P54_SOURCE_CHANGED')}
export const seals=`if not exists(select 1 from private.operational_boundary where singleton and not production_enabled)
 or not exists(select 1 from private.beta_environment where singleton and not clean_initialized and initialized_at is null)
 or not exists(select 1 from pg_constraint where conrelid='private.operational_boundary'::regclass and contype='c' and pg_get_constraintdef(oid) ~ 'NOT production_enabled')
 then raise exception 'P54_SEALS';end if;`
export const identity=`if current_database()<>'postgres' or current_user<>'postgres' or session_user<>'postgres' or current_setting('role')<>'none'
 or current_setting('server_version_num')::int/10000<>17 or current_setting('standard_conforming_strings')<>'on' then raise exception 'P54_IDENTITY';end if;`
// Native functions are required, never replaced or approximated by test stubs.
export const nativeSql=`if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is null
 or to_regprocedure('realtime.authorize(text,text,text,text,text,text[],text[])') is null
 or not coalesce((select relrowsecurity and not relforcerowsecurity from pg_class where oid=to_regclass('realtime.messages')),false)
 or not has_table_privilege('authenticated','realtime.messages','SELECT')
 or not has_function_privilege('postgres','realtime.send(jsonb,text,text,boolean)','EXECUTE')
 or not has_function_privilege('postgres','realtime.authorize(text,text,text,text,text,text[],text[])','EXECUTE')
 or not has_table_privilege('postgres','realtime.messages','INSERT')
 or not exists(select 1 from realtime.schema_migrations where version=20261009120000)
 or (select max(version) from realtime.schema_migrations)<>20261009120000
 then raise exception 'P54_NATIVE_REALTIME';end if;
 if exists(select 1 from (values
 ('realtime.send(jsonb,text,text,boolean)','d65250d0c0f8e9ec5c283744d0272626ca0f1e13a034ee07b2d0c92fc6d4557a'),
 ('realtime.authorize(text,text,text,text,text,text[],text[])','cad407200ceea9cb6eca1b1941ea53a291504cea5b85047ae2d82835ab73ea95')) e(sig,digest)
 left join pg_proc p on p.oid=to_regprocedure(e.sig) where p.oid is null or p.prosecdef or p.proowner<>'supabase_realtime_admin'::regrole
 or encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')<>e.digest) then raise exception 'P54_NATIVE_FUNCTION_IDENTITY';end if;
 if exists(select 1 from pg_roles where rolname in('anon','authenticated') and (rolsuper or rolbypassrls))
 or has_table_privilege('authenticated','private.messages','SELECT,INSERT,UPDATE,DELETE')
 or has_table_privilege('anon','private.messages','SELECT,INSERT,UPDATE,DELETE') then raise exception 'P54_MESSAGE_BOUNDARY';end if;`
export function installedSql(source){
 validateSource(source)
 const expected=routines.map(sig=>{
  const name=sig.split('(')[0],body=source.match(new RegExp('create function private\\.'+name+'\\([\\s\\S]*?as \\$\\$([\\s\\S]*?)\\$\\$;'))?.[1]
  assert.ok(body,'P54_FUNCTION_MISSING')
  return `(${q('private.'+sig)},${q(body)})`
 }).join(',')
 const expr=v=>v===null?'null':q(v)
 return `if exists(select 1 from (values ${expected}) e(sig,body) left join pg_proc p on p.oid=to_regprocedure(e.sig)
 where p.oid is null or p.prosrc is distinct from e.body or p.proowner<>'postgres'::regrole or not p.prosecdef or p.provolatile<>'v'
 or p.prolang<>(select oid from pg_language where lanname='plpgsql')
 or cardinality(p.proconfig) is distinct from 1 or not(p.proconfig && array['search_path=','search_path=""'])
 or exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
 where a.grantee<>p.proowner and not(e.sig='private.chat_notification_receive(text)' and a.grantee='authenticated'::regrole)))
 or not has_function_privilege('authenticated','private.chat_notification_receive(text)','EXECUTE') then raise exception 'P54_FUNCTION_SECURITY';end if;
 if exists(select 1 from (values ${policies.map(([n,cmd,permissive,roles,qual,check])=>`(${q('chat_notification_'+n)},${q(cmd)},${permissive},array[${roles.split(',').map(r=>q(r)+'::regrole::oid').join(',')}],${expr(qual)},${expr(check)})`).join(',')}) e(name,cmd,permissive,roles,qual,chk)
 left join pg_policy p on p.polrelid='realtime.messages'::regclass and p.polname=e.name
 where p.oid is null or p.polcmd::text<>e.cmd or p.polpermissive is distinct from e.permissive
 or (select array_agg(r order by r) from unnest(p.polroles) r) is distinct from (select array_agg(r order by r) from unnest(e.roles) r)
 or ${normal('pg_get_expr(p.polqual,p.polrelid)')} is distinct from ${normal('e.qual')}
 or ${normal('pg_get_expr(p.polwithcheck,p.polrelid)')} is distinct from ${normal('e.chk')}) then raise exception 'P54_POLICIES';end if;
 if exists(select 1 from (values ('private.messages','chat_notification_message',5,'private.chat_notification_message()'),
 ('private.conversations','chat_notification_relationship',17,'private.chat_notification_relationship()')) e(rel,name,kind,func)
 left join pg_trigger t on t.tgrelid=e.rel::regclass and t.tgname=e.name
 where t.oid is null or t.tgfoid<>to_regprocedure(e.func) or t.tgtype<>e.kind or t.tgenabled<>'O' or t.tgisinternal
 or t.tgqual is not null or t.tgnargs<>0 or cardinality(t.tgattr::smallint[])<>0) then raise exception 'P54_TRIGGERS';end if;`
}
export function verifySql(source,migrations,{before=false}={}){
 validateSource(source)
 const rows=approvedLedgers(migrations)[before?2:3]
 return `begin read only;set local statement_timeout='20s';do $verify$ begin ${identity}${nativeSql}${seals}
 if (${ledgerRowsSql}) is distinct from ${q(JSON.stringify(rows))}::jsonb then raise exception 'P54_LEDGER';end if;
 if exists(select 1 from pg_stat_activity where application_name='beyuno_realtime54_install' and pid<>pg_backend_pid()) then raise exception 'P54_INSTALL_SESSION_PRESENT';end if;
 ${before?"if exists(select 1 from pg_proc where pronamespace='private'::regnamespace and proname like 'chat_notification_%') or exists(select 1 from pg_policy where polrelid='realtime.messages'::regclass and polname like 'chat_notification_%') then raise exception 'P54_PARTIAL_INSTALL';end if;":installedSql(source)}end $verify$;rollback;select 'chat_realtime_54_readonly_verified';`
}
export function upgradeSql(source,migrations){
 validateSource(source)
 assert.equal(source.split('\nbegin;\n').length,2);assert.match(source,/\ncommit;\s*$/)
 const ledger=approvedLedgers(migrations),gate='select pg_advisory_xact_lock(2101,1);'
 assert.equal(source.split(gate).length,2)
 const names=routines.map(s=>q(s.split('(')[0])).join(',')
 const pre=`${op('PRECONDITIONS')}do $pre$ begin ${identity}${nativeSql}${seals}
 if current_setting('transaction_isolation')<>'serializable' or (${ledgerRowsSql}) is distinct from ${q(JSON.stringify(ledger[2]))}::jsonb then raise exception 'P54_START_LEDGER';end if;
 if exists(select 1 from pg_proc where pronamespace='private'::regnamespace and proname in(${names}))
 or exists(select 1 from pg_policy where polrelid='realtime.messages'::regclass and polname like 'chat_notification_%')
 or exists(select 1 from pg_trigger where tgname in('chat_notification_message','chat_notification_relationship')) then raise exception 'P54_PARTIAL_INSTALL';end if;end $pre$;
 create function pg_temp.p54_snapshot() returns jsonb language plpgsql set search_path='' as $snapshot$
 declare t record;h text;result jsonb:='{}';begin
 for t in select n.nspname,c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in('auth','storage','public','private') and c.relkind in('r','p') order by 1,2 loop
 execute format('select encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),''[]''::jsonb)::text,''UTF8'')),''hex'') from %I.%I t',t.nspname,t.relname) into h;
 result:=result||jsonb_build_object(t.nspname||'.'||t.relname,h);end loop;
 -- Keep SQL whole-row aliases distinct from the PL/pgSQL loop record t.
 -- EXECUTE above parses its own SQL, so its local alias does not collide.
 begin
 return result||jsonb_build_object('routines',(select jsonb_agg(to_jsonb(p) order by p.oid) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in('auth','storage','public','private','realtime') and not(n.nspname='private' and p.proname in(${names}))),
 'existing_policies',(select jsonb_agg(to_jsonb(p) order by p.oid) from pg_policy p where p.polname not like 'chat_notification_%'),
 'existing_triggers',(select jsonb_agg(to_jsonb(trigger_row) order by trigger_row.oid) from pg_catalog.pg_trigger as trigger_row where trigger_row.tgname not in('chat_notification_message','chat_notification_relationship')),
 'table_security',(select jsonb_agg(jsonb_build_array(c.oid,c.relowner,c.relacl,c.relrowsecurity,c.relforcerowsecurity) order by c.oid) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in('auth','storage','public','private','realtime') and c.relkind in('r','p')),
 'publications',(select jsonb_agg(to_jsonb(p) order by p.oid) from pg_publication p),
 'publication_tables',(select jsonb_agg(to_jsonb(p) order by p.oid) from pg_publication_rel p));
 exception when others then
  raise exception using errcode=sqlstate,message='P54_SNAPSHOT_CATALOG_FAILED';
 end;
 end $snapshot$;
 ${op('BEFORE_SNAPSHOT')}create temp table p54_before on commit drop as select pg_temp.p54_snapshot() evidence;
 ${op('CANDIDATE')}`
 const post=`${op('PRESERVATION')}do $post$ begin ${installedSql(source)}${seals}
 if pg_temp.p54_snapshot() is distinct from (select evidence from pg_temp.p54_before) then raise exception 'P54_PRESERVATION';end if;end $post$;
 ${op('LEDGER')}insert into supabase_migrations.schema_migrations(version,name,statements) values(${q(candidate.version)},${q(candidate.name)},array[${q(source)}]::text[]);
 do $ledger$ begin if (${ledgerRowsSql}) is distinct from ${q(JSON.stringify(ledger[3]))}::jsonb then raise exception 'P54_END_LEDGER';end if;end $ledger$;
 ${op('COMMIT')}commit;select '${marker}';\n`
 return source.replace('\nbegin;\n',"\nbegin isolation level serializable;\nset local transaction_timeout='60s';\n").replace(gate,()=>gate+'\n'+pre).replace(/\ncommit;\s*$/,()=> '\n'+post)
}
