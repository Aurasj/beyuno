// Read-only, Auth-only ownership proof. Never adopts an email namespace as ownership.
import assert from 'node:assert/strict'
import {hash,freeze,manifestDigest} from './manifest.mjs'
import {catalogSql} from './auth-observer.mjs'
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
export function enrollmentScope(record){
 const run=record?.current
 assert.equal(run?.group,'auth','AUTH_ONLY_SCOPE_REQUIRED');assert.equal(run.manifestDigest,manifestDigest,'MANIFEST_CHANGED')
 assert.ok(run.events.some(e=>e.kind==='baseline'),'ZERO_BASELINE_PROOF_REQUIRED')
 const accounts=[],sessions=[]
 for(const event of run.events.filter(e=>e.kind==='enrollment-ack')){
  const ack=event.data,intent=run.events.find(e=>e.kind==='intent'&&e.data.requestId===ack.requestId)?.data
  assert.ok(intent?.action==='signup'&&Number.isInteger(intent.target.slot),'ENROLLMENT_INTENT_REQUIRED')
  const plan=run.plan[intent.target.slot]
  assert.equal(ack.email,plan?.email,'EMAIL_PROVENANCE_REJECTED');assert.equal(intent.target.email,plan.email,'EMAIL_PROVENANCE_REJECTED');assert.match(ack.userId,uuid)
  const request=run.events.find(e=>e.kind==='request-intent'&&e.data.operation===ack.requestId&&e.data.target.kind==='signup')
  assert.ok(request&&run.events.some(e=>e.kind==='request-acknowledged'&&e.data.id===request.data.id&&e.data.status===200&&e.data.userId===ack.userId),'SIGNUP_REQUEST_PROOF_REQUIRED')
  assert.ok(!accounts.some(a=>a.id===ack.userId||a.slot===plan.slot),'REUSED_IDENTITY_REJECTED')
  const prior=run.events.filter(e=>e.kind==='observed').flatMap(e=>e.data.certificate.accounts).find(a=>a.id===ack.userId)
  accounts.push({id:ack.userId,email:ack.email,slot:plan.slot,...(prior?{createdAt:prior.createdAt,originRecordedAt:prior.originRecordedAt}:{})})
 }
 for(const e of run.events.filter(e=>e.kind==='request-acknowledged'&&e.data.sessionId)){
  const request=run.events.find(r=>r.kind==='request-intent'&&r.data.id===e.data.id)?.data
  assert.ok(request&&['password','verify','refresh'].includes(request.target.kind)&&e.data.status>=200&&e.data.status<400&&accounts.some(a=>a.id===e.data.userId&&a.email===request.subject.email),'SESSION_PROVENANCE_REJECTED');assert.match(e.data.sessionId,uuid)
  if(!sessions.some(s=>s.id===e.data.sessionId))sessions.push({id:e.data.sessionId,userId:e.data.userId})
 }
 const cleanupAccountIds=run.events.filter(e=>e.kind==='cleanup-intent'&&e.data.target.kind==='account').map(e=>e.data.target.id)
 assert.ok(cleanupAccountIds.every(id=>accounts.some(a=>a.id===id)),'CLEANUP_PROVENANCE_REJECTED')
 return freeze({runId:run.runId,startedAt:run.startedAt,accounts,sessions,cleanupAccountIds})
}
export function postEnrollmentSql(scope,nonce){
 assert.match(scope.runId,uuid);assert.match(nonce,uuid);assert.ok(scope.accounts.length<=2)
 const encoded=Buffer.from(JSON.stringify(scope)).toString('base64')
 const payload=`convert_from(decode('${encoded}','base64'),'UTF8')::jsonb`
 const users=`coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'email',a.email,'createdAt',a.created_at,'originUserId',o.user_id,'originRecordedAt',o.recorded_at) order by a.id) from auth.users a join private.beta_account_origins o on o.user_id=a.id),'[]'::jsonb)`
 const audit=`coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'actorId',a.payload->>'actor_id','createdAt',a.created_at,'digest',encode(sha256(convert_to(to_jsonb(a)::text,'UTF8')),'hex')) order by a.id) from auth.audit_log_entries a),'[]'::jsonb)`
 const extra=`jsonb_build_object('zeroBaseline',false,'observedAt',clock_timestamp(),'users',${users},'auditEvidence',${audit},
 'databaseCounts',jsonb_build_object('authUsers',(select count(*) from auth.users),'authIdentities',(select count(*) from auth.identities),
 'authSessions',(select count(*) from auth.sessions),'authRefreshTokens',(select count(*) from auth.refresh_tokens),'authMfaFactors',(select count(*) from auth.mfa_factors),
 'authAuditEntries',(select count(*) from auth.audit_log_entries),'authResiduals',(select count(*) from auth.one_time_tokens),
 'applicationRows',(select count(*) from public.profiles)+(select count(*) from public.legal_acceptances)+(select count(*) from private.matching_account_state)+(select count(*) from private.matching_input_heads)+(select count(*) from private.matching_input_versions)+(select count(*) from private.beta_account_origins)),
 'activeBackendSessions',(select count(*) from pg_stat_activity where pid<>pg_backend_pid() and backend_type='client backend' and (state is distinct from 'idle' or xact_start is not null or usename='postgres')),
 'dataDigest',encode(sha256(convert_to(jsonb_build_array(${users},${audit},(select jsonb_agg(to_jsonb(s) order by id) from auth.sessions s),
 (select jsonb_agg(jsonb_build_array(id,user_id,session_id,revoked) order by id) from auth.refresh_tokens),
 (select jsonb_agg(to_jsonb(t) order by id) from public.profiles t),(select jsonb_agg(to_jsonb(t) order by id) from public.legal_acceptances t),
 (select jsonb_agg(to_jsonb(t) order by user_id) from private.matching_account_state t),(select jsonb_agg(to_jsonb(t) order by user_id) from private.matching_input_heads t),
 (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from private.matching_input_versions t),(select jsonb_agg(to_jsonb(t) order by user_id) from private.beta_account_origins t),
 (select jsonb_agg(jsonb_build_array(id,user_id,token_type,created_at,updated_at) order by id) from auth.one_time_tokens))::text,'UTF8')),'hex'))`
 return `begin isolation level serializable read only;set local search_path=pg_catalog;set local statement_timeout='15s';set local lock_timeout='5s';
 do $ownership$ declare p jsonb:=${payload};t record;n bigint;expected bigint;col text;begin
 if session_user<>'postgres' or current_database()<>'postgres' or current_setting('transaction_read_only')<>'on' then raise exception 'observer_identity_rejected';end if;
 if exists(select 1 from auth.users a where not exists(select 1 from jsonb_array_elements(p->'accounts') c where a.id=(c->>'id')::uuid and a.email=c->>'email'
 and a.created_at>=(p->>'startedAt')::timestamptz and a.created_at<=clock_timestamp() and not a.is_anonymous and a.deleted_at is null
 and (not(c?'createdAt') or a.created_at=(c->>'createdAt')::timestamptz)
 and exists(select 1 from private.beta_account_origins o where o.user_id=a.id and o.recorded_at>=a.created_at and o.recorded_at<=clock_timestamp()
 and (not(c?'originRecordedAt') or o.recorded_at=(c->>'originRecordedAt')::timestamptz)))) then raise exception 'foreign_or_stale_auth_identity';end if;
 if exists(select 1 from auth.identities i join auth.users a on a.id=i.user_id where i.provider<>'email' or i.identity_data->>'email' is distinct from a.email or i.created_at<(p->>'startedAt')::timestamptz)
 or exists(select 1 from auth.identities i where not exists(select 1 from auth.users a where a.id=i.user_id)) then raise exception 'foreign_auth_identity';end if;
 if exists(select 1 from auth.sessions s where not exists(select 1 from jsonb_array_elements(p->'sessions') x where s.id=(x->>'id')::uuid and s.user_id=(x->>'userId')::uuid)
 or s.created_at<(p->>'startedAt')::timestamptz) then raise exception 'unregistered_auth_session';end if;
 if exists(select 1 from auth.refresh_tokens r where not exists(select 1 from auth.sessions s where s.id=r.session_id and s.user_id::text=r.user_id::text)) then raise exception 'orphan_refresh_identity';end if;
 if exists(select 1 from auth.audit_log_entries a where not exists(select 1 from jsonb_array_elements(p->'accounts') c where a.payload->>'actor_id'=c->>'id') or a.created_at<(p->>'startedAt')::timestamptz) then raise exception 'foreign_auth_audit';end if;
 if exists(select 1 from auth.one_time_tokens o where not exists(select 1 from auth.users a where a.id=o.user_id)) then raise exception 'orphan_one_time_identity';end if;
 if exists(select 1 from auth.users a where not exists(select 1 from public.profiles p where p.id=a.id)
 or not exists(select 1 from public.legal_acceptances l join public.legal_documents d on d.id=l.document_id where l.user_id=a.id and l.document_type='terms' and d.version='dev-0.1')
 or not exists(select 1 from private.matching_account_state s where s.user_id=a.id)
 or not exists(select 1 from private.matching_input_heads h where h.user_id=a.id)
 or not exists(select 1 from private.matching_input_versions v where v.user_id=a.id)) then raise exception 'incomplete_account_provisioning';end if;
 for t in select ns.nspname,c.relname from pg_class c join pg_namespace ns on ns.oid=c.relnamespace where ns.nspname in('public','private','auth','storage') and c.relkind in('r','p') order by 1,2 loop
 col:=case when t.nspname='public' and t.relname='profiles' then 'id' when t.nspname='public' and t.relname='legal_acceptances' then 'user_id'
 when t.nspname='private' and t.relname in('matching_account_state','matching_input_heads','matching_input_versions','beta_account_origins') then 'user_id' else null end;
 if col is not null then
 execute format('select count(*) from %I.%I where %I is null or %I::text not in(select value->>''id'' from jsonb_array_elements($1))',t.nspname,t.relname,col,col) into n using p->'accounts';
 if n<>0 then raise exception 'foreign_application_row';end if;
 elsif t.nspname='auth' and t.relname in('users','identities','sessions','refresh_tokens','audit_log_entries','one_time_tokens','schema_migrations') then continue;
 elsif t.nspname='storage' and t.relname in('migrations','buckets') then continue;
 else
 expected:=case when t.nspname='public' and t.relname='legal_documents' then 2 when t.nspname='private' and t.relname in('matching_history_epoch','synthetic_publication_boundary','operational_boundary','beta_environment') then 1 else 0 end;
 execute format('select count(*) from %I.%I',t.nspname,t.relname) into n;if n<>expected then raise exception 'unexpected_or_out_of_scope_artifact';end if;
 end if;end loop;
 if exists(select 1 from public.profiles where onboarding_completed_at is not null or first_name is not null or gender is not null or city is not null or bio is not null)
 or exists(select 1 from private.matching_account_state where suspended_at is not null or deleting_at is not null or safety_excluded)
 or not exists(select 1 from private.beta_environment where singleton and not clean_initialized and initialized_at is null)
 or not exists(select 1 from private.operational_boundary where singleton and not production_enabled)
 or exists(select 1 from pg_prepared_xacts) then raise exception 'auth_scope_or_publication_rejected';end if;
 end $ownership$;
 ${catalogSql(nonce,extra)}commit;`
}
export function verifyPostEnrollment(proof,scope,baseline){
 assert.equal(proof.readOnly,true,'READ_ONLY_EVIDENCE_REQUIRED');assert.equal(proof.database,'postgres','DATABASE_IDENTITY_REJECTED')
 for(const field of ['schemaDigest','controlsDigest','seedDigest','migrationsDigest'])assert.equal(proof[field],baseline[field],'CATALOG_OR_SEAL_CHANGED')
 assert.ok(Array.isArray(proof.users)&&Array.isArray(proof.auditEvidence),'POST_INVENTORY_REQUIRED')
 assert.deepEqual(Object.keys(proof.databaseCounts??{}).sort(),['authUsers','authIdentities','authSessions','authRefreshTokens','authMfaFactors','authAuditEntries','authResiduals','applicationRows'].sort(),'COMPLETE_DATABASE_COUNTS_REQUIRED')
 for(const value of Object.values(proof.databaseCounts))assert.ok(Number.isSafeInteger(value)&&value>=0,'DATABASE_COUNT_REJECTED')
 for(const user of proof.users){
  const owned=scope.accounts.find(a=>a.id===user.id);assert.ok(owned,'UNOWNED_IDENTITY_REJECTED');assert.equal(user.email,owned.email,'EMAIL_PROVENANCE_REJECTED')
  assert.equal(user.originUserId,owned.id,'SERVER_ORIGIN_REQUIRED');assert.ok(Date.parse(user.createdAt)>=Date.parse(scope.startedAt)&&Date.parse(user.originRecordedAt)>=Date.parse(user.createdAt),'STALE_IDENTITY_REJECTED')
  for(const key of ['createdAt','originRecordedAt'])if(owned[key])assert.equal(user[key],owned[key],'PROVENANCE_CHANGED')
 }
 assert.equal(new Set(proof.users.map(u=>u.id)).size,proof.users.length,'DUPLICATE_IDENTITY');assert.equal(proof.databaseCounts.authUsers,proof.users.length,'AUTH_INVENTORY_INCOMPLETE')
 for(const account of scope.accounts)assert.ok(proof.users.some(u=>u.id===account.id)||scope.cleanupAccountIds.includes(account.id),'ACCOUNT_DISAPPEARED_WITHOUT_CLEANUP_INTENT')
 assert.match(proof.dataDigest,/^[a-f0-9]{64}$/);assert.equal(proof.databaseCounts.authMfaFactors,0,'AUTH_ONLY_SCOPE_REQUIRED')
 return freeze({...proof,scopeDigest:hash(scope)})
}
