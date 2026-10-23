-- Executed ONLY inside validate-privacy-disposable.mjs's verified fresh container.
-- SQL boundary tests: JWT GUCs and Auth/Storage responses are simulated below.
-- This is not a browser, Auth-server deletion or physical-file deletion test.
select 'P52_STEP_SETUP';
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
create function pg_temp.p52_ok(label text, value boolean) returns void language plpgsql as $$begin
 if value is distinct from true then raise exception 'P52_ASSERT_%',label;end if;
end$$;
create function pg_temp.p52_jwt(actor uuid,sid uuid,method text default 'password',seconds_old integer default 0) returns void language plpgsql as $$begin
 perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','session_id',sid,
 'amr',jsonb_build_array(jsonb_build_object('method',method,'timestamp',extract(epoch from clock_timestamp())::bigint-seconds_old)))::text,true);
end$$;
create function pg_temp.p52_denied(label text,who text,statement text,expected text default '42501') returns void language plpgsql as $$
declare code text;begin
 execute format('set local role %I',who);
 begin execute statement;exception when others then get stacked diagnostics code=returned_sqlstate;end;
 execute 'reset role';
 if code is distinct from expected then raise exception 'P52_DENIAL_%',label
 using detail=format('P52_EXPECTED=%s P52_OBSERVED=%s',expected,coalesce(code,'NO_ERROR'));end if;
end$$;
do $$declare ns text;begin
 select nspname into ns from pg_namespace where oid=pg_my_temp_schema();
 execute format('grant usage on schema %I to anon,authenticated,service_role,account_privacy_backend',ns);
end$$;

select 'P52_STEP_SCHEMA_AND_GRANTS';
select pg_temp.p52_ok('NON_SUPERUSER_OWNER',current_user='postgres' and not(select rolsuper from pg_roles where rolname='postgres'));
select pg_temp.p52_ok('LEDGER', (select count(*) from supabase_migrations.schema_migrations)=52);
select pg_temp.p52_ok('PRIVATE_TABLES_RLS',(select bool_and(relrowsecurity) from pg_class where oid in('private.account_deletions'::regclass,'private.account_deletion_objects'::regclass)));
select pg_temp.p52_ok('RESTRICTIVE_POLICIES',(select count(*) from pg_policy where not polpermissive and polname in('privacy_profile_access','privacy_preferences_access','privacy_legal_access'))=3);
select pg_temp.p52_ok('TRIGGERS',(select count(*) from pg_trigger where not tgisinternal and tgenabled='O' and tgname in('privacy_write_fence','account_privacy_storage_fence','account_privacy_state_fence'))=6);
select pg_temp.p52_ok('DEFINER_PATHS',(select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where
 ((n.nspname='private' and p.proname in('privacy_available','privacy_write_fence','privacy_storage_fence','privacy_state_fence','privacy_job','privacy_object_verified','privacy_finish_operational','matching_verified_user'))
 or(n.nspname='public' and p.proname in('request_my_account_deletion','get_account_deletion_status','export_my_personal_data')))
 and p.proowner='postgres'::regrole and p.prosecdef and exists(select 1 from unnest(p.proconfig) v where v in('search_path=','search_path=""')))=11);
select pg_temp.p52_ok('BACKEND_ROLE',(select not(rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolbypassrls or rolinherit) from pg_roles where rolname='account_privacy_backend'));
select pg_temp.p52_ok('ROLE_MEMBERSHIP',not pg_has_role('authenticated','account_privacy_backend','MEMBER') and not pg_has_role('service_role','account_privacy_backend','MEMBER'));
select pg_temp.p52_ok('RPC_GRANTS',has_function_privilege('authenticated','public.export_my_personal_data()','execute') and not has_function_privilege('anon','public.export_my_personal_data()','execute') and has_function_privilege('anon','public.get_account_deletion_status(text)','execute'));
select pg_temp.p52_ok('WORKER_GRANTS',has_function_privilege('account_privacy_backend','private.privacy_job(uuid)','execute') and not has_function_privilege('authenticated','private.privacy_job(uuid)','execute') and not has_function_privilege('service_role','private.privacy_finish_operational(uuid)','execute'));
select pg_temp.p52_ok('NO_DIRECT_LEDGER_ACCESS',not has_table_privilege('authenticated','private.account_deletions','select,insert,update,delete') and not has_table_privilege('anon','private.account_deletion_objects','select,insert,update,delete'));
select 'P52_PASS_SCHEMA_AND_GRANTS';

-- All identities already exist in this *new disposable database*. Create only
-- disposable sessions, never a bearer token or connection to a live Auth service.
select 'P52_STEP_AUTHORIZATION_AND_SELF_EXPORT';
insert into auth.sessions(id,user_id,created_at,updated_at,not_after) values
 ('20000000-0000-4000-8000-000000000001',current_setting('p52.a')::uuid,now(),now(),null),
 ('20000000-0000-4000-8000-000000000002',current_setting('p52.b')::uuid,now(),now(),null),
 ('20000000-0000-4000-8000-000000000003',current_setting('p52.a')::uuid,now(),now(),now()-interval '1 hour'),
 ('20000000-0000-4000-8000-000000000004',current_setting('p52.fixture')::uuid,now(),now(),null);
create temp table p52_protected as select jsonb_agg(to_jsonb(u) order by id) users from auth.users u where id<>current_setting('p52.a')::uuid;
alter table p52_protected add column profiles jsonb,add column identities jsonb;
update p52_protected set profiles=(select jsonb_agg(to_jsonb(p) order by id) from public.profiles p where id<>current_setting('p52.a')::uuid),identities=(select jsonb_agg(to_jsonb(i) order by id) from auth.identities i where user_id<>current_setting('p52.a')::uuid);
select pg_temp.p52_jwt(current_setting('p52.a')::uuid,'20000000-0000-4000-8000-000000000001');
select pg_temp.p52_denied('ANON_EXPORT','anon','select public.export_my_personal_data()');
select pg_temp.p52_denied('ANON_DELETE','anon',$x$select public.request_my_account_deletion('DELETE',repeat('1',64))$x$);
-- SET ROLE checks session_user, still postgres in this SQL-only harness. A nested
-- SET ROLE therefore tests the trusted owner's membership, not the client role.
select pg_temp.p52_ok('ROLE_ESCALATION',not pg_has_role('authenticated','account_privacy_backend','SET'));
select pg_temp.p52_denied('WORKER_CALL','authenticated','select private.privacy_job(gen_random_uuid())');
set local role authenticated;
select pg_temp.p52_ok('CROSS_ACCOUNT_RLS',(select count(*) from public.profiles where id=current_setting('p52.b')::uuid)=0);
select pg_temp.p52_ok('SELF_EXPORT',(public.export_my_personal_data()->'account'->>'id')=current_setting('p52.a'));
reset role;
select 'P52_PASS_AUTHORIZATION_AND_SELF_EXPORT';

select 'P52_STEP_SESSION_FRESHNESS_AND_FIXTURE_EXCLUSION';
select pg_temp.p52_denied('CONFIRMATION','authenticated',$x$select public.request_my_account_deletion('delete',repeat('1',64))$x$);
select pg_temp.p52_jwt(current_setting('p52.a')::uuid,'20000000-0000-4000-8000-000000000002');
select pg_temp.p52_denied('OTHER_SESSION','authenticated',$x$select public.request_my_account_deletion('DELETE',repeat('1',64))$x$);
select pg_temp.p52_jwt(current_setting('p52.a')::uuid,'20000000-0000-4000-8000-000000000003');
select pg_temp.p52_denied('EXPIRED_SESSION','authenticated',$x$select public.request_my_account_deletion('DELETE',repeat('1',64))$x$);
select pg_temp.p52_jwt(current_setting('p52.a')::uuid,'20000000-0000-4000-8000-000000000099');
select pg_temp.p52_denied('MISSING_SESSION','authenticated',$x$select public.request_my_account_deletion('DELETE',repeat('1',64))$x$);
select pg_temp.p52_jwt(current_setting('p52.a')::uuid,'20000000-0000-4000-8000-000000000001','password',600);
select pg_temp.p52_denied('STALE_PASSWORD','authenticated',$x$select public.request_my_account_deletion('DELETE',repeat('1',64))$x$);
select pg_temp.p52_jwt(current_setting('p52.a')::uuid,'20000000-0000-4000-8000-000000000001','recovery');
select pg_temp.p52_denied('RECOVERY_AMR','authenticated',$x$select public.request_my_account_deletion('DELETE',repeat('1',64))$x$);
select pg_temp.p52_jwt(current_setting('p52.fixture')::uuid,'20000000-0000-4000-8000-000000000004');
select pg_temp.p52_denied('REGISTERED_FIXTURE','authenticated',$x$select public.request_my_account_deletion('DELETE',repeat('3',64))$x$);
select pg_temp.p52_ok('NO_FAILED_INTENTS',(select count(*) from private.account_deletions)=0);
select 'P52_PASS_SESSION_FRESHNESS_AND_FIXTURE_EXCLUSION';

select 'P52_STEP_PHOTO_METADATA_FIXTURE';
select pg_temp.p52_jwt(current_setting('p52.a')::uuid,'20000000-0000-4000-8000-000000000001');
set local role authenticated;
do $$declare n jsonb;begin
 n:=public.get_profile_disclosure_notice();
 perform public.enroll_profile_disclosure(n->>'notice_version',(n->>'token')::uuid,0,gen_random_uuid(),true);
end$$;
reset role;
-- Use the real photo state functions and Storage SQL fencing. No file bytes are
-- created: this section tests database metadata/FKs, not physical erasure.
do $$declare r jsonb;u uuid:=current_setting('p52.a')::uuid;rid uuid:='30000000-0000-4000-8000-000000000001';begin
 r:=private.photo_prepare(u,rid,repeat('a',64),'put',0,repeat('b',64),4);
 perform pg_temp.p52_denied('PENDING_PHOTO','authenticated',$x$select public.request_my_account_deletion('DELETE',repeat('1',64))$x$,'PT409');
 insert into storage.objects(bucket_id,name,metadata) values('private-profile-photos',r->>'key','{"mimetype":"image/jpeg","size":4}');
 perform private.photo_apply(u,rid);perform private.photo_finish(u,rid);
 perform set_config('p52.key',r->>'key',true);
end$$;
set constraints all immediate;
set constraints all deferred;
select 'P52_PASS_PHOTO_METADATA_FIXTURE';

-- A forced failure after an otherwise accepted request must roll its changes back.
select 'P52_STEP_TRANSACTION_ROLLBACK';
set local role authenticated;
do $$begin
 begin perform public.request_my_account_deletion('DELETE',repeat('1',64));raise exception using errcode='ZX001';
 exception when sqlstate 'ZX001' then null;end;
end$$;
reset role;
select pg_temp.p52_ok('INTENT_ROLLED_BACK',not exists(select 1 from private.account_deletions));
select pg_temp.p52_ok('STATE_ROLLED_BACK',(select deleting_at is null from private.matching_account_state where user_id=current_setting('p52.a')::uuid));
select pg_temp.p52_ok('DISCLOSURE_ROLLED_BACK',(select revoked_at is null from private.profile_disclosure_enrollments where user_id=current_setting('p52.a')::uuid));
select 'P52_PASS_TRANSACTION_ROLLBACK';

select 'P52_STEP_CLOSURE_AND_REPLAY_FENCES';
set local role authenticated;
select pg_temp.p52_ok('ACCEPTED',(public.request_my_account_deletion('DELETE',repeat('1',64))->>'state')='queued');
select pg_temp.p52_ok('RETRY_SAME_RECEIPT',(public.request_my_account_deletion('DELETE',repeat('1',64))->>'state')='queued');
select pg_temp.p52_ok('STALE_TOKEN_PROFILE_HIDDEN',(select count(*) from public.profiles)=0);
reset role;
select pg_temp.p52_denied('DIFFERENT_RECEIPT','authenticated',$x$select public.request_my_account_deletion('DELETE',repeat('2',64))$x$);
select pg_temp.p52_denied('CLOSED_EXPORT','authenticated','select public.export_my_personal_data()');
select pg_temp.p52_ok('DISCLOSURE_WITHDRAWN',(select revoked_at is not null from private.profile_disclosure_enrollments where user_id=current_setting('p52.a')::uuid));
select pg_temp.p52_ok('MATCHING_CLOSED',(select deleting_at is not null and safety_excluded from private.matching_account_state where user_id=current_setting('p52.a')::uuid));
select pg_temp.p52_denied('TOMBSTONE_REOPEN','postgres',format('update private.matching_account_state set deleting_at=null where user_id=%L::uuid',current_setting('p52.a')));
select pg_temp.p52_denied('PROFILE_RECREATE','postgres',format('update public.profiles set bio=%L where id=%L::uuid','late write',current_setting('p52.a')));
set local role anon;
select pg_temp.p52_ok('ANON_RECEIPT_PENDING',(public.get_account_deletion_status(repeat('1',64))->>'state')='queued');
select pg_temp.p52_ok('OTHER_RECEIPT_UNKNOWN',(public.get_account_deletion_status(repeat('9',64))->>'state')='unknown');
reset role;
select 'P52_PASS_CLOSURE_AND_REPLAY_FENCES';

select 'P52_STEP_ERASURE_METADATA_AND_DEFERRED_TRIGGERS';
select pg_temp.p52_ok('ERASURE_OWNER_CONTEXT',session_user='postgres' and current_user='postgres' and current_setting('role')='none');
select 'P52_OP_ERASURE_REQUEST_CONTEXT';
do $$begin perform set_config('p52.request',(select id::text from private.account_deletions where user_id=current_setting('p52.a')::uuid),true);perform set_config('request.jwt.claims','{}',true);end$$;
select pg_temp.p52_ok('ERASURE_EMPTY_AUTH_CONTEXT',auth.uid() is null);
select 'P52_OP_ERASURE_REQUIRE_AUTH_ERASURE';
select pg_temp.p52_denied('AUTH_AND_STORAGE_NOT_ERASED','account_privacy_backend',format('select private.privacy_finish_operational(%L::uuid)',current_setting('p52.request')),'PT409');
-- Simulate the committed GoTrue response in SQL. The real Auth API, physical
-- files and worker adapter require a separately approved integration test.
select 'P52_OP_ERASURE_AUTH_SOFT_DELETE';
update auth.users set deleted_at=clock_timestamp(),encrypted_password=null,raw_user_meta_data='{}',raw_app_meta_data='{}',confirmation_token='',recovery_token='',email_change_token_current='',email_change_token_new='',phone_change_token='',reauthentication_token='residual-test-token'
 where id=current_setting('p52.a')::uuid;
select 'P52_OP_ERASURE_AUTH_SESSIONS_DELETE';
delete from auth.sessions where user_id=current_setting('p52.a')::uuid;
select 'P52_OP_ERASURE_AUTH_REFRESH_DELETE';
delete from auth.refresh_tokens where user_id=current_setting('p52.a');
select 'P52_OP_ERASURE_REQUIRE_OBJECT_VERIFICATION';
select pg_temp.p52_denied('OBJECT_DEBT_UNVERIFIED','account_privacy_backend',format('select private.privacy_finish_operational(%L::uuid)',current_setting('p52.request')),'PT409');
select pg_temp.p52_ok('FAILED_FINISH_ATOMIC',(select reauthentication_token='residual-test-token' from auth.users where id=current_setting('p52.a')::uuid));
-- Storage v1.82.1 rejects raw SQL deletes with 42501. Prove that protection first.
select 'P52_OP_ERASURE_STORAGE_DIRECT_DELETE_REJECTION';
select pg_temp.p52_ok('STORAGE_DELETE_CONTEXT_CLOSED',coalesce(current_setting('storage.allow_delete_query',true),'false')<>'true');
select pg_temp.p52_ok('STORAGE_DELETE_PROTECTION_PRESENT',exists(select 1 from pg_trigger where tgrelid='storage.objects'::regclass and tgname='protect_objects_delete' and not tgisinternal and tgenabled='O' and tgfoid=to_regprocedure('storage.protect_delete()')));
select pg_temp.p52_denied('RAW_STORAGE_DELETE','postgres',format('delete from storage.objects where bucket_id=%L and name=%L','private-profile-photos',current_setting('p52.key')));
select pg_temp.p52_ok('STORAGE_GUARD_PRESERVED_OBJECT',exists(select 1 from storage.objects where bucket_id='private-profile-photos' and name=current_setting('p52.key')));
select 'P52_OP_ERASURE_STORAGE_SCOPED_METADATA_DELETE';
do $$declare prior text:=current_setting('storage.allow_delete_query',true);affected bigint;begin
 perform pg_temp.p52_ok('STORAGE_METADATA_OWNER_CONTEXT',session_user='postgres' and current_user='postgres' and current_setting('role')='none' and auth.uid() is null);
 perform pg_temp.p52_ok('STORAGE_DELETE_OWNERSHIP',exists(select 1 from private.account_deletion_objects k join private.account_deletions d on d.id=k.request_id
  where d.id=current_setting('p52.request')::uuid and d.user_id=current_setting('p52.a')::uuid and k.object_key=current_setting('p52.key')));
 -- Same transaction-local scope used by Storage's own SQL test helper. Only
 -- metadata exists here: this does not stand in for physical-file erasure.
 perform set_config('storage.allow_delete_query','true',true);
 begin
  delete from storage.objects o where o.bucket_id='private-profile-photos' and o.name=current_setting('p52.key')
   and exists(select 1 from private.account_deletion_objects k join private.account_deletions d on d.id=k.request_id
    where d.id=current_setting('p52.request')::uuid and d.user_id=current_setting('p52.a')::uuid and k.object_key=o.name);
  get diagnostics affected=row_count;
  perform pg_temp.p52_ok('STORAGE_EXACT_METADATA_DELETE',affected=1);
 exception when others then perform set_config('storage.allow_delete_query',coalesce(prior,'false'),true);raise;end;
 perform set_config('storage.allow_delete_query',coalesce(prior,'false'),true);
end$$;
select pg_temp.p52_ok('STORAGE_DELETE_CONTEXT_RESTORED',coalesce(current_setting('storage.allow_delete_query',true),'false')<>'true');
select pg_temp.p52_ok('STORAGE_METADATA_ABSENT',not exists(select 1 from storage.objects where bucket_id='private-profile-photos' and name=current_setting('p52.key')));
select 'P52_OP_ERASURE_OBJECT_WORKER_ROLE';
set local role account_privacy_backend;
select 'P52_OP_ERASURE_OBJECT_WORKER_CONTEXT';
-- The worker has no auth-schema USAGE. Inspect the cleared request settings
-- directly; function arguments execute as the caller, before any definer RPC.
select pg_temp.p52_ok('OBJECT_VERIFIER_ROLE_CONTEXT',session_user='postgres' and current_user='account_privacy_backend' and current_setting('role')='account_privacy_backend'
 and current_setting('request.jwt.claims',true)::jsonb='{}'::jsonb and nullif(current_setting('request.jwt.claim.sub',true),'') is null);
select 'P52_OP_ERASURE_OBJECT_VERIFIED';
select private.privacy_object_verified(current_setting('p52.request')::uuid,current_setting('p52.key'));
reset role;
select 'P52_OP_ERASURE_REQUIRE_IDENTITY_ERASURE';
select pg_temp.p52_denied('IDENTITY_DATA_REMAINS','account_privacy_backend',format('select private.privacy_finish_operational(%L::uuid)',current_setting('p52.request')),'PT409');
select 'P52_OP_ERASURE_AUTH_IDENTITY_CLEAR';
update auth.identities set identity_data='{}' where user_id=current_setting('p52.a')::uuid;
select 'P52_OP_ERASURE_FINISH_WORKER_ROLE';
set local role account_privacy_backend;
select pg_temp.p52_ok('FINISH_ROLE_CONTEXT',session_user='postgres' and current_user='account_privacy_backend' and current_setting('role')='account_privacy_backend'
 and current_setting('request.jwt.claims',true)::jsonb='{}'::jsonb and nullif(current_setting('request.jwt.claim.sub',true),'') is null);
select pg_temp.p52_ok('WORKER_NO_DIRECT_DELETION_TABLE_ACCESS',not has_table_privilege(current_user,'private.account_deletions','select,insert,update,delete') and not has_table_privilege(current_user,'private.account_deletion_objects','select,insert,update,delete'));
select 'P52_OP_ERASURE_FINISH_OPERATIONAL';
select pg_temp.p52_ok('FINISH_PENDING_RETENTION',(private.privacy_finish_operational(current_setting('p52.request')::uuid)->>'state')='retention_review');
select 'P52_OP_ERASURE_FINISH_REPLAY';
select pg_temp.p52_ok('FINISH_IDEMPOTENT',(private.privacy_finish_operational(current_setting('p52.request')::uuid)->>'erasure_complete')='false');
reset role;
select 'P52_OP_ERASURE_PROFILE_ABSENT';
select pg_temp.p52_ok('PROFILE_ERASED',not exists(select 1 from public.profiles where id=current_setting('p52.a')::uuid));
select 'P52_OP_ERASURE_PHOTO_METADATA_ABSENT';
select pg_temp.p52_ok('PHOTO_METADATA_ERASED',not exists(select 1 from private.photo_assets where user_id=current_setting('p52.a')::uuid) and not exists(select 1 from private.photo_accounts where user_id=current_setting('p52.a')::uuid));
select 'P52_OP_ERASURE_AUTH_RESIDUAL_CLEARED';
select pg_temp.p52_ok('AUTH_RESIDUAL_ERASED',(select reauthentication_token='' from auth.users where id=current_setting('p52.a')::uuid));
select 'P52_OP_ERASURE_LATE_STORAGE_REJECTION';
select pg_temp.p52_denied('LATE_STORAGE_COMMIT','postgres',format('insert into storage.objects(bucket_id,name,metadata) values(%L,%L,%L::jsonb)','private-profile-photos',current_setting('p52.key'),'{"mimetype":"image/jpeg","size":4}'));
select 'P52_OP_ERASURE_OTHER_ACCOUNTS_PRESERVED';
select pg_temp.p52_ok('OTHER_ACCOUNTS_UNCHANGED',(select users from p52_protected)=(select jsonb_agg(to_jsonb(u) order by id) from auth.users u where id<>current_setting('p52.a')::uuid));
select 'P52_OP_ERASURE_OTHER_PROFILES_PRESERVED';
select pg_temp.p52_ok('OTHER_PROFILES_UNCHANGED',(select profiles from p52_protected)=(select jsonb_agg(to_jsonb(p) order by id) from public.profiles p where id<>current_setting('p52.a')::uuid));
select 'P52_OP_ERASURE_OTHER_IDENTITIES_PRESERVED';
select pg_temp.p52_ok('OTHER_IDENTITIES_UNCHANGED',(select identities from p52_protected)=(select jsonb_agg(to_jsonb(i) order by id) from auth.identities i where user_id<>current_setting('p52.a')::uuid));
select 'P52_OP_ERASURE_PROVENANCE';
select private.synthetic_publication_provenance(current_setting('p52.round')::uuid);
select pg_temp.p52_ok('PUBLICATION_SEALED',(select not production_enabled from private.operational_boundary where singleton));
select pg_temp.p52_ok('BETA_UNINITIALIZED',(select not clean_initialized and initialized_at is null from private.beta_environment where singleton));
-- Force deferred gallery/FK checks; ROLLBACK alone would not validate these.
select 'P52_OP_ERASURE_DEFERRED_CONSTRAINTS';
set constraints all immediate;
select 'P52_OP_ERASURE_COMMIT';
commit;
select 'P52_PASS_ERASURE_METADATA_AND_DEFERRED_TRIGGERS';
select 'P52_STEP_COMMITTED_STATE';
begin read only;
do $$begin
 if (select count(*) from private.account_deletions where state='retention_review')<>1
 or (select count(*) from auth.users)<>6 or (select count(*) from public.profiles)<>5
 or (select count(*) from private.photo_assets)<>0 or (select count(*) from storage.objects)<>0
 then raise exception 'P52_POSTCOMMIT_STATE';end if;
end$$;
commit;
select 'P52_PASS_COMMITTED_STATE';
select 'P52_SQL_TESTS_PASSED';
