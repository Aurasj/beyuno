// Exact Auth-only cleanup capability, enrolled behind separate owner authorization.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {reconcilePending} from './recovery.mjs'
import {validateRuntime} from './runner.mjs'
import {auditCertificate,assertAuthAbsence} from './auth-evidence.mjs'
export {auditCertificate,assertAuthAbsence} from './auth-evidence.mjs'
import {hash} from './manifest.mjs'
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
export function ownedAccountSql(account,accounts){
 for(const a of accounts){
  assert.match(a.id,uuid);assert.match(a.email,/^lxe2e\.[a-f0-9-]{36}\.[01]@linux-fresh\.invalid$/)
  assert.ok(Number.isFinite(Date.parse(a.createdAt))&&Number.isFinite(Date.parse(a.originRecordedAt)))
 }
 assert.ok(accounts.length>0&&accounts.length<=2&&accounts.some(a=>hash(a)===hash(account)),'OWNERSHIP_CERTIFICATE_REQUIRED')
 // Base64 encodes data, never executable SQL/identifiers. No caller-supplied SQL.
 const encoded=Buffer.from(JSON.stringify({target:account,accounts})).toString('base64')
 return `begin;set local search_path=pg_catalog;set local lock_timeout='5s';set local statement_timeout='15s';
 select pg_advisory_xact_lock(2101,1);
 lock table auth.users,auth.identities,auth.sessions,auth.refresh_tokens,auth.mfa_factors,auth.audit_log_entries,storage.objects,storage.buckets in share row exclusive mode;
 do $owned$ declare payload jsonb:=convert_from(decode('${encoded}','base64'),'UTF8')::jsonb;
 target jsonb:=payload->'target';u uuid:=(target->>'id')::uuid;t record;n bigint;expected bigint;owner_column text;audit_before text;begin
 if session_user<>'postgres' or current_database()<>'postgres' or current_setting('role')<>'none' then raise exception 'cleanup_identity_rejected';end if;
 if not exists(select 1 from private.operational_boundary where singleton and not production_enabled)
 or not exists(select 1 from private.beta_environment where singleton and not clean_initialized and initialized_at is null)
 or exists(select 1 from storage.objects) then raise exception 'cleanup_environment_rejected';end if;
 select encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(a) order by a.id),'[]'::jsonb)::text,'UTF8')),'hex') into audit_before from auth.audit_log_entries a;
 if exists(select 1 from auth.users a where not exists(select 1 from jsonb_array_elements(payload->'accounts') c
 where a.id=(c->>'id')::uuid and a.email=c->>'email' and a.created_at=(c->>'createdAt')::timestamptz
 and exists(select 1 from private.beta_account_origins o where o.user_id=a.id and o.recorded_at=(c->>'originRecordedAt')::timestamptz)))
 then raise exception 'cleanup_foreign_identity_rejected';end if;
 if not exists(select 1 from auth.users a join private.beta_account_origins o on o.user_id=a.id
 where a.id=u and a.email=target->>'email' and a.created_at=(target->>'createdAt')::timestamptz
 and o.recorded_at=(target->>'originRecordedAt')::timestamptz)
 then raise exception 'cleanup_exact_identity_required';end if;
 -- All other application tables must retain the pristine seed/control baseline.
 -- Auth-only cascades may affect these six automatic per-account tables only.
 for t in select ns.nspname,c.relname from pg_class c join pg_namespace ns on ns.oid=c.relnamespace
 where ns.nspname in('public','private') and c.relkind in('r','p') order by 1,2 loop
 execute format('lock table %I.%I in share row exclusive mode',t.nspname,t.relname);
 owner_column:=case when t.nspname='public' and t.relname='profiles' then 'id'
 when t.nspname='public' and t.relname='legal_acceptances' then 'user_id'
 when t.nspname='private' and t.relname in('matching_account_state','matching_input_heads','matching_input_versions','beta_account_origins') then 'user_id' else null end;
 if owner_column is not null then
 execute format('select count(*) from %I.%I where %I not in(select (value->>''id'')::uuid from jsonb_array_elements($1))',t.nspname,t.relname,owner_column) into n using payload->'accounts';
 if n<>0 then raise exception 'cleanup_foreign_application_row';end if;
 else
 expected:=case when t.nspname='public' and t.relname='legal_documents' then 2 when t.nspname='private' and t.relname in('matching_history_epoch','synthetic_publication_boundary','operational_boundary','beta_environment') then 1 else 0 end;
 execute format('select count(*) from %I.%I',t.nspname,t.relname) into n;
 if n<>expected then raise exception 'cleanup_unreviewed_application_artifact';end if;
 end if;end loop;
 if exists(select 1 from public.profiles where id=u and onboarding_completed_at is not null) then raise exception 'auth_only_cleanup_required';end if;
 delete from auth.users where id=u and email=target->>'email' and created_at=(target->>'createdAt')::timestamptz;
 get diagnostics n=row_count;if n<>1 then raise exception 'cleanup_exact_delete_required';end if;
 -- A missing cascade rolls back the transaction. Never repair it with broad deletion.
 if exists(select 1 from auth.identities where user_id=u) or exists(select 1 from auth.sessions where user_id=u)
 or exists(select 1 from auth.refresh_tokens where user_id::text=u::text) or exists(select 1 from auth.mfa_factors where user_id=u)
 or exists(select 1 from auth.one_time_tokens where user_id=u)
 then raise exception 'cleanup_cascade_incomplete';end if;
 for t in select * from (values ('public','profiles','id'),('public','legal_acceptances','user_id'),('private','matching_account_state','user_id'),
 ('private','matching_input_heads','user_id'),('private','matching_input_versions','user_id'),('private','beta_account_origins','user_id')) a(ns,tab,col) loop
 execute format('select count(*) from %I.%I where %I=$1',t.ns,t.tab,t.col) into n using u;
 if n<>0 then raise exception 'cleanup_application_cascade_incomplete';end if;
 end loop;
 if audit_before is distinct from (select encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(a) order by a.id),'[]'::jsonb)::text,'UTF8')),'hex') from auth.audit_log_entries a)
 then raise exception 'cleanup_audit_changed';end if;
 end $owned$;
 commit;select 'exact_auth_cleanup_committed';`
}
export function createAuthCleanup({journal,inspectRuntime,observe,executeAccountDeletion,deleteMessage,assertCleanupLock,reviewed,ownerAuthorized}){
 let retained
 return Object.freeze({
  async cleanup({runId,target},signal){
   assert.equal(ownerAuthorized,'cleanup:auth','OWNER_CLEANUP_APPROVAL_REQUIRED');assertCleanupLock()
   const record=journal.read(),run=record?.current
   assert.equal(run?.group,'auth','AUTH_ONLY_CLEANUP_REQUIRED');assert.equal(run.runId,runId,'CLEANUP_RUN_REJECTED');assert.equal(run.reviewed,reviewed,'REVIEW_CHANGED')
   const runtime=validateRuntime(await inspectRuntime({recovery:true}))
   const nonce=randomUUID(),evidence=await observe({runId,nonce,signal,recovery:true});assert.equal(evidence.nonce,nonce,'FRESH_OBSERVATION_REQUIRED')
   const plan=reconcilePending(record,evidence,runtime)
   assert.ok(plan.targets.some(t=>hash(t)===hash(target)),'OWNED_TARGET_REQUIRED')
   const certificate=run.events.filter(e=>e.kind==='observed').at(-1).data.certificate
   retained??=run.events.find(e=>e.kind==='audit-preserved')?.data
   const audit=auditCertificate(evidence,certificate)
   if(retained)assert.equal(audit.digest,retained.digest,'AUDIT_EVIDENCE_CHANGED')
   else{retained=audit;journal.append('cleaning','audit-preserved',{records:audit.records,digest:audit.digest})}
   assertCleanupLock();assert.deepEqual(validateRuntime(await inspectRuntime({recovery:true})),runtime,'CLEANUP_RUNTIME_CHANGED')
   // Dispatch uncertainty is handled by the outer persistent recovery lifecycle.
   if(target.kind==='account')return executeAccountDeletion({runtime,sql:ownedAccountSql(target,certificate.accounts),signal})
   assert.equal(target.kind,'mail-message','AUTH_CLEANUP_KIND_REJECTED')
   return deleteMessage({runtime,target,signal})
  },
  verify(observation,identity,baseline){assert.ok(retained,'AUDIT_CERTIFICATE_REQUIRED');return assertAuthAbsence(observation,identity,baseline,retained)},
 })
}
