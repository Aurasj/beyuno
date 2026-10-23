-- Only dispatched by the owned tmpfs validator after native Realtime + migrations 1–54.
-- No imported identities, real sessions, message contents or live service calls.
begin;
set local statement_timeout='30s';
create schema p54_test;
grant usage on schema p54_test to authenticated;
create function p54_test.ok(label text,value boolean) returns void language plpgsql as $$begin
 if value is distinct from true then raise exception 'P54_ASSERT_%',label;end if;end$$;
create function p54_test.uid(k text) returns uuid language sql as $$select current_setting('p54.'||k)::uuid$$;
create function p54_test.topic() returns text language sql as $$select 'beyuno:chat:'||current_setting('p54.cid')||':'||current_setting('p54.a')||':30000000-0000-4000-8000-000000000001'$$;
create function p54_test.claims(u uuid,sid uuid) returns text language sql as $$select jsonb_build_object('sub',u,'role','authenticated','session_id',sid,
 'amr',jsonb_build_array(jsonb_build_object('method','password','timestamp',extract(epoch from clock_timestamp())::bigint)))::text$$;
create function p54_test.admission(label text,u uuid,sid uuid,topic text,allowed boolean) returns void language plpgsql as $$declare a record;begin
 select * into a from realtime.authorize('authenticated',topic,p54_test.claims(u,sid),u::text,'{}',array['broadcast','presence'],array['broadcast','presence']);
 perform p54_test.ok(label,a.read_allowed=array[allowed,false] and a.write_allowed=array[false,false]);end$$;
revoke all on function p54_test.admission(text,uuid,uuid,text,boolean) from public;
insert into auth.sessions(id,user_id,created_at,updated_at) values
 ('30000000-0000-4000-8000-000000000001',p54_test.uid('a'),clock_timestamp(),clock_timestamp()),
 ('30000000-0000-4000-8000-000000000002',p54_test.uid('a'),clock_timestamp(),clock_timestamp()),
 ('30000000-0000-4000-8000-000000000003',p54_test.uid('b'),clock_timestamp(),clock_timestamp()),
 ('30000000-0000-4000-8000-000000000004',p54_test.uid('other'),clock_timestamp(),clock_timestamp());
select 'P54_STEP_NATIVE_JOIN_PROBES';
select p54_test.ok('ELIGIBLE_PAIR',private.chat_notification_eligible(p54_test.uid('cid'),p54_test.uid('a'),'30000000-0000-4000-8000-000000000001'));
-- Native authorize inserts probes with private=false. This is the regression for
-- the original migration, whose private=true predicate rejected legitimate joins.
select p54_test.admission('NATIVE_BROADCAST_ONLY',p54_test.uid('a'),'30000000-0000-4000-8000-000000000001',p54_test.topic(),true);
-- Adversarial unrelated permissive policies must not defeat any fence.
create policy p54_test_permissive_read on realtime.messages for select to anon,authenticated using(true);
create policy p54_test_permissive_write on realtime.messages for insert to anon,authenticated with check(true);
create policy p54_test_permissive_update on realtime.messages for update to anon,authenticated using(true) with check(true);
select p54_test.admission('PERMISSIVE_CANNOT_BYPASS',p54_test.uid('a'),'30000000-0000-4000-8000-000000000001',p54_test.topic(),true);
select p54_test.admission('WRONG_SESSION',p54_test.uid('a'),'30000000-0000-4000-8000-000000000002',p54_test.topic(),false);
select p54_test.admission('WRONG_USER',p54_test.uid('other'),'30000000-0000-4000-8000-000000000004',p54_test.topic(),false);
select p54_test.admission('WRONG_CONVERSATION',p54_test.uid('a'),'30000000-0000-4000-8000-000000000001',replace(p54_test.topic(),current_setting('p54.cid'),'40000000-0000-4000-8000-000000000001'),false);
select p54_test.admission('MALFORMED_TOPIC',p54_test.uid('a'),'30000000-0000-4000-8000-000000000001','beyuno:chat:invalid',false);
do $$declare a record;begin
 select * into a from realtime.authorize('anon',p54_test.topic(),'{}','','{}',array['broadcast','presence'],array['broadcast','presence']);
 perform p54_test.ok('ANON_DENIED',a.read_allowed=array[false,false] and a.write_allowed=array[false,false]);end$$;
select p54_test.ok('PROBES_ROLLED_BACK',not exists(select 1 from realtime.messages));
select 'P54_PASS_NATIVE_JOIN_AND_RESTRICTIVE_POLICIES';

select 'P54_STEP_RPC_TRIGGER_AND_PAYLOAD';
select set_config('request.jwt.claims',p54_test.claims(p54_test.uid('a'),'30000000-0000-4000-8000-000000000001'),true) is not null;
set local role authenticated;
do $$begin
 perform public.send_message(p54_test.uid('cid'),'Disposable notification SQL fixture',gen_random_uuid());
 begin perform 1 from private.messages;raise exception 'P54_ASSERT_DIRECT_MESSAGES_ALLOWED';exception when insufficient_privilege then null;end;
 begin perform private.chat_notification_dispatch(p54_test.uid('cid'));raise exception 'P54_ASSERT_DISPATCH_ALLOWED';exception when insufficient_privilege then null;end;
end$$;
reset role;
select p54_test.ok('EXACT_RECIPIENT_SESSIONS',(select count(*)=3 from realtime.messages));
select p54_test.ok('ONLY_EMPTY_HINT_WITH_NATIVE_RANDOM_ID',not exists(select 1 from realtime.messages where event is distinct from 'changed' or private is distinct from true or extension<>'broadcast'
 or (select array_agg(k order by k) from jsonb_object_keys(payload) k) is distinct from array['id']::text[] or payload->>'id' is distinct from id::text
 or topic not in(p54_test.topic(),replace(p54_test.topic(),'30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002'),
 'beyuno:chat:'||current_setting('p54.cid')||':'||current_setting('p54.b')||':30000000-0000-4000-8000-000000000003')));
-- Direct UPDATE remains fenced even with a permissive policy and table grant.
set local role authenticated;
do $$declare n int;begin update realtime.messages set payload='{"unexpected":true}' where topic=p54_test.topic();get diagnostics n=row_count;
 perform p54_test.ok('CLIENT_UPDATE_FENCED',n=0);end$$;
reset role;
select 'P54_PASS_RPC_ONLY_AND_EMPTY_PRIVATE_DISPATCH';

-- Every revocation test rolls its own effects back. No reopening/tombstone bypass.
-- Both already-authorized subscribers and new joins must be silenced by dispatch.
create function p54_test.suppressed(label text,change_sql text) returns void language plpgsql as $$declare n bigint;begin
 begin
  execute change_sql;
  select count(*) into n from realtime.messages;
  perform p54_test.ok(label||'_ELIGIBILITY',not private.chat_notification_eligible(p54_test.uid('cid'),p54_test.uid('a'),'30000000-0000-4000-8000-000000000001'));
  perform private.chat_notification_dispatch(p54_test.uid('cid'));
  perform p54_test.ok(label||'_NO_HINT',(select count(*)=n from realtime.messages));
  perform p54_test.admission(label||'_JOIN',p54_test.uid('a'),'30000000-0000-4000-8000-000000000001',p54_test.topic(),false);
  raise sqlstate 'P54RB';
 exception when sqlstate 'P54RB' then null;end;
end$$;
revoke all on function p54_test.suppressed(text,text) from public;
select 'P54_STEP_REVOCATION';
select p54_test.suppressed('BLOCK',format('insert into private.user_blocks(blocker_id,blocked_id) values(%L,%L)',p54_test.uid('a'),p54_test.uid('b')));
select p54_test.suppressed('END',format('update private.conversations set state=''closed'',closed_at=clock_timestamp() where id=%L',p54_test.uid('cid')));
select p54_test.suppressed('SUSPENSION',format('update private.matching_account_state set suspended_at=clock_timestamp() where user_id=%L',p54_test.uid('a')));
select p54_test.suppressed('DELETION',format('update auth.users set deleted_at=clock_timestamp() where id=%L',p54_test.uid('a')));
select p54_test.suppressed('EXPIRY',format('update private.operational_test_scopes set clock_at=(select expires_at from private.daily_matches where conversation_id=%L),elapsed=false where id=(select o.scope_id from private.operational_rounds o join private.daily_matches m on m.round_id=o.round_id where m.conversation_id=%L)',p54_test.uid('cid'),p54_test.uid('cid')));
-- Session invalidation affects its own recipient, never routes to the other tab.
savepoint session_revoke;
delete from auth.sessions where id='30000000-0000-4000-8000-000000000001';
select p54_test.admission('REVOKED_SESSION',p54_test.uid('a'),'30000000-0000-4000-8000-000000000001',p54_test.topic(),false);
create temp table p54_count as select count(*) n from realtime.messages;
select private.chat_notification_dispatch(p54_test.uid('cid'));
select p54_test.ok('OTHER_SESSIONS_ONLY',(select count(*) from realtime.messages)=(select n+2 from p54_count));
rollback to session_revoke;
savepoint session_expiry;
update auth.sessions set not_after=clock_timestamp()-interval '1 second' where id='30000000-0000-4000-8000-000000000001';
select p54_test.admission('EXPIRED_SESSION',p54_test.uid('a'),'30000000-0000-4000-8000-000000000001',p54_test.topic(),false);
rollback to session_expiry;
select 'P54_PASS_REVOCATION_AND_SESSION_ISOLATION';
select 'P54_STEP_ROLLBACK';
savepoint message_rollback;
select set_config('request.jwt.claims',p54_test.claims(p54_test.uid('a'),'30000000-0000-4000-8000-000000000001'),true) is not null;
set local role authenticated;
select public.send_message(p54_test.uid('cid'),'Disposable rolled-back notification',gen_random_uuid()) is not null;
reset role;
select p54_test.ok('HINT_INSIDE_TRANSACTION',(select count(*)=6 from realtime.messages));
rollback to message_rollback;
select p54_test.ok('NO_ROLLED_BACK_HINT',(select count(*)=3 from realtime.messages));
select p54_test.ok('NO_ROLLED_BACK_MESSAGE',(select count(*)=1 from private.messages where conversation_id=p54_test.uid('cid')));
select 'P54_PASS_TRANSACTION_ROLLBACK';
select 'P54_STEP_CONNECTION_AND_END';
select set_config('request.jwt.claims',p54_test.claims(p54_test.uid('a'),'30000000-0000-4000-8000-000000000001'),true) is not null;
set local role authenticated;
select public.set_conversation_decision(p54_test.uid('cid'),'keep',0,gen_random_uuid()) is not null;
reset role;
select set_config('request.jwt.claims',p54_test.claims(p54_test.uid('b'),'30000000-0000-4000-8000-000000000003'),true) is not null;
set local role authenticated;
select public.set_conversation_decision(p54_test.uid('cid'),'keep',0,gen_random_uuid()) is not null;
reset role;
update private.operational_test_scopes set clock_at=(select expires_at from private.daily_matches where conversation_id=p54_test.uid('cid'))+interval '1 second',elapsed=false
 where id=(select o.scope_id from private.operational_rounds o join private.daily_matches m on m.round_id=o.round_id where m.conversation_id=p54_test.uid('cid'));
select private.synthetic_finalize_one(id) from private.daily_matches where conversation_id=p54_test.uid('cid');
select p54_test.ok('CONNECTION_ELIGIBLE',private.chat_notification_eligible(p54_test.uid('cid'),p54_test.uid('a'),'30000000-0000-4000-8000-000000000001'));
set local role authenticated;
select public.end_conversation_connection(p54_test.uid('cid'),true,gen_random_uuid()) is not null;
reset role;
select p54_test.admission('ENDED_CONNECTION',p54_test.uid('a'),'30000000-0000-4000-8000-000000000001',p54_test.topic(),false);
create temp table p54_end_count as select count(*) n from realtime.messages;
select private.chat_notification_dispatch(p54_test.uid('cid'));
select p54_test.ok('END_NO_HINT',(select count(*) from realtime.messages)=(select n from p54_end_count));
select 'P54_PASS_CONNECTION_AND_END';
select p54_test.ok('PRODUCTION_SEALED',exists(select 1 from private.operational_boundary where singleton and not production_enabled));
select p54_test.ok('BETA_SEALED',exists(select 1 from private.beta_environment where singleton and not clean_initialized));
set constraints all immediate;
rollback;
select 'P54_SQL_TESTS_PASSED';
