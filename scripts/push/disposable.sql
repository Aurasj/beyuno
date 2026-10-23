-- Only the existing unique tmpfs validator can dispatch this file. New fixtures
-- from its P54 stage, no HTTP/provider requests. Every test mutation rolls back.
begin;
select 'P55_STEP_RPC_AND_PRIVATE_BOUNDARIES';
set local statement_timeout='30s';
create schema p55_test;
grant usage on schema p55_test to authenticated,push_delivery_backend;
create function p55_test.ok(label text,value boolean) returns void language plpgsql as $$begin
 if value is distinct from true then raise exception 'P55_ASSERT_%',label;end if;end$$;
create function p55_test.uid(k text) returns uuid language sql as $$select current_setting('p55.'||k)::uuid$$;
create function p55_test.claims(k text) returns text language sql as $$select jsonb_build_object('sub',p55_test.uid(k),'role','authenticated','session_id',
 case when k='a' then '55000000-0000-4000-8000-000000000001' else '55000000-0000-4000-8000-000000000002' end)::text$$;
do $$declare pair record;begin
 select m.conversation_id,m.user_low,m.user_high into strict pair from private.daily_matches m
 join private.operational_rounds o on o.round_id=m.round_id join private.operational_test_scopes s on s.id=o.scope_id
 where m.state='open' and o.mode='contract_test' order by m.published_at desc limit 1;
 perform set_config('p55.cid',pair.conversation_id::text,true);perform set_config('p55.a',pair.user_low::text,true);perform set_config('p55.b',pair.user_high::text,true);
end$$;
insert into auth.sessions(id,user_id,created_at,updated_at) values
 ('55000000-0000-4000-8000-000000000001',p55_test.uid('a'),clock_timestamp(),clock_timestamp()),
 ('55000000-0000-4000-8000-000000000002',p55_test.uid('b'),clock_timestamp(),clock_timestamp());
update private.notification_config set enabled=true,public_key='B'||repeat('A',86);
insert into private.notification_preferences(user_id,enabled,enabled_since) values(p55_test.uid('b'),true,clock_timestamp()-interval '1 hour');
select set_config('request.jwt.claims',p55_test.claims('b'),true) is not null;
set local role authenticated;
select public.register_my_push('55000000-0000-4000-8000-000000000003','https://fcm.googleapis.com/send/disposable','B'||repeat('A',86),repeat('A',22)) is not null;
do $$begin
 begin perform 1 from private.push_subscriptions;raise exception 'P55_ASSERT_DIRECT_SUBSCRIPTIONS';exception when insufficient_privilege then null;end;
 begin perform private.push_claim();raise exception 'P55_ASSERT_BROWSER_CLAIM';exception when insufficient_privilege then null;end;
end$$;
reset role;
select set_config('request.jwt.claims',p55_test.claims('a'),true) is not null;
set local role authenticated;
select public.send_message(p55_test.uid('cid'),'Disposable push fixture',gen_random_uuid()) is not null;
reset role;
select p55_test.ok('EXACT_RECIPIENT',(select count(*)=1 and bool_and(user_id=p55_test.uid('b')) from private.notification_events));
select set_config('request.jwt.claims','{}',true) is not null;
set local role push_delivery_backend;
select set_config('p55.job',private.push_claim()::text,true) is not null;
select p55_test.ok('JOB_AVAILABLE',current_setting('p55.job')::jsonb->>'id' is not null);
select p55_test.ok('REVALIDATE',private.push_authorize((current_setting('p55.job')::jsonb->>'id')::uuid,(current_setting('p55.job')::jsonb->>'lease')::uuid));
select p55_test.ok('RESULT',private.push_result((current_setting('p55.job')::jsonb->>'id')::uuid,(current_setting('p55.job')::jsonb->>'lease')::uuid,'accepted',30));
reset role;
select 'P55_PASS_RPC_AND_PRIVATE_BOUNDARIES';
select 'P55_STEP_COOLDOWN_AND_VIEW_SUPPRESSION';
select set_config('request.jwt.claims',p55_test.claims('a'),true) is not null;
set local role authenticated;
select public.send_message(p55_test.uid('cid'),'Second disposable push fixture',gen_random_uuid()) is not null;
reset role;
select set_config('request.jwt.claims','{}',true) is not null;
set local role push_delivery_backend;
select p55_test.ok('FIVE_MINUTE_GROUP',private.push_claim() is null);
reset role;
select set_config('request.jwt.claims',p55_test.claims('b'),true) is not null;
set local role authenticated;
select public.touch_my_notification_view(p55_test.uid('cid'),'55000000-0000-4000-8000-000000000004',true);
reset role;
-- New server event isolates viewing suppression from the existing message window.
select private.push_intent(p55_test.uid('b'),p55_test.uid('cid'),'match','view-test',clock_timestamp(),clock_timestamp()+interval '1 minute');
select set_config('request.jwt.claims','{}',true) is not null;
set local role push_delivery_backend;
select p55_test.ok('EXACT_VIEW_SUPPRESSED',private.push_claim() is null);
reset role;
select 'P55_PASS_COOLDOWN_AND_VIEW_SUPPRESSION';
select 'P55_STEP_REVOCATION_AND_NO_REPLAY';
select set_config('request.jwt.claims',p55_test.claims('b'),true) is not null;
set local role authenticated;
select public.touch_my_notification_view(p55_test.uid('cid'),'55000000-0000-4000-8000-000000000004',false);
select public.set_my_notifications(false);
select public.set_my_notifications(true);
reset role;
select p55_test.ok('NO_OLD_PENDING',not exists(select 1 from private.notification_events where state='pending'));
select private.push_intent(p55_test.uid('b'),p55_test.uid('cid'),'match','block-test',clock_timestamp(),clock_timestamp()+interval '1 minute');
savepoint revoke;
insert into private.user_blocks(blocker_id,blocked_id) values(p55_test.uid('a'),p55_test.uid('b'));
select set_config('request.jwt.claims','{}',true) is not null;
set local role push_delivery_backend;
select p55_test.ok('BLOCK_RECHECK',private.push_claim() is null);
reset role;
rollback to revoke;
savepoint session_revoke;
delete from auth.sessions where id='55000000-0000-4000-8000-000000000002';
select p55_test.ok('SESSION_CASCADE',not exists(select 1 from private.push_subscriptions where user_id=p55_test.uid('b')));
rollback to session_revoke;
select 'P55_PASS_REVOCATION_AND_NO_REPLAY';
select 'P55_STEP_ROLLBACK_AND_EXACT_DELETION';
create temp table p55_before as select count(*) n from private.notification_events;
savepoint message_rollback;
select set_config('request.jwt.claims',p55_test.claims('a'),true) is not null;
set local role authenticated;
select public.send_message(p55_test.uid('cid'),'Rolled back disposable push fixture',gen_random_uuid()) is not null;
reset role;
rollback to message_rollback;
select p55_test.ok('ROLLBACK_EVENT',(select count(*) from private.notification_events)=(select n from p55_before));
-- Trigger-only exact-account cleanup test; never invokes a deletion worker/API.
insert into private.account_deletions(user_id,receipt_hash) values(p55_test.uid('b'),repeat('5',64));
select p55_test.ok('DELETION_CLOSES_PUSH',not exists(select 1 from private.push_subscriptions where user_id=p55_test.uid('b') and active));
update private.account_deletions set state='retention_review',operational_erasure_at=clock_timestamp() where user_id=p55_test.uid('b');
select p55_test.ok('EXACT_PUSH_ERASURE',not exists(select 1 from private.push_subscriptions where user_id=p55_test.uid('b')) and not exists(select 1 from private.notification_events where user_id=p55_test.uid('b')));
select p55_test.ok('SEALS',exists(select 1 from private.operational_boundary where singleton and not production_enabled) and exists(select 1 from private.beta_environment where singleton and not clean_initialized));
select 'P55_PASS_ROLLBACK_AND_EXACT_DELETION';
rollback;
select 'P55_SQL_TESTS_PASSED';
