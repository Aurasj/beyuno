// Independent first-enrollment observer. No browser-supplied cleanliness evidence.
// The concrete transport is enrolled behind separate read-only owner authorization.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {cleanSql} from '../linux-fresh/checks.mjs'
import {validateRuntime} from './runner.mjs'
import {counts,assertClean} from './observation.mjs'
import {PROJECT,API,hash,freeze} from './manifest.mjs'
export function baselineSql(migrations,nonce){
 assert.equal(migrations.length,51,'MIGRATION_INVENTORY_REQUIRED');assert.match(nonce,/^[a-f0-9-]{36}$/)
 for(const m of migrations)assert.match(m.name,/^\d{14}_[a-z0-9_]+\.sql$/)
 return `begin isolation level serializable read only;set local search_path=pg_catalog;
 set local lock_timeout='5s';set local statement_timeout='15s';
 ${cleanSql(migrations)}
 do $security$ declare t record;n bigint;begin
 if current_database()<>'postgres' or session_user<>'postgres' or current_setting('transaction_read_only')<>'on'
 or exists(select 1 from pg_prepared_xacts)
 or has_table_privilege('anon','auth.users','select')
 or has_table_privilege('authenticated','private.messages','select')
 or has_function_privilege('authenticated','private.beta_initialize_clean()','execute')
 or has_function_privilege('anon','private.beta_initialize_clean()','execute')
 or not (select relrowsecurity from pg_class where oid='public.profiles'::regclass)
 then raise exception 'observer_security_boundary_rejected';end if;
 if not exists(select 1 from pg_constraint where conrelid='private.operational_boundary'::regclass and contype='c' and convalidated
 and pg_get_expr(conbin,conrelid)='(NOT production_enabled)') then raise exception 'publication_seal_not_proven';end if;
 for t in select ns.nspname,c.relname from pg_class c join pg_namespace ns on ns.oid=c.relnamespace
 where ns.nspname in('auth','storage') and c.relkind in('r','p')
 and not (ns.nspname='auth' and c.relname='schema_migrations')
 and not (ns.nspname='storage' and c.relname in('migrations','buckets')) loop
 execute format('select count(*) from %I.%I',t.nspname,t.relname) into n;
 if n<>0 then raise exception 'auth_or_storage_residual_baseline';end if;
 end loop;
 for t in select * from (values ('auth.identities','user_id','auth.users'),('auth.sessions','user_id','auth.users'),('auth.mfa_factors','user_id','auth.users'),
 ('auth.one_time_tokens','user_id','auth.users'),('auth.refresh_tokens','session_id','auth.sessions')) f(child,col,parent) loop
 if not exists(select 1 from pg_constraint c join pg_attribute a on a.attrelid=c.conrelid and a.attnum=c.conkey[1]
 where c.contype='f' and c.conrelid=t.child::regclass and c.confrelid=t.parent::regclass and c.confdeltype='c' and a.attname=t.col and cardinality(c.conkey)=1)
 then raise exception 'auth_cleanup_cascade_not_proven';end if;
 end loop;
 end $security$;
 ${catalogSql(nonce)}
 commit;`
}
export function catalogSql(nonce,extra="'{}'::jsonb"){
 assert.match(nonce,/^[a-f0-9-]{36}$/)
 return ` with catalog as (
 select 'relation:'||n.nspname||'.'||c.relname as object,
 jsonb_build_array(c.relkind,c.relrowsecurity,c.relforcerowsecurity,c.relowner,c.relacl) as definition
 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in('auth','storage','public','private')
 union all select 'routine:'||p.oid::regprocedure::text,to_jsonb(pg_get_functiondef(p.oid))
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in('auth','storage','public','private') and p.prokind in('f','p')
 union all select 'routine-acl:'||p.oid::regprocedure::text,jsonb_build_array(p.proowner,p.proacl,p.prosecdef,p.proconfig)
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in('auth','storage','public','private')
 union all select 'constraint:'||conrelid::regclass::text||':'||conname,to_jsonb(pg_get_constraintdef(oid,true)) from pg_constraint
 where connamespace in(select oid from pg_namespace where nspname in('auth','storage','public','private'))
 union all select 'trigger:'||tgrelid::regclass::text||':'||tgname,jsonb_build_array(pg_get_triggerdef(oid,true),tgenabled) from pg_trigger
 where tgrelid in(select oid from pg_class where relnamespace in(select oid from pg_namespace where nspname in('auth','storage','public','private')))
 union all select 'policy:'||polrelid::regclass::text||':'||polname,to_jsonb(p) from pg_policy p
 where polrelid in(select oid from pg_class where relnamespace in(select oid from pg_namespace where nspname in('auth','storage','public','private')))
 union all select 'column:'||a.attrelid::regclass::text||':'||a.attnum,jsonb_build_array(a.attname,a.atttypid,a.atttypmod,a.attnotnull,a.attacl,pg_get_expr(d.adbin,d.adrelid))
 from pg_attribute a left join pg_attrdef d on a.attrelid=d.adrelid and a.attnum=d.adnum
 where a.attnum>0 and a.attrelid in(select oid from pg_class where relnamespace in(select oid from pg_namespace where nspname in('auth','storage','public','private')))
 union all select 'namespace:'||nspname,jsonb_build_array(nspowner,nspacl) from pg_namespace where nspname in('auth','storage','public','private')
 union all select 'index:'||indexrelid::regclass::text,to_jsonb(pg_get_indexdef(indexrelid)) from pg_index
 where indrelid in(select oid from pg_class where relnamespace in(select oid from pg_namespace where nspname in('auth','storage','public','private')))
 union all select 'view:'||c.oid::regclass::text,to_jsonb(pg_get_viewdef(c.oid,true)) from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname in('auth','storage','public','private') and c.relkind in('v','m')
 union all select 'default-acl:'||oid::text,to_jsonb(d) from pg_default_acl d
 union all select 'enum:'||enumtypid::regtype::text||':'||enumsortorder::text,to_jsonb(enumlabel) from pg_enum
 union all select 'role:'||rolname,jsonb_build_array(rolsuper,rolinherit,rolcreaterole,rolcreatedb,rolcanlogin,rolreplication,rolbypassrls,rolconfig) from pg_roles
 union all select 'membership:'||roleid||':'||member,to_jsonb(m) from pg_auth_members m
 ) select jsonb_build_object('nonce','${nonce}','readOnly',true,'database','postgres','zeroBaseline',true,
 'activeBackendSessions',(select count(*) from pg_stat_activity where pid<>pg_backend_pid() and backend_type='client backend' and (state is distinct from 'idle' or xact_start is not null or usename='postgres')),
 'schemaDigest',encode(sha256(convert_to((select jsonb_agg(jsonb_build_array(object,definition) order by object)::text from catalog),'UTF8')),'hex'),
 'controlsDigest',encode(sha256(convert_to(jsonb_build_array((select to_jsonb(b) from private.beta_environment b),(select to_jsonb(b) from private.operational_boundary b),
 (select to_jsonb(b) from private.matching_history_epoch b),(select to_jsonb(b) from private.synthetic_publication_boundary b))::text,'UTF8')),'hex'),
 'seedDigest',encode(sha256(convert_to(jsonb_build_array((select jsonb_agg(to_jsonb(d) order by document_type,version) from public.legal_documents d),
 (select jsonb_agg(to_jsonb(d) order by to_jsonb(d)::text) from auth.schema_migrations d),(select jsonb_agg(to_jsonb(d) order by to_jsonb(d)::text) from storage.migrations d),
 (select jsonb_agg(to_jsonb(d) order by id) from storage.buckets d))::text,'UTF8')),'hex'),
 'migrationsDigest',encode(sha256(convert_to((select jsonb_agg(jsonb_build_array(version,name) order by version)::text from supabase_migrations.schema_migrations),'UTF8')),'hex')) || ${extra};`
}
export function createBaselineObserver({inspectRuntime,verifiedMigrations,readDatabase,storageInventory,mailInventory,quiescence,expectedCatalog}){
 return async function observe({nonce=randomUUID(),signal}={}){
  const runtime=validateRuntime(await inspectRuntime()),migrations=await verifiedMigrations()
  // An owner-reviewed catalog anchor must come from a separate read-only review.
  assert.match(expectedCatalog??'',/^[a-f0-9]{64}$/,'REVIEWED_CATALOG_ANCHOR_REQUIRED')
  const proof=await readDatabase({runtime,nonce,sql:baselineSql(migrations,nonce),signal})
  assert.deepEqual(Object.keys(proof).sort(),['nonce','readOnly','database','zeroBaseline','schemaDigest','controlsDigest','seedDigest','migrationsDigest','activeBackendSessions'].sort(),'OBSERVER_RESPONSE_REJECTED')
  assert.equal(proof.nonce,nonce,'FRESH_OBSERVATION_REQUIRED');assert.equal(proof.readOnly,true,'READ_ONLY_EVIDENCE_REQUIRED')
  assert.equal(proof.database,'postgres','DATABASE_IDENTITY_REJECTED');assert.equal(proof.zeroBaseline,true,'ZERO_BASELINE_REQUIRED')
  assert.equal(proof.activeBackendSessions,0,'ACTIVE_BACKEND_SESSION')
  assert.equal(proof.schemaDigest,expectedCatalog,'CATALOG_ANCHOR_CHANGED')
  const physical=await storageInventory({runtime,signal,nonce}),mail=await mailInventory({runtime,signal,nonce}),quiet=await quiescence({runtime,signal,nonce})
  for(const evidence of [physical,mail,quiet]){
   assert.deepEqual(evidence.identity,runtime.identity,'OBSERVER_RUNTIME_CHANGED');assert.equal(evidence.nonce,nonce,'FRESH_OBSERVATION_REQUIRED');assert.equal(evidence.readOnly,true,'READ_ONLY_EVIDENCE_REQUIRED')
  }
  assert.deepEqual(physical.keys,[],'PHYSICAL_FIXTURES_PRESENT');assert.deepEqual(mail.messages,[],'MAIL_FIXTURES_PRESENT')
  assert.equal(quiet.producersIdle,true,'BACKGROUND_WORK_UNCONFIRMED');assert.equal(quiet.activeBackendSessions,0,'ACTIVE_BACKEND_SESSION')
  // Revalidate the daemon/container/receipt/approval after every independent source.
  assert.deepEqual(validateRuntime(await inspectRuntime()),runtime,'OBSERVER_RUNTIME_CHANGED')
  const value={...proof,project:PROJECT,endpoint:API,identity:runtime.identity,observedAt:new Date().toISOString(),migrationCount:51,
   betaInitialized:false,productionEnabled:false,unownedRows:0,counts:Object.fromEntries(counts.map(k=>[k,0])),users:[],objects:[],resources:[],physicalKeys:[],dispatchQuiescent:true}
  assertClean(value,runtime.identity)
  return freeze({...value,baselineProofDigest:hash({proof,physical,mail,quiet})})
 }
}
