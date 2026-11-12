-- Only fresh, ownership-verified tmpfs PostgreSQL. Storage rows below are fake
-- metadata; no Storage API, photo bytes, credentials or real users are involved.
begin;
set local statement_timeout='30s';
set local lock_timeout='2s';
create schema p56_test;
grant usage on schema p56_test to anon,authenticated,photo_ingress_backend,photo_ingress_cleanup;
create function p56_test.ok(label text,v boolean) returns void language plpgsql as $$begin
 if v is distinct from true then raise exception 'P56_ASSERT_%',label;end if;end$$;
create function p56_test.uid(n text) returns uuid language sql as $$select current_setting('p56.'||n)::uuid$$;
create function p56_test.api(op text,p jsonb default '{}') returns jsonb language sql as $$
 select private.photo_ingress_command(op,p56_test.uid('u'),p56_test.uid('s'),p56_test.uid('k'),p)
$$;
create function p56_test.denied(label text,who text,statement text,expected text default '42501') returns void language plpgsql as $$
declare code text;begin
 execute format('set local role %I',who);
 begin execute statement;exception when others then get stacked diagnostics code=returned_sqlstate;end;
 execute 'reset role';if code is distinct from expected then raise exception 'P56_DENIAL_%',label using detail=format('P56_EXPECTED=%s P56_OBSERVED=%s',expected,coalesce(code,'NO_ERROR'));end if;
end$$;
do $$declare m record;begin
 select user_low,user_high into strict m from private.daily_matches where state='open' order by published_at desc limit 1;
 perform set_config('p56.u',m.user_low::text,true);perform set_config('p56.other',m.user_high::text,true);
 perform set_config('p56.s','56000000-0000-4000-8000-000000000001',true);
 perform set_config('p56.k','56000000-0000-4000-8000-000000000002',true);
end$$;
insert into auth.sessions(id,user_id,created_at,updated_at) values(p56_test.uid('s'),p56_test.uid('u'),clock_timestamp(),clock_timestamp());
select 'P56_STEP_RLS_ROLES_AND_PRESERVATION';
select p56_test.ok('LEDGER',(select count(*)=56 from supabase_migrations.schema_migrations));
select p56_test.ok('RLS',(select count(*)=3 and bool_and(relrowsecurity) from pg_class where oid in('private.photo_ingress_uploads'::regclass,'private.photo_ingress_chunks'::regclass,'private.photo_ingress_erasure_debt'::regclass)));
select p56_test.ok('ROLES',(select count(*)=2 and bool_and(not rolcanlogin and not rolinherit and not rolsuper and not rolbypassrls and not rolcreatedb and not rolcreaterole and not rolreplication) from pg_roles where rolname in('photo_ingress_backend','photo_ingress_cleanup')));
select p56_test.ok('OWNERS',(select count(*)=2 and bool_and(prosecdef and pg_get_userbyid(proowner)='postgres' and 'search_path=""'=any(proconfig)) from pg_proc where oid in('private.photo_ingress_command(text,uuid,uuid,uuid,jsonb)'::regprocedure,'private.photo_ingress_maintenance(text,uuid,jsonb)'::regprocedure)));
select p56_test.ok('QUARANTINE',(select public=false and file_size_limit=2500028 and allowed_mime_types=array['application/octet-stream'] from storage.buckets where id='private-photo-quarantine'));
select p56_test.ok('POLICIES',(select count(*)=2 and bool_and(not polpermissive) from pg_policy where polname in('quarantine_no_browser_objects','quarantine_no_browser_bucket')));
select p56_test.denied('BROWSER_TABLE','authenticated','select * from private.photo_ingress_uploads');
select p56_test.denied('BACKEND_TABLE','photo_ingress_backend','select * from private.photo_ingress_uploads');
select p56_test.denied('BROWSER_RPC','authenticated','select p56_test.api(''time'')');
select p56_test.denied('OPERATOR_RPC','photo_ingress_cleanup','select p56_test.api(''time'')');
select 'P56_PASS_RLS_ROLES_AND_PRESERVATION';

select 'P56_STEP_RESERVATION_SESSION_AND_CHUNKS';
set local role photo_ingress_backend;
select set_config('p56.time',p56_test.api('time')::text,true) is not null;
select set_config('p56.spec',jsonb_build_object('id',p56_test.uid('k'),'user',p56_test.uid('u'),'session',p56_test.uid('s'),
 'total',1,'hash',repeat('a',64),'hashes',jsonb_build_array(repeat('a',64)),'revision',0,'action','add','slot',1,
 'created',current_setting('p56.time')::bigint,'expires',current_setting('p56.time')::bigint+600000,'wrapped',repeat('A',80),
 'chunks',jsonb_build_array(jsonb_build_object('key','56000000-0000-4000-8000-000000000003.bin')))::text,true) is not null;
select p56_test.ok('RESERVED',p56_test.api('reserve',current_setting('p56.spec')::jsonb)->>'state'='uploading');
select p56_test.ok('REPLAY_LEASE',p56_test.api('reserve',current_setting('p56.spec')::jsonb)->>'expires'=((current_setting('p56.time')::bigint+600000)::text));
reset role;
select p56_test.denied('CONFLICTING_REPLAY','photo_ingress_backend','select p56_test.api(''reserve'',current_setting(''p56.spec'')::jsonb||''{"slot":2}''::jsonb)','PT409');
select p56_test.denied('FOREIGN_ACTOR','photo_ingress_backend',format('select private.photo_ingress_command(''read'',%L,%L,%L,''{}'')',p56_test.uid('other'),p56_test.uid('s'),p56_test.uid('k')));
set local role photo_ingress_backend;
select p56_test.api('consume') is not null;
select p56_test.api('begin',jsonb_build_object('index',0,'hash',repeat('b',64),'bytes',29)) is not null;
reset role;
insert into storage.objects(bucket_id,name,metadata) values('private-photo-quarantine','56000000-0000-4000-8000-000000000003.bin','{"mimetype":"application/octet-stream","size":29}');
set local role photo_ingress_backend;
select p56_test.api('received',jsonb_build_object('index',0,'hash',repeat('b',64))) is not null;
select p56_test.api('received',jsonb_build_object('index',0,'hash',repeat('b',64))) is not null;
reset role;
select p56_test.denied('DUPLICATE_PUT_INTENT','photo_ingress_backend','select p56_test.api(''begin'',jsonb_build_object(''index'',0,''hash'',repeat(''b'',64),''bytes'',29))','PT409');
savepoint expiry;
update private.photo_ingress_uploads set created_at=created_at-interval '11 minutes',expires_at=expires_at-interval '11 minutes' where id=p56_test.uid('k');
select p56_test.denied('EXPIRED','photo_ingress_backend','select p56_test.api(''claim'')','PT409');
rollback to expiry;
select 'P56_PASS_RESERVATION_SESSION_AND_CHUNKS';

select 'P56_STEP_LEASE_REVISION_AND_GALLERY';
savepoint gallery;
set local role photo_ingress_backend;
select p56_test.api('claim') is not null;
reset role;
select p56_test.denied('SECOND_CLAIM','photo_ingress_backend','select p56_test.api(''claim'')','PT409');
select p56_test.denied('STALE_FENCE','photo_ingress_backend','select p56_test.api(''assert'',''{"fence":0}'')','PT409');
savepoint stale_revision;
insert into private.photo_accounts(user_id,revision) values(p56_test.uid('u'),9) on conflict(user_id) do update set revision=9;
select p56_test.denied('GALLERY_REVISION','photo_ingress_backend','select p56_test.api(''assert'',''{"fence":1}'')','PT409');
rollback to stale_revision;
set local role photo_ingress_backend;
select p56_test.api('intent',jsonb_build_object('fence',1,'hash',repeat('c',64))) is not null;
select set_config('p56.prepared',p56_test.api('photo',jsonb_build_object('fence',1,'name','photo_gallery_prepare','args',
 jsonb_build_array(p56_test.uid('u'),p56_test.uid('k'),repeat('c',64),'add',0,repeat('d',64),1,'{"slot":1}')))::text,true) is not null;
reset role;
insert into storage.objects(bucket_id,name,metadata) values('private-profile-photos',current_setting('p56.prepared')::jsonb->>'key','{"mimetype":"image/jpeg","size":1}');
set local role photo_ingress_backend;
select p56_test.api('storage',jsonb_build_object('fence',1,'action','get','key',current_setting('p56.prepared')::jsonb->>'key')) is not null;
select p56_test.api('photo',jsonb_build_object('fence',1,'name','photo_apply','args',jsonb_build_array(p56_test.uid('u'),p56_test.uid('k')))) is not null;
select set_config('p56.finished',p56_test.api('photo',jsonb_build_object('fence',1,'name','photo_finish','args',jsonb_build_array(p56_test.uid('u'),p56_test.uid('k'))))::text,true) is not null;
select p56_test.ok('COMMITTED',p56_test.api('committed',jsonb_build_object('fence',1,'result',current_setting('p56.finished')::jsonb->'result'))->>'state'='committed');
reset role;
select p56_test.ok('GALLERY_APPLY',(select revision=1 from private.photo_accounts where user_id=p56_test.uid('u')));
rollback to gallery;
select 'P56_PASS_LEASE_REVISION_AND_GALLERY';

select 'P56_STEP_LATE_WRITES_AND_CLEANUP_DEBT';
savepoint late;
update private.photo_ingress_chunks set state='uncertain' where upload_id=p56_test.uid('k');
set local role photo_ingress_cleanup;
select private.photo_ingress_maintenance('terminate',p56_test.uid('k'),'{"state":"cancelled"}') is not null;
select set_config('p56.cleanup',private.photo_ingress_maintenance('cleanup_claim',p56_test.uid('k'),'{}')::text,true) is not null;
select p56_test.ok('CLEANUP_LEASE',private.photo_ingress_maintenance('cleanup_claim',p56_test.uid('k'),'{}')='null'::jsonb);
reset role;
select p56_test.denied('WRONG_CLEANUP_TOKEN','photo_ingress_cleanup','select private.photo_ingress_maintenance(''cleanup_result'',p56_test.uid(''k''),''{"value":"acknowledged_absent","token":"56000000-0000-4000-8000-000000000099"}'')','PT409');
select p56_test.denied('LATE_CIPHERTEXT','postgres','insert into storage.objects(bucket_id,name,metadata) values(''private-photo-quarantine'',''56000000-0000-4000-8000-000000000003.bin'',''{"mimetype":"application/octet-stream","size":29}'')');
set local role photo_ingress_cleanup;
select private.photo_ingress_maintenance('cleanup_result',p56_test.uid('k'),jsonb_build_object('token',current_setting('p56.cleanup')::jsonb->>'cleanupToken','value','acknowledged_absent')) is not null;
reset role;
select p56_test.ok('DEBT_PRESERVED',(select cleanup='uncertain' and not physical_erasure_verified from private.photo_ingress_uploads where id=p56_test.uid('k')));
rollback to late;
select 'P56_PASS_LATE_WRITES_AND_CLEANUP_DEBT';

select 'P56_STEP_DELETION_AND_REVOCATION';
savepoint deletion;
insert into private.account_deletions(user_id,receipt_hash) values(p56_test.uid('u'),repeat('6',64));
update private.matching_account_state set deleting_at=clock_timestamp(),safety_excluded=true where user_id=p56_test.uid('u');
select p56_test.ok('CAPTURED_DEBT',(select count(*)=1 from private.photo_ingress_erasure_debt));
select p56_test.ok('KEY_DESTROYED',(select wrapped_key is null and state='cancelled' from private.photo_ingress_uploads where id=p56_test.uid('k')));
select p56_test.ok('WORKER_DEBT',(select (private.privacy_job(id)->>'quarantine_debt')::boolean from private.account_deletions where user_id=p56_test.uid('u')));
select p56_test.denied('DELETED_ACTOR','photo_ingress_backend','select p56_test.api(''read'')');
select p56_test.denied('DELETION_FINISH','postgres',format('update private.account_deletions set state=''retention_review'' where user_id=%L',p56_test.uid('u')),'PT409');
rollback to deletion;
savepoint revoke;
delete from auth.sessions where id=p56_test.uid('s');
select p56_test.denied('REVOKED_SESSION','photo_ingress_backend','select p56_test.api(''read'')');
set local role photo_ingress_cleanup;
select p56_test.ok('REVOKED_DUE',jsonb_array_length(private.photo_ingress_maintenance('due',null,'{"limit":1}'))=1);
reset role;
rollback to revoke;
select 'P56_PASS_DELETION_AND_REVOCATION';

select 'P56_STEP_ROLLBACK_AND_RECEIPT_RECOVERY';
savepoint recover;
set local role photo_ingress_backend;
select p56_test.api('claim') is not null;
select p56_test.api('intent',jsonb_build_object('fence',1,'hash',repeat('c',64))) is not null;
select set_config('p56.prepared',p56_test.api('photo',jsonb_build_object('fence',1,'name','photo_gallery_prepare','args',
 jsonb_build_array(p56_test.uid('u'),p56_test.uid('k'),repeat('c',64),'add',0,repeat('d',64),1,'{"slot":1}')))::text,true) is not null;
reset role;
insert into storage.objects(bucket_id,name,metadata) values('private-profile-photos',current_setting('p56.prepared')::jsonb->>'key','{"mimetype":"image/jpeg","size":1}');
set local role photo_ingress_backend;
select p56_test.api('photo',jsonb_build_object('fence',1,'name','photo_apply','args',jsonb_build_array(p56_test.uid('u'),p56_test.uid('k')))) is not null;
select p56_test.api('photo',jsonb_build_object('fence',1,'name','photo_finish','args',jsonb_build_array(p56_test.uid('u'),p56_test.uid('k')))) is not null;
reset role;
-- Simulate lost acknowledgment after photo_finish, before ingress receipt commit.
set local role photo_ingress_cleanup;
select p56_test.ok('RECOVER_EXACT_RECEIPT',private.photo_ingress_maintenance('terminate',p56_test.uid('k'),'{"state":"uncertain"}')->>'state'='committed');
reset role;
select p56_test.ok('NO_REAPPLY',(select revision=1 from private.photo_accounts where user_id=p56_test.uid('u')));
rollback to recover;
select p56_test.ok('ROLLBACK_GALLERY',not exists(select 1 from private.photo_operations where request_id=p56_test.uid('k')));
select p56_test.ok('PUBLICATION_SEALED',exists(select 1 from private.operational_boundary where singleton and not production_enabled));
select p56_test.ok('PUSH_SEALED',exists(select 1 from private.notification_config where singleton and not enabled));
select p56_test.ok('BETA_SEALED',exists(select 1 from private.beta_environment where singleton and not clean_initialized));
select 'P56_PASS_ROLLBACK_AND_RECEIPT_RECOVERY';
set constraints all immediate;
rollback;
select 'P56_SQL_TESTS_PASSED';
