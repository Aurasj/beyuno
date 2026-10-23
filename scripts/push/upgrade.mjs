// Fixed migration 55 only. Pure SQL construction; no database/provider access.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {pushMigration as candidate,privacyMigration,chatRealtimeMigration,approvedLedgers,ledgerRowsSql} from '../linux-dev/schema.mjs'
import {sqlLiteral as q} from '../matching-worker-local-db.mjs'
import {identity,nativeSql,seals,installedSql as realtimeInstalled} from '../chat-realtime/upgrade.mjs'
export const marker='web_push_55_install_verified'
export const readonlyMarker='web_push_55_readonly_verified'
export const operations=['PRECONDITIONS','BEFORE_SNAPSHOT','CANDIDATE','PRESERVATION','LEDGER','COMMIT','VERIFY','RECONCILE']
const op=name=>`select 'P55_OP_${name}';\n`
export const tables=['notification_config','notification_preferences','push_subscriptions','notification_view_leases','notification_events','notification_message_windows','notification_deliveries']
const publicRoutines=['get_my_notifications()','set_my_notifications(boolean,boolean)','register_my_push(uuid,text,text,text)','revoke_my_push(uuid)','touch_my_notification_view(uuid,uuid,boolean)','resolve_my_notification(uuid)']
const workerRoutines=['push_ready()','push_tick()','push_claim()','push_authorize(uuid,uuid)','push_result(uuid,uuid,text,integer)']
export const routines=[...['push_config_guard()','push_actor()','push_intent(uuid,uuid,text,text,timestamp with time zone,timestamp with time zone)','push_message_event()','push_match_event()','push_backend_guard()','push_ready()','push_tick()','push_allowed(private.notification_events,private.push_subscriptions)','push_claim()','push_authorize(uuid,uuid)','push_result(uuid,uuid,text,integer)','push_privacy()'].map(s=>'private.'+s),...publicRoutines.map(s=>'public.'+s)]
const tableNames=tables.map(q).join(','),names=routines.map(s=>q(s.split('.')[1].split('(')[0])).join(',')
const newTable=`c.relnamespace='private'::regnamespace and c.relname in(${tableNames})`
const requiredColumns={
 'auth.users':'id email created_at email_confirmed_at deleted_at is_anonymous banned_until',
 'auth.sessions':'id user_id not_after',
 'public.profiles':'id first_name birth_date gender gender_custom city bio onboarding_completed_at created_at updated_at',
 'public.dating_preferences':'user_id preferred_genders min_age max_age relationship_intention updated_at',
 'public.legal_acceptances':'user_id document_id document_type accepted_at',
 'private.profile_interests':'user_id selected_ids catalog_version updated_at',
 'private.matching_participation':'user_id enabled eligible_from_round_date allow_second_chances second_chances_disclosure_version updated_at',
 'private.profile_disclosure_enrollments':'user_id accepted_at revoked_at notice_version',
 'private.photo_assets':'id created_at',
 'private.messages':'id conversation_id sender_id body created_at',
 'private.conversations':'id user_low user_high kind state',
 'private.matching_rounds':'id state',
 'private.daily_matches':'id round_id conversation_id user_low user_high state release_id published_at expires_at',
 'private.account_deletions':'user_id state',
}
const newTriggerNames="'push_config_guard','push_message_event','push_match_event','push_privacy'"
function body(source,name){
 const match=source.match(new RegExp('create (?:or replace )?function '+name.replaceAll('.','\\.')+'\\([\\s\\S]*?language (plpgsql|sql)[\\s\\S]*?as (\\$[a-z]*\\$)([\\s\\S]*?)\\2\\s*;','i'))
 assert.ok(match,'P55_SOURCE_ROUTINE_MISSING');const returnType=match[0].match(/returns\s+([\w. ]+?)\s+language/i)?.[1];assert.ok(returnType,'P55_SOURCE_RETURN_TYPE');return {language:match[1].toLowerCase(),body:match[3],returnType}
}
export function validateSources(source,privacy,realtime){
 for(const [text,pin] of [[source,candidate],[privacy,privacyMigration],[realtime,chatRealtimeMigration]])assert.equal(createHash('sha256').update(text).digest('hex'),pin.sha256,'P55_SOURCE_CHANGED')
}
function functionCheck(entries,label){
 return `if exists(select 1 from (values ${entries.map(e=>`(${q(e.signature)},${q(e.body)},${q(e.language)},${e.definer},${q(e.returnType)})`).join(',')}) e(sig,body,language,definer,rettype)
 left join pg_proc p on p.oid=to_regprocedure(e.sig) where p.oid is null or p.prosrc is distinct from e.body or p.prokind<>'f' or p.prorettype is distinct from to_regtype(e.rettype)
 or p.proowner<>'postgres'::regrole or p.prosecdef is distinct from e.definer or p.provolatile<>'v'
 or p.prolang<>(select oid from pg_language where lanname=e.language)
 or cardinality(p.proconfig) is distinct from 1 or not(p.proconfig && array['search_path=','search_path=""'])) then raise exception '${label}';end if;`
}
function dependencies(privacy,realtime,migrations){
 const gate=migrations.find(m=>m.name==='20261012220000_matching_lifecycle.sql')?.data?.toString();assert.ok(gate,'P55_ORIGINAL_SOURCE_REQUIRED')
 const entries=['private.privacy_available(uuid)','private.matching_verified_user()'].map(signature=>({signature,...body(privacy,signature.split('(')[0]),definer:true}))
 entries.push({signature:'private.lifecycle_gate()',...body(gate,'private.lifecycle_gate'),definer:false})
 return `${identity}${nativeSql}${seals}${realtimeInstalled(realtime)}${functionCheck(entries,'P55_DEPENDENCY_FUNCTION')}
 if exists(select 1 from (values ${Object.entries(requiredColumns).flatMap(([rel,columns])=>columns.split(' ').map(column=>`(${q(rel)},${q(column)})`)).join(',')}) e(rel,col)
 left join pg_attribute a on a.attrelid=to_regclass(e.rel) and a.attname=e.col and a.attnum>0 and not a.attisdropped where a.attnum is null)
 then raise exception 'P55_REQUIRED_COLUMN';end if;
 if not exists(select 1 from pg_roles where rolname='postgres' and rolcreaterole and not rolsuper)
 or not has_schema_privilege('postgres','private','CREATE') or not has_schema_privilege('postgres','private','USAGE')
 or not has_schema_privilege('postgres','public','CREATE') or not has_schema_privilege('postgres','public','USAGE')
 or not has_database_privilege('postgres',current_database(),'TEMP')
 or exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in('auth','storage','public','private') and c.relkind in('r','p') and not has_table_privilege('postgres',c.oid,'SELECT'))
 or not has_table_privilege('postgres','auth.users','REFERENCES') or not has_table_privilege('postgres','auth.sessions','REFERENCES')
 or not has_table_privilege('postgres','private.conversations','REFERENCES')
 or exists(select 1 from (values ('private.messages'),('private.matching_rounds'),('private.account_deletions')) e(rel) where not has_table_privilege('postgres',e.rel,'TRIGGER'))
 then raise exception 'P55_MIGRATION_PRIVILEGES';end if;
 if not exists(select 1 from pg_roles where rolname='account_privacy_backend' and not(rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolbypassrls or rolinherit))
 or not has_function_privilege('account_privacy_backend','private.privacy_finish_operational(uuid)','EXECUTE')
 or not has_function_privilege('authenticated','public.export_my_personal_data()','EXECUTE')
 or has_function_privilege('anon','public.export_my_personal_data()','EXECUTE')
 or exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid='public.export_my_personal_data()'::regprocedure and a.grantee not in(p.proowner,'authenticated'::regrole))
 or has_table_privilege('authenticated','private.account_deletions','SELECT,INSERT,UPDATE,DELETE')
 then raise exception 'P55_PRIVACY_BOUNDARY';end if;
 if exists(select 1 from (values ('auth.uid()','uuid'),('auth.jwt()','jsonb'),('auth.role()','text'),('pg_catalog.gen_random_uuid()','uuid')) e(sig,ret)
 left join pg_proc p on p.oid=to_regprocedure(e.sig) where p.oid is null or p.prorettype<>e.ret::regtype or not has_function_privilege('postgres',p.oid,'EXECUTE'))
 then raise exception 'P55_NATIVE_DEPENDENCY';end if;
 if exists(select 1 from pg_publication where puballtables) or exists(select 1 from pg_publication_namespace where pnnspid='private'::regnamespace)
 or exists(select 1 from pg_publication_rel pr join pg_class c on c.oid=pr.prrelid where ${newTable})
 then raise exception 'P55_PUBLICATION_BOUNDARY';end if;`
}
function beforeSql(privacy){
 return `if exists(select 1 from pg_roles where rolname='push_delivery_backend')
 or exists(select 1 from pg_class c where ${newTable})
 or exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname like 'push_%' or n.nspname='public' and p.proname in(${names}))
 or exists(select 1 from pg_trigger where tgname in(${newTriggerNames})) then raise exception 'P55_PARTIAL_INSTALL';end if;
 ${functionCheck([{signature:'public.export_my_personal_data()',...body(privacy,'public.export_my_personal_data'),definer:true}],'P55_ORIGINAL_EXPORT')}`
}
export function installedSql(source){
 const entries=[...routines,'public.export_my_personal_data()'].map(signature=>({signature,...body(source,signature.split('(')[0]),definer:true}))
 const grants=[...routines,'public.export_my_personal_data()'].map(signature=>`(${q(signature)},${q(signature.startsWith('public.')?'authenticated':workerRoutines.includes(signature.slice(8))?'push_delivery_backend':'postgres')})`).join(',')
 return `if (select count(*) from pg_class c where ${newTable} and c.relkind='r' and c.relowner='postgres'::regrole and c.relrowsecurity and not c.relforcerowsecurity)<>7
 or exists(select 1 from pg_class c cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a where ${newTable} and a.grantee<>c.relowner)
 or exists(select 1 from pg_policy p join pg_class c on c.oid=p.polrelid where ${newTable})
 or (select count(*) from pg_constraint k join pg_class c on c.oid=k.conrelid where ${newTable} and k.contype='f' and k.confdeltype='c' and k.convalidated)<>13
 then raise exception 'P55_TABLE_SECURITY';end if;
 if not exists(select 1 from pg_roles where rolname='push_delivery_backend' and not(rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolbypassrls or rolinherit or rolreplication) and rolconfig is null)
 or exists(select 1 from pg_auth_members where roleid='push_delivery_backend'::regrole and member<>'postgres'::regrole)
 or exists(select 1 from pg_auth_members where member='push_delivery_backend'::regrole)
 or exists(select 1 from (values ('anon'),('authenticated'),('service_role')) e(role) where pg_has_role(e.role,'push_delivery_backend','MEMBER'))
 or not pg_has_role('postgres','push_delivery_backend','SET') or not has_schema_privilege('push_delivery_backend','private','USAGE')
 then raise exception 'P55_WORKER_ROLE';end if;
 ${functionCheck(entries,'P55_INSTALLED_FUNCTION')}
 if exists(select 1 from (values ${grants}) e(sig,grantee) join pg_proc p on p.oid=to_regprocedure(e.sig)
 cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee<>p.proowner and (a.grantee<>e.grantee::regrole or a.privilege_type<>'EXECUTE' or a.is_grantable))
 or exists(select 1 from (values ${grants}) e(sig,grantee) where not has_function_privilege(e.grantee,e.sig,'EXECUTE'))
 then raise exception 'P55_FUNCTION_ACL';end if;
 if exists(select 1 from (values ('private.notification_config','push_config_guard',19,'private.push_config_guard()'),
 ('private.messages','push_message_event',5,'private.push_message_event()'),('private.matching_rounds','push_match_event',17,'private.push_match_event()'),('private.account_deletions','push_privacy',21,'private.push_privacy()')) e(rel,name,kind,func)
 left join pg_trigger t on t.tgrelid=e.rel::regclass and t.tgname=e.name where t.oid is null or t.tgfoid<>to_regprocedure(e.func) or t.tgtype<>e.kind or t.tgenabled<>'O' or t.tgisinternal or t.tgqual is not null or t.tgnargs<>0 or cardinality(t.tgattr::smallint[])<>0)
 then raise exception 'P55_TRIGGERS';end if;
 if (select count(*) from private.notification_config)<>1 or not exists(select 1 from private.notification_config where singleton and not enabled and public_key is null and application_origin='http://localhost:5173')
 or exists(select 1 from private.notification_preferences) or exists(select 1 from private.push_subscriptions)
 or exists(select 1 from private.notification_view_leases) or exists(select 1 from private.notification_events)
 or exists(select 1 from private.notification_message_windows) or exists(select 1 from private.notification_deliveries)
 then raise exception 'P55_DELIVERY_NOT_DISABLED_EMPTY';end if;`
}
const idleSql=`if exists(select 1 from pg_stat_activity where pid<>pg_backend_pid() and application_name in('beyuno_push55_install','beyuno_local_push_worker')) then raise exception 'P55_SESSION_PRESENT';end if;`
export function verifySql(source,privacy,realtime,migrations,{before=false,reconcile=false}={}){
 validateSources(source,privacy,realtime)
 const ledgers=approvedLedgers(migrations),common=dependencies(privacy,realtime,migrations)
 const check=before?beforeSql(privacy):installedSql(source)
 const result=reconcile?`if (${ledgerRowsSql})=${q(JSON.stringify(ledgers[3]))}::jsonb then ${beforeSql(privacy)}
 elsif (${ledgerRowsSql})=${q(JSON.stringify(ledgers[4]))}::jsonb then ${installedSql(source)}else raise exception 'P55_LEDGER';end if;`:
 `if (${ledgerRowsSql}) is distinct from ${q(JSON.stringify(ledgers[before?3:4]))}::jsonb then raise exception 'P55_LEDGER';end if;${check}`
 return `begin isolation level repeatable read read only;set local statement_timeout='20s';set local transaction_timeout='30s';
 ${op(reconcile?'RECONCILE':'VERIFY')}do $verify$ begin ${common}${idleSql}${result}end $verify$;
 ${reconcile?`select 'web_push_55_reconciled_'||count(*)::text from supabase_migrations.schema_migrations;rollback;`:`rollback;select '${readonlyMarker}';`}`
}
export function upgradeSql(source,privacy,realtime,migrations){
 validateSources(source,privacy,realtime)
 assert.equal(source.split('\nbegin;\n').length,2);assert.match(source,/\ncommit;\s*$/)
 const gate='select pg_advisory_xact_lock(2101,1);';assert.equal(source.split(gate).length,2)
 const ledgers=approvedLedgers(migrations)
 const pre=`${op('PRECONDITIONS')}do $pre$ begin ${dependencies(privacy,realtime,migrations)}${idleSql}
 if current_setting('transaction_isolation')<>'serializable' or (${ledgerRowsSql}) is distinct from ${q(JSON.stringify(ledgers[3]))}::jsonb then raise exception 'P55_START_LEDGER';end if;
 ${beforeSql(privacy)}end $pre$;
 create function pg_temp.p55_snapshot() returns jsonb language plpgsql set search_path='' as $snapshot$
 declare loop_record record;digest text;result jsonb:='{}';begin
 for loop_record in select n.nspname,c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in('auth','storage','public','private') and c.relkind in('r','p') and not(${newTable}) order by 1,2 loop
 execute format('select encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(row_value) order by to_jsonb(row_value)::text),''[]''::jsonb)::text,''UTF8'')),''hex'') from %I.%I row_value',loop_record.nspname,loop_record.relname) into digest;
 result:=result||jsonb_build_object(loop_record.nspname||'.'||loop_record.relname,digest);end loop;
 return result||jsonb_build_object(
 'routines',(select jsonb_agg(case when p.oid='public.export_my_personal_data()'::regprocedure then to_jsonb(p)-'prosrc' else to_jsonb(p) end order by p.oid) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in('auth','storage','public','private','realtime') and not(n.nspname in('private','public') and p.proname in(${names}))),
 'existing_policies',(select jsonb_agg(to_jsonb(p) order by p.oid) from pg_policy p),
 'existing_triggers',(select jsonb_agg(to_jsonb(trigger_row) order by trigger_row.oid) from pg_trigger trigger_row where trigger_row.tgname not in(${newTriggerNames}) and not exists(select 1 from pg_constraint k join pg_class c on c.oid=k.conrelid where k.oid=trigger_row.tgconstraint and ${newTable})),
 'table_security',(select jsonb_agg(jsonb_build_array(c.oid,c.relowner,c.relacl,c.relrowsecurity,c.relforcerowsecurity) order by c.oid) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in('auth','storage','public','private','realtime') and c.relkind in('r','p') and not(${newTable})),
 'existing_constraints',(select jsonb_agg(to_jsonb(k) order by k.oid) from pg_constraint k where not exists(select 1 from pg_class c where c.oid=k.conrelid and ${newTable})),
 'publications',(select jsonb_agg(to_jsonb(p) order by p.oid) from pg_publication p),
 'publication_tables',(select jsonb_agg(to_jsonb(p) order by p.oid) from pg_publication_rel p),
 'publication_schemas',(select jsonb_agg(to_jsonb(p) order by p.oid) from pg_publication_namespace p));
 exception when others then raise exception using errcode=sqlstate,message='P55_SNAPSHOT_FAILED';end $snapshot$;
 ${op('BEFORE_SNAPSHOT')}create temp table p55_before on commit drop as select pg_temp.p55_snapshot() evidence;
 ${op('CANDIDATE')}`
 const post=`${op('PRESERVATION')}do $post$ begin ${installedSql(source)}${seals}
 if pg_temp.p55_snapshot() is distinct from (select evidence from pg_temp.p55_before) then raise exception 'P55_PRESERVATION';end if;end $post$;
 ${op('LEDGER')}insert into supabase_migrations.schema_migrations(version,name,statements) values(${q(candidate.version)},${q(candidate.name)},array[${q(source)}]::text[]);
 do $ledger$ begin if (${ledgerRowsSql}) is distinct from ${q(JSON.stringify(ledgers[4]))}::jsonb then raise exception 'P55_END_LEDGER';end if;end $ledger$;
 ${op('COMMIT')}commit;select '${marker}';\n`
 return source.replace('\nbegin;\n',"\nbegin isolation level serializable;\nset local transaction_timeout='60s';\n").replace(gate,()=>gate+'\n'+pre).replace(/\ncommit;\s*$/,()=> '\n'+post)
}
