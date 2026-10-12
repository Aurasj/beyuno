-- New, transaction-scoped synthetic accounts only. Any failure disconnects/rolls back.
begin;
set local timezone='UTC';
create function pg_temp.assert_ok(ok boolean, label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Assertion failed: %', label; end if; end $$;
create function pg_temp.reject(statement text, expected text) returns void language plpgsql as $$
begin
  begin execute statement; exception when others then
    if sqlstate=expected then return; end if;
    raise exception 'Expected %, got %: %', expected,sqlstate,sqlerrm;
  end;
  raise exception 'Expected rejection % for %',expected,statement;
end $$;
create temp table fixture_ids (label text primary key, id uuid not null default gen_random_uuid());
insert into fixture_ids(label) values ('a'),('b'),('unconfirmed');
select set_config('test.a',(select id::text from fixture_ids where label='a'),true);
select set_config('test.b',(select id::text from fixture_ids where label='b'),true);
select set_config('test.unconfirmed',(select id::text from fixture_ids where label='unconfirmed'),true);
insert into auth.users(id,email,email_confirmed_at,is_anonymous,raw_user_meta_data)
select id,id::text||'@matching-fixture.invalid',case when label<>'unconfirmed' then clock_timestamp() end,false,
  jsonb_build_object('birth_date','1990-01-01','age_confirmed',true,'terms_accepted',true,'terms_version',
  (select version from public.legal_documents where document_type='terms' and is_active)) from fixture_ids;
select pg_temp.assert_ok((select count(*)=3 from public.legal_acceptances where user_id in(select id from fixture_ids)), 'signup trigger records legal consent');
select pg_temp.assert_ok(not exists(select 1 from private.matching_participation where user_id in(select id from fixture_ids)), 'signup does not enroll');
-- Phase 2.1.1 initializes new accounts. Remove ONLY these two new fixture rows
-- to retain the original missing-state fail-closed and trusted-setter tests.
delete from private.matching_account_state where user_id in (
  select id from fixture_ids where label in ('a','b')
);
select pg_temp.assert_ok((select count(*)=7 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='private' and c.relrowsecurity and c.relname in('matching_participation','matching_account_state','user_blocks','matching_rounds','matching_operations','matching_events','operation_receipts')), 'all seven tables RLS');
select pg_temp.assert_ok(not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace cross join (values('anon'),('authenticated'),('service_role')) r(role) where n.nspname='private' and c.relkind='r' and c.relname in('matching_participation','matching_account_state','user_blocks','matching_rounds','matching_operations','matching_events','operation_receipts') and (has_table_privilege(r.role,c.oid,'SELECT') or has_table_privilege(r.role,c.oid,'INSERT') or has_table_privilege(r.role,c.oid,'UPDATE') or has_table_privilege(r.role,c.oid,'DELETE'))), 'no direct table grants');
select pg_temp.assert_ok(private.matching_next_round('2026-01-15 17:54:59Z')='2026-01-15' and private.matching_next_round('2026-01-15 17:55:00Z')='2026-01-16' and private.matching_next_round('2026-07-15 16:55:00Z')='2026-07-16','exact winter/summer cutoff');
select pg_temp.assert_ok((select cutoff_at='2026-03-29 16:55Z' and planned_publish_at='2026-03-29 17:00Z' and stale_at='2026-03-29 19:00Z' from private.matching_round_times('2026-03-29')),'spring DST');
select pg_temp.assert_ok((select cutoff_at='2026-10-25 17:55Z' and planned_publish_at='2026-10-25 18:00Z' and stale_at='2026-10-25 20:00Z' from private.matching_round_times('2026-10-25')),'autumn DST');
set local role anon;
select pg_temp.reject('select public.get_matching_participation()','42501');
reset role;
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('test.a'),'role','authenticated')::text,true);
set local role authenticated;
select pg_temp.assert_ok(public.get_matching_participation()->>'enabled'='false' and public.get_matching_participation()->>'allow_second_chances'='true','safe absent defaults');
select pg_temp.reject('select * from private.matching_participation','42501');
select pg_temp.reject('select private.matching_set_account_state(auth.uid(),0,null,null,false)','42501');
select pg_temp.reject('insert into private.matching_rounds(round_date) values(current_date)','42501');
select pg_temp.reject('update private.matching_rounds set state=''published''','42501');
select pg_temp.reject('select public.start_matching(0,gen_random_uuid(),''second-chances-v1'')','42501');
select pg_temp.assert_ok(public.set_matching_second_chances(false,0,gen_random_uuid(),'second-chances-v1')->>'enabled'='false','second chances does not enroll');
reset role;
set local role service_role;
select private.matching_set_account_state(current_setting('test.a')::uuid,0,null,null,false);
select private.matching_set_account_state(current_setting('test.b')::uuid,0,null,null,false);
reset role;
set local role authenticated;
select pg_temp.reject('select public.start_matching(1,gen_random_uuid(),''second-chances-v1'')','22023');
update public.profiles set first_name='Fixture',gender='non_binary',city='Test City',bio='Test' where id=auth.uid();
select public.complete_onboarding();
select pg_temp.reject('select public.start_matching(1,gen_random_uuid(),''second-chances-v1'')','40001');
select pg_temp.reject('select public.start_matching((public.get_matching_participation()->>''revision'')::bigint,gen_random_uuid(),''second-chances-v1'')','22023');
insert into public.dating_preferences(user_id,preferred_genders,min_age,max_age,relationship_intention) values(auth.uid(),array['non_binary'],18,100,'figuring_out');
select pg_temp.assert_ok(public.get_matching_participation()->>'enabled'='false','onboarding/preferences do not enroll');
select pg_temp.reject('select public.resume_matching((public.get_matching_participation()->>''revision'')::bigint,gen_random_uuid())','22023');
select pg_temp.reject('select public.start_matching((public.get_matching_participation()->>''revision'')::bigint,gen_random_uuid(),''obsolete'')','22023');
select set_config('test.rev',public.get_matching_participation()->>'revision',true);
select set_config('test.key',gen_random_uuid()::text,true);
select set_config('test.started',public.start_matching(current_setting('test.rev')::bigint,current_setting('test.key')::uuid,'second-chances-v1')::text,true);
select pg_temp.assert_ok(current_setting('test.started')::jsonb->>'enabled'='true','explicit start');
select pg_temp.assert_ok(public.start_matching(current_setting('test.rev')::bigint,current_setting('test.key')::uuid,'second-chances-v1')=current_setting('test.started')::jsonb,'identical retry');
select pg_temp.reject('select public.start_matching(current_setting(''test.rev'')::bigint+1,current_setting(''test.key'')::uuid,''second-chances-v1'')','22023');
select pg_temp.assert_ok(public.pause_matching((public.get_matching_participation()->>'revision')::bigint,gen_random_uuid())->>'enabled'='false','pause');
select pg_temp.reject('select public.resume_matching((current_setting(''test.started'')::jsonb->>''revision'')::bigint,gen_random_uuid())','40001');
select public.start_matching(current_setting('test.rev')::bigint,current_setting('test.key')::uuid,'second-chances-v1');
select pg_temp.assert_ok(public.get_matching_participation()->>'enabled'='false','old successful receipt cannot reverse later pause');
select pg_temp.assert_ok(public.resume_matching((public.get_matching_participation()->>'revision')::bigint,gen_random_uuid())->>'enabled'='true','resume');
select set_config('test.rev',public.get_matching_participation()->>'revision',true);
update public.profiles set bio='Changed biography' where id=auth.uid();
select pg_temp.assert_ok(public.get_matching_participation()->>'revision'=current_setting('test.rev'),'bio does not invalidate');
update public.dating_preferences set max_age=99 where user_id=auth.uid();
select pg_temp.assert_ok((public.get_matching_participation()->>'revision')::bigint=current_setting('test.rev')::bigint+1,'compatibility revision changes');
select pg_temp.reject('select public.block_matching_user(auth.uid(),(public.get_matching_participation()->>''revision'')::bigint,gen_random_uuid())','22023');
select pg_temp.reject('select public.block_matching_user(gen_random_uuid(),(public.get_matching_participation()->>''revision'')::bigint,gen_random_uuid())','22023');
select set_config('test.block_rev',public.get_matching_participation()->>'revision',true);
select set_config('test.block_key',gen_random_uuid()::text,true);
select public.block_matching_user(current_setting('test.b')::uuid,current_setting('test.block_rev')::bigint,current_setting('test.block_key')::uuid);
select public.block_matching_user(current_setting('test.b')::uuid,current_setting('test.block_rev')::bigint,current_setting('test.block_key')::uuid);
select pg_temp.assert_ok((select count(*)=1 from public.get_matching_blocks()),'own duplicate block idempotent');
select pg_temp.assert_ok((select count(*)=0 from public.profiles where id=current_setting('test.b')::uuid),'other profile hidden');
select pg_temp.assert_ok((select count(*)=0 from public.dating_preferences where user_id=current_setting('test.b')::uuid),'other preferences hidden');
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('test.b'),'role','authenticated')::text,true);
select pg_temp.assert_ok((select count(*)=0 from public.get_matching_blocks()),'blocked person cannot list incoming block');
select public.unblock_matching_user(current_setting('test.a')::uuid,0,gen_random_uuid());
reset role;
select pg_temp.assert_ok((select active from private.user_blocks where blocker_id=current_setting('test.a')::uuid and blocked_id=current_setting('test.b')::uuid),'cannot unblock on behalf of another');
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('test.a'),'role','authenticated')::text,true);
set local role authenticated;
select public.unblock_matching_user(current_setting('test.b')::uuid,(public.get_matching_participation()->>'revision')::bigint,gen_random_uuid());
select pg_temp.assert_ok((select count(*)=0 from public.get_matching_blocks()),'own unblock');
reset role;
select private.matching_set_account_state(current_setting('test.a')::uuid,1,clock_timestamp(),null,false);
set local role authenticated;
select pg_temp.assert_ok(public.get_matching_participation()->>'enabled'='false','suspension pauses');
select pg_temp.reject('select public.resume_matching((public.get_matching_participation()->>''revision'')::bigint,gen_random_uuid())','42501');
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('test.unconfirmed'),'role','authenticated')::text,true);
select pg_temp.reject('select public.get_matching_participation()','42501');
reset role;
-- Constraint attempts run in exception subtransactions and cannot persist.
insert into private.matching_rounds(round_date) values('2040-01-01');
select set_config('test.round',(select id::text from private.matching_rounds where round_date='2040-01-01'),true);
select pg_temp.reject('insert into private.matching_rounds(round_date) values(''2040-01-01'')','23505');
select pg_temp.reject('insert into private.matching_rounds(round_date,state) values(''2040-01-02'',''unknown'')','23514');
select pg_temp.reject('insert into private.matching_rounds(round_date,eligible_count) values(''2040-01-02'',-1)','23514');
select pg_temp.reject('insert into private.matching_rounds(round_date,published_at) values(''2040-01-02'',''2040-01-02 17:59Z'')','23514');
select pg_temp.reject('insert into private.matching_operations(round_id,stage,generation) values(current_setting(''test.round'')::uuid,''solve'',0)','23514');
select pg_temp.reject('insert into private.matching_operations(round_id,stage,generation,fencing_token) values(current_setting(''test.round'')::uuid,''solve'',1,-1)','23514');
select pg_temp.reject('insert into private.matching_participation(user_id) values(gen_random_uuid())','23503');
set local role service_role;
select private.matching_append_event(current_setting('test.round')::uuid,null,'solve','started',0,null);
select pg_temp.reject('select private.matching_append_event(current_setting(''test.round'')::uuid,null,''solve'',''failed'',0,''secret payload'')','23514');
reset role;
select pg_temp.assert_ok((select count(*)=1 from private.matching_events where round_id=current_setting('test.round')::uuid),'typed event writer');
-- Explicit no-op Pause must fence an already pending Start, too.
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('test.b'),'role','authenticated')::text,true);
set local role authenticated;
select pg_temp.assert_ok(public.pause_matching(0,gen_random_uuid())->>'revision'='1','disabled Pause advances revision');
select pg_temp.reject('select public.start_matching(0,gen_random_uuid(),''second-chances-v1'')','40001');
reset role;
-- Existing hook behavior and its restricted execution grant are preserved.
select set_config('test.terms',(select version from public.legal_documents where document_type='terms' and is_active),true);
select pg_temp.assert_ok(has_function_privilege('supabase_auth_admin','private.check_signup_age(jsonb)','EXECUTE') and not has_function_privilege('authenticated','private.check_signup_age(jsonb)','EXECUTE'),'hook-only grant');
select pg_temp.assert_ok(private.check_signup_age(jsonb_build_object('user',jsonb_build_object('user_metadata',jsonb_build_object('birth_date','1990-01-01','age_confirmed',true,'terms_accepted',true,'terms_version',current_setting('test.terms')))))='{}'::jsonb,'existing signup hook valid consent');
select pg_temp.assert_ok(private.check_signup_age(jsonb_build_object('user',jsonb_build_object('user_metadata',jsonb_build_object('birth_date','1990-01-01','age_confirmed',true,'terms_accepted',false,'terms_version',current_setting('test.terms'))))) ? 'error','existing signup hook rejects missing consent');
reset role;
-- A deliberately malformed fixture profile proves Start checks authoritative age.
-- Delete/reinsert only the new fixture profile, never any pre-existing account.
delete from public.profiles where id=current_setting('test.b')::uuid;
insert into public.profiles(id,first_name,birth_date,gender,city,onboarding_completed_at)
values(current_setting('test.b')::uuid,'Fixture',current_date-interval '17 years','man','Test City',clock_timestamp());
insert into public.dating_preferences(user_id,preferred_genders,min_age,max_age,relationship_intention)
values(current_setting('test.b')::uuid,array['woman'],18,100,'casual');
set local role authenticated;
select pg_temp.reject('select public.start_matching((public.get_matching_participation()->>''revision'')::bigint,gen_random_uuid(),''second-chances-v1'')','22023');
reset role;
select private.matching_set_account_state(current_setting('test.a')::uuid,2,null,clock_timestamp(),false);
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('test.a'),'role','authenticated')::text,true);
set local role authenticated;
select pg_temp.reject('select public.start_matching((public.get_matching_participation()->>''revision'')::bigint,gen_random_uuid(),''second-chances-v1'')','42501');
reset role;
select private.matching_set_account_state(current_setting('test.a')::uuid,3,null,null,true);
set local role authenticated;
select pg_temp.reject('select public.start_matching((public.get_matching_participation()->>''revision'')::bigint,gen_random_uuid(),''second-chances-v1'')','42501');
reset role;
select pg_temp.assert_ok(private.matching_next_round('2026-01-15 22:00Z')='2026-01-16','after cutoff');
rollback;
