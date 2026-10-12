begin;
create function pg_temp.assert_ok(ok boolean, label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Assertion failed: %',label; end if; end $$;
create function pg_temp.reject(statement text, expected text) returns void language plpgsql as $$
begin
  begin execute statement; exception when others then
    if sqlstate=expected then return; end if;
    raise exception 'Expected %, got %: %',expected,sqlstate,sqlerrm;
  end;
  raise exception 'Expected rejection: %',expected;
end $$;
select set_config('test.safety_user',gen_random_uuid()::text,true);
select set_config('test.terms',(select version from public.legal_documents where document_type='terms' and is_active),true);
insert into auth.users(id,email,email_confirmed_at,is_anonymous,raw_user_meta_data)
values(current_setting('test.safety_user')::uuid,current_setting('test.safety_user')||'@safety-fixture.invalid',clock_timestamp(),false,
  jsonb_build_object('birth_date','1990-01-01','age_confirmed',true,'terms_accepted',true,'terms_version',current_setting('test.terms'),
  'safety_excluded',true,'suspended_at','2000-01-01','revision',999,'enabled',true,'user_id',gen_random_uuid()));
select pg_temp.assert_ok((select revision=1 and suspended_at is null and deleting_at is null and not safety_excluded
  from private.matching_account_state where user_id=current_setting('test.safety_user')::uuid),'new account state is server-defined, ignores metadata');
select pg_temp.assert_ok((select birth_date='1990-01-01' and onboarding_completed_at is null from public.profiles where id=current_setting('test.safety_user')::uuid),'signup creates existing profile');
select pg_temp.assert_ok((select count(*)=1 from public.legal_acceptances where user_id=current_setting('test.safety_user')::uuid and document_type='terms'),'signup persists legal acceptance');
select pg_temp.assert_ok(not exists(select 1 from private.matching_participation where user_id=current_setting('test.safety_user')::uuid),'safety initialization does not enroll');
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('test.safety_user'),'role','authenticated')::text,true);
set local role authenticated;
select pg_temp.assert_ok(current_user='authenticated' and auth.uid()=current_setting('test.safety_user')::uuid,'actual caller role');
select pg_temp.reject('insert into private.matching_account_state(user_id,safety_excluded) values(auth.uid(),false)','42501');
select pg_temp.reject('update private.matching_account_state set safety_excluded=false where user_id=auth.uid()','42501');
select pg_temp.reject('delete from private.matching_account_state where user_id=auth.uid()','42501');
select pg_temp.reject('select private.matching_provision_approved_account(auth.uid())','42501');
select pg_temp.reject('select private.matching_set_account_state(auth.uid(),1,null,null,false)','42501');
select pg_temp.reject('select private.matching_initialize_new_user()','42501');
select pg_temp.reject('select public.start_matching(0,gen_random_uuid(),''second-chances-v1'')','22023');
update public.profiles set first_name='Safety Fixture',gender='non_binary',city='Test City' where id=auth.uid();
select public.complete_onboarding();
select pg_temp.reject('select public.start_matching(0,gen_random_uuid(),''second-chances-v1'')','22023');
insert into public.dating_preferences(user_id,preferred_genders,min_age,max_age,relationship_intention)
  values(auth.uid(),array['non_binary'],18,100,'figuring_out');
select pg_temp.assert_ok(public.get_matching_participation()->>'enabled'='false' and public.get_matching_participation()->>'allow_second_chances'='true','still disabled after onboarding/preferences');
select pg_temp.assert_ok(public.start_matching(0,gen_random_uuid(),'second-chances-v1')->>'revision'='1','eligible new account starts without admin provisioning');
select pg_temp.assert_ok(public.pause_matching(1,gen_random_uuid())->>'enabled'='false','pause');
select pg_temp.assert_ok(public.resume_matching(2,gen_random_uuid())->>'revision'='3','resume unchanged');
reset role;
-- Simulate one approved legacy fixture: remove only its new fixture safety row.
delete from private.matching_account_state where user_id=current_setting('test.safety_user')::uuid;
set local role authenticated;
select pg_temp.reject('select public.start_matching(3,gen_random_uuid(),''second-chances-v1'')','42501');
select pg_temp.reject('select public.resume_matching(3,gen_random_uuid())','42501');
reset role;
set local role service_role;
select pg_temp.assert_ok(private.matching_provision_approved_account(current_setting('test.safety_user')::uuid),'explicit approved missing fixture initialized');
select pg_temp.assert_ok(not private.matching_provision_approved_account(current_setting('test.safety_user')::uuid),'reconciliation idempotent');
reset role;
select pg_temp.assert_ok((select revision=1 from private.matching_account_state where user_id=current_setting('test.safety_user')::uuid),'retry does not increment safety revision');
-- Each restriction blocks BOTH operations; repeated provisioning cannot clear it.
do $$ declare kind integer; before_state jsonb; after_state jsonb; begin
  for kind in 1..3 loop
    perform private.matching_set_account_state(current_setting('test.safety_user')::uuid,kind,
      case when kind=1 then clock_timestamp() end,
      case when kind=2 then clock_timestamp() end,kind=3);
    select to_jsonb(s) into before_state from private.matching_account_state s where user_id=current_setting('test.safety_user')::uuid;
    perform pg_temp.assert_ok(not private.matching_provision_approved_account(current_setting('test.safety_user')::uuid),'existing restriction untouched');
    select to_jsonb(s) into after_state from private.matching_account_state s where user_id=current_setting('test.safety_user')::uuid;
    perform pg_temp.assert_ok(before_state=after_state,'entire safety row preserved');
    execute 'set local role authenticated';
    perform pg_temp.reject('select public.start_matching((public.get_matching_participation()->>''revision'')::bigint,gen_random_uuid(),''second-chances-v1'')','42501');
    perform pg_temp.reject('select public.resume_matching((public.get_matching_participation()->>''revision'')::bigint,gen_random_uuid())','42501');
    execute 'reset role';
  end loop;
end $$;
-- A client-controlled metadata update is never an administrative clearance.
update auth.users set raw_user_meta_data=raw_user_meta_data||'{"safety_excluded":false,"suspended_at":null,"deleting_at":null}'::jsonb where id=current_setting('test.safety_user')::uuid;
select pg_temp.assert_ok((select safety_excluded and revision=4 from private.matching_account_state where user_id=current_setting('test.safety_user')::uuid),'metadata cannot clear restriction');
set local role anon;
select pg_temp.reject('select private.matching_provision_approved_account(gen_random_uuid())','42501');
reset role;
-- Failed secure signup leaves no rows in any of the four linked tables.
do $$ declare u uuid; metadata jsonb; kind integer; rejected boolean; begin
  for kind in 1..3 loop
    u:=gen_random_uuid(); rejected:=false;
    metadata:=jsonb_build_object('birth_date','1990-01-01','age_confirmed',true,'terms_accepted',true,'terms_version',current_setting('test.terms'));
    if kind=1 then metadata:=metadata||jsonb_build_object('birth_date',(current_date-interval '17 years')::date); end if;
    if kind=2 then metadata:=metadata||'{"terms_accepted":false}'::jsonb; end if;
    if kind=3 then metadata:=metadata||'{"terms_version":"invalid-fixture-version"}'::jsonb; end if;
    begin
      insert into auth.users(id,email,is_anonymous,raw_user_meta_data) values(u,u::text||'@failed-safety.invalid',false,metadata);
    exception when raise_exception then rejected:=true;
    end;
    perform pg_temp.assert_ok(rejected,'invalid registration rejected');
    perform pg_temp.assert_ok(not exists(select 1 from auth.users where id=u)
      and not exists(select 1 from public.profiles where id=u)
      and not exists(select 1 from public.legal_acceptances where user_id=u)
      and not exists(select 1 from private.matching_account_state where user_id=u),'failed signup leaves no partial records');
  end loop;
end $$;
-- Force a provisioning failure AFTER the profile/legal trigger has run.
-- Transaction-only trigger on the private safety table; rolled back below.
create function pg_temp.reject_fixture_safety() returns trigger language plpgsql as $$
begin raise exception using errcode='23514',message='Deliberate fixture provisioning failure'; end $$;
create trigger safety_fixture_failure before insert on private.matching_account_state
for each row execute function pg_temp.reject_fixture_safety();
do $$ declare u uuid:=gen_random_uuid(); rejected boolean:=false; begin
  begin
    insert into auth.users(id,email,is_anonymous,raw_user_meta_data)
    values(u,u::text||'@failed-safety.invalid',false,jsonb_build_object('birth_date','1990-01-01','age_confirmed',true,'terms_accepted',true,'terms_version',current_setting('test.terms')));
  exception when check_violation then rejected:=true;
  end;
  perform pg_temp.assert_ok(rejected,'safety provisioning failure aborts signup');
  perform pg_temp.assert_ok(not exists(select 1 from auth.users where id=u)
    and not exists(select 1 from public.profiles where id=u)
    and not exists(select 1 from public.legal_acceptances where user_id=u)
    and not exists(select 1 from private.matching_account_state where user_id=u),'safety failure rolls back profile/legal/account too');
end $$;
rollback;
