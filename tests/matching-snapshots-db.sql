begin;
create function pg_temp.assert_ok(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Assertion failed: %',label; end if; end $$;
create function pg_temp.reject(statement text,expected text) returns void language plpgsql as $$
begin begin execute statement; exception when others then
 if sqlstate=expected then return; end if; raise exception 'Expected %, got %: %',expected,sqlstate,sqlerrm;
end; raise exception 'Expected rejection %',expected; end $$;
-- Test-only clock definition, visible only in this transaction; rolled back.
-- Existing accounts are never edited or backdated. Only new synthetic fixtures use it.
select set_config('test.date',((clock_timestamp() at time zone 'Europe/Bucharest')::date+1)::text,true);
select set_config('test.clock',((current_setting('test.date')::date+time '19:50') at time zone 'Europe/Bucharest')::text,true);
create or replace function private.matching_history_now() returns timestamptz
language sql volatile set search_path='' as $$ select current_setting('test.clock')::timestamptz $$;
create temp table fixture_ids(label text primary key,id uuid not null default gen_random_uuid());
insert into fixture_ids(label) values('a'),('b'),('paused'),('restricted'),('never'),('late'),('block'),('pause_after'),('safety_after');
select set_config('test.a',(select id::text from fixture_ids where label='a'),true);
select set_config('test.b',(select id::text from fixture_ids where label='b'),true);
select set_config('test.terms',(select version from public.legal_documents where document_type='terms' and is_active),true);
insert into auth.users(id,email,email_confirmed_at,is_anonymous,raw_user_meta_data)
select id,id::text||'@snapshots-fixture.invalid',clock_timestamp(),false,
jsonb_build_object('birth_date','1990-01-01','age_confirmed',true,'terms_accepted',true,'terms_version',current_setting('test.terms')) from fixture_ids;
update public.profiles set first_name='Fixture',gender='non_binary',city='Test City',onboarding_completed_at=clock_timestamp() where id in(select id from fixture_ids);
insert into public.dating_preferences(user_id,preferred_genders,min_age,max_age,relationship_intention)
select id,array['non_binary'],20,40,'long_term' from fixture_ids;
-- Enroll only these NEW rollback-scoped fixtures through the real current notice
-- contract. Terms acceptance is not informed disclosure enrollment.
do $$ declare u uuid;n jsonb;begin
 for u in select id from fixture_ids loop
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  n:=public.get_profile_disclosure_notice();
  perform public.enroll_profile_disclosure(n->>'notice_version',(n->>'token')::uuid,0,gen_random_uuid(),true);
  execute 'reset role';
 end loop;
end $$;

do $$ declare u uuid; begin
 for u in select id from fixture_ids where label<>'never' loop
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  perform public.start_matching(0,gen_random_uuid(),'second-chances-v1');
  execute 'reset role';
 end loop;
end $$;
update private.matching_participation set enabled=false where user_id in(select id from fixture_ids where label in('paused','late'));
select private.matching_set_account_state((select id from fixture_ids where label='restricted'),1,clock_timestamp(),null,false);
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('test.a'),'role','authenticated')::text,true);
set local role authenticated;
select pg_temp.reject('select * from private.matching_input_versions','42501');
select pg_temp.reject('select * from private.matching_round_participants','42501');
select pg_temp.reject('select * from private.matching_round_consents','42501');
select pg_temp.reject('insert into private.matching_input_versions values(auth.uid(),999,now(),''{}'')','42501');
select pg_temp.reject('select private.matching_prepare_shadow(current_date,1)','42501');
select pg_temp.reject('select private.matching_history_now()','42501');
select pg_temp.reject('select public.set_matching_round_consent(current_setting(''test.date'')::date,0,true,21,45,false)','22023');
select pg_temp.reject('select public.set_matching_round_consent(current_setting(''test.date'')::date,0,true,17,45,false)','22023');
select pg_temp.reject('select public.set_matching_round_consent(current_setting(''test.date'')::date,0,true,18,121,false)','22023');
select pg_temp.reject('select public.set_matching_round_consent(current_setting(''test.date'')::date,0,true,18,null,false)','22023');
select pg_temp.assert_ok(public.set_matching_round_consent(current_setting('test.date')::date,0,true,18,50,true)->>'revision'='1','explicit one-round expansion');
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('test.b'),'role','authenticated')::text,true);
select pg_temp.assert_ok(public.get_matching_round_consent(current_setting('test.date')::date)->>'revision'='0','peer consent hidden');
select public.set_matching_round_consent(current_setting('test.date')::date,0,true,null,null,true);
reset role;
select set_config('test.a_version',(select version::text from private.matching_input_heads where user_id=current_setting('test.a')::uuid),true);
select set_config('test.b_version',(select version::text from private.matching_input_heads where user_id=current_setting('test.b')::uuid),true);
-- Row edits and history share the same rollback boundary.
savepoint source_rollback;
update public.dating_preferences set max_age=41 where user_id=current_setting('test.a')::uuid;
select pg_temp.assert_ok((select version>current_setting('test.a_version')::bigint from private.matching_input_heads where user_id=current_setting('test.a')::uuid),'matching edit versions immediately');
rollback to source_rollback;
select pg_temp.assert_ok((select max_age=40 from public.dating_preferences where user_id=current_setting('test.a')::uuid)
 and (select version=current_setting('test.a_version')::bigint from private.matching_input_heads where user_id=current_setting('test.a')::uuid),'rollback removes source and history');
select pg_temp.reject('update private.matching_input_versions set admitted_at=now() where user_id=current_setting(''test.a'')::uuid','42501');
select pg_temp.reject('delete from private.matching_input_versions where user_id=current_setting(''test.a'')::uuid','42501');
select pg_temp.reject('select private.matching_prepare_shadow(current_setting(''test.date'')::date,1)','22023');
-- At exact cutoff, a change is not admitted to this round, even if expansive.
select set_config('test.clock',((current_setting('test.date')::date+time '19:55') at time zone 'Europe/Bucharest')::text,true);
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('test.a'),'role','authenticated')::text,true);
set local role authenticated;
update public.dating_preferences set max_age=45 where user_id=auth.uid();
select pg_temp.reject('select public.set_matching_round_consent(current_setting(''test.date'')::date,1,true,18,50,true)','22023');
reset role;
update public.profiles set bio='Nonmatching update',city='Other City' where id=current_setting('test.b')::uuid;
select pg_temp.assert_ok((select version=current_setting('test.b_version')::bigint from private.matching_input_heads where user_id=current_setting('test.b')::uuid),'bio/city no spurious version');
update private.matching_participation set enabled=true,eligible_from_round_date=current_setting('test.date')::date+1 where user_id in(select id from fixture_ids where label='late');
select set_config('test.clock',((current_setting('test.date')::date+time '20:03') at time zone 'Europe/Bucharest')::text,true);
-- Missing versions fail the entire snapshot, not a partial eligible subset.
savepoint corrupted_history;
alter table private.matching_input_versions disable trigger matching_versions_immutable;
delete from private.matching_input_versions where user_id=current_setting('test.b')::uuid and version=1;
select pg_temp.reject('select private.matching_prepare_shadow(current_setting(''test.date'')::date,1)','22023');
select pg_temp.assert_ok(not exists(select 1 from private.matching_round_participants where round_id=(select id from private.matching_rounds where round_date=current_setting('test.date')::date)),'failed snapshot atomic');
rollback to corrupted_history;
select set_config('test.result',private.matching_prepare_shadow(current_setting('test.date')::date,1)::text,true);
select set_config('test.round',current_setting('test.result')::jsonb->>'round_id',true);
select pg_temp.assert_ok(private.matching_prepare_shadow(current_setting('test.date')::date,1)=current_setting('test.result')::jsonb,'duplicate attempt idempotent');
select pg_temp.reject('select private.matching_prepare_shadow(current_setting(''test.date'')::date,2)','40001');
select pg_temp.assert_ok((select input_version=current_setting('test.a_version')::bigint and min_age=18 and max_age=50 and intent_flexibility and withdrawal_reason='input_changed'
  from private.matching_round_participants where round_id=current_setting('test.round')::uuid and user_id=current_setting('test.a')::uuid),'late snapshot freezes pre-cutoff inputs and vetoes newer edit');
select pg_temp.assert_ok((select cutoff_eligible and withdrawn_at is null and intent_flexibility and max_age=40 and waiting_days is null and recent_assignments is null and outcome='pending'
  from private.matching_round_participants where round_id=current_setting('test.round')::uuid and user_id=current_setting('test.b')::uuid),'eligible snapshot has no invented fairness');
select pg_temp.assert_ok(not exists(select 1 from private.matching_round_participants p join fixture_ids f on p.user_id=f.id
 where p.round_id=current_setting('test.round')::uuid and f.label in('never','paused','restricted','late') and p.cutoff_eligible and p.withdrawn_at is null),'ineligible users excluded');
select pg_temp.reject('update private.matching_round_participants set age=99 where user_id=current_setting(''test.a'')::uuid','42501');
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('test.b'),'role','authenticated')::text,true);
set local role authenticated;
select public.set_matching_round_consent(current_setting('test.date')::date,1,false,null,null,false);
select pg_temp.assert_ok(public.get_matching_round_consent(current_setting('test.date')::date+1)->>'approved'='false','no renewal tomorrow');
reset role;
select pg_temp.assert_ok((select withdrawal_reason='consent_withdrawn' from private.matching_round_participants where round_id=current_setting('test.round')::uuid and user_id=current_setting('test.b')::uuid),'withdrawal immediately vetoes snapshot');
select pg_temp.assert_ok(private.matching_prepare_shadow(current_setting('test.date')::date,1)=current_setting('test.result')::jsonb,'retry never restores withdrawn participant');
-- Live Pause, Block and safety changes each invalidate a previously eligible row.
select set_config('request.jwt.claims',jsonb_build_object('sub',(select id from fixture_ids where label='block'),'role','authenticated')::text,true);
set local role authenticated;
select public.block_matching_user(current_setting('test.a')::uuid,1,gen_random_uuid());
reset role;
select set_config('request.jwt.claims',jsonb_build_object('sub',(select id from fixture_ids where label='pause_after'),'role','authenticated')::text,true);
set local role authenticated;
select public.pause_matching(1,gen_random_uuid());
reset role;
select private.matching_set_account_state((select id from fixture_ids where label='safety_after'),1,null,null,true);
select pg_temp.assert_ok((select count(*)=3 from private.matching_round_participants p join fixture_ids f on f.id=p.user_id
 where round_id=current_setting('test.round')::uuid and f.label in('block','pause_after','safety_after') and cutoff_eligible and withdrawal_reason='input_changed'),'all live vetoes invalidate prepared rows');
savepoint obsolete_snapshot;
update private.matching_rounds set input_generation=2 where id=current_setting('test.round')::uuid;
select pg_temp.reject('select private.matching_prepare_shadow(current_setting(''test.date'')::date,2)','22023');
rollback to obsolete_snapshot;
savepoint unsupported_lifecycle;
update private.matching_rounds set state='failed' where id=current_setting('test.round')::uuid;
select pg_temp.reject('select private.matching_prepare_shadow(current_setting(''test.date'')::date,1)','22023');
rollback to unsupported_lifecycle;
-- Unknown past history cannot be synthesized from present-day rows.
select pg_temp.reject('select private.matching_prepare_shadow(current_setting(''test.date'')::date-100,1)','22023');
set local role anon;
select pg_temp.reject('select public.get_matching_round_consent(current_date)','42501');
select pg_temp.reject('select * from private.matching_round_participants','42501');
reset role;
rollback;
