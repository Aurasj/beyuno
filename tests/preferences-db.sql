-- Local-only, new synthetic accounts. Every fixture record rolls back.
begin;
create temporary table preference_fixture_ids(label text primary key,id uuid not null default gen_random_uuid());
insert into preference_fixture_ids(label) values('owner'),('other');
insert into auth.users(id,email,created_at,email_confirmed_at,is_anonymous,raw_user_meta_data)
select id,id::text||'@preferences-fixture.invalid',clock_timestamp(),clock_timestamp(),false,
 jsonb_build_object('birth_date','1990-01-01','age_confirmed',true,'terms_accepted',true,'terms_version',
  (select version from public.legal_documents where document_type='terms' and is_active))
from preference_fixture_ids;
select set_config('test.owner', (select id::text from preference_fixture_ids where label='owner'), true);
select set_config('test.other', (select id::text from preference_fixture_ids where label='other'), true);
create function pg_temp.assert_true(value boolean) returns void language plpgsql as $$
begin if value is distinct from true then raise exception 'Preference security assertion failed'; end if; end $$;
create function pg_temp.expect_error(statement text, expected text) returns void language plpgsql as $$
begin
  begin execute statement;
  exception when others then
    if sqlstate = any(string_to_array(expected, ',')) then return; end if;
    raise;
  end;
  raise exception 'Expected statement to fail';
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub', current_setting('test.owner'), true);
insert into public.dating_preferences(user_id, preferred_genders, min_age, max_age, relationship_intention)
values (auth.uid(), array['woman','non_binary','self_describe','prefer_not_to_say'], 18, 120, 'long_term');
select pg_temp.assert_true((select count(*) = 1 from public.dating_preferences));
select pg_temp.assert_true((select cardinality(preferred_genders) = 4 from public.dating_preferences));
update public.dating_preferences set relationship_intention = 'casual', min_age = 25 where user_id = auth.uid();
update public.dating_preferences set relationship_intention = 'figuring_out', max_age = 60 where user_id = auth.uid();
select pg_temp.assert_true((select min_age = 25 and max_age = 60 and relationship_intention = 'figuring_out' from public.dating_preferences));
select pg_temp.expect_error('update public.dating_preferences set preferred_genders = array[]::text[]', '23514');
select pg_temp.expect_error('update public.dating_preferences set preferred_genders = array[''woman'',''woman'']', '23514');
select pg_temp.expect_error('update public.dating_preferences set preferred_genders = array[''prefer_not_say'']', '23514');
select pg_temp.expect_error('update public.dating_preferences set preferred_genders = array[null]::text[]', '23514');
select pg_temp.expect_error('update public.dating_preferences set min_age = 17', '23514');
select pg_temp.expect_error('update public.dating_preferences set max_age = 121', '23514');
select pg_temp.expect_error('update public.dating_preferences set min_age = 70', '23514');
select pg_temp.expect_error('update public.dating_preferences set relationship_intention = ''other''', '23514');
select pg_temp.expect_error('update public.dating_preferences set relationship_intention = null', '23502');
select pg_temp.expect_error('update public.dating_preferences set user_id = current_setting(''test.other'')::uuid', '42501');
select pg_temp.expect_error('update public.dating_preferences set created_at = now(), updated_at = now()', '42501');
select pg_temp.expect_error('delete from public.dating_preferences', '42501');
select pg_temp.expect_error('insert into public.dating_preferences(user_id, preferred_genders, min_age, max_age, relationship_intention) values (auth.uid(), array[''man''],18,40,''casual'')', '23505');
select pg_temp.expect_error('insert into public.dating_preferences(user_id, preferred_genders, min_age, max_age, relationship_intention) values (current_setting(''test.other'')::uuid, array[''man''],18,40,''casual'')', '42501');
select set_config('request.jwt.claim.sub', current_setting('test.other'), true);
select pg_temp.assert_true((select count(*) = 0 from public.dating_preferences));
with changed as (update public.dating_preferences set min_age = 30 where user_id = current_setting('test.owner')::uuid returning *)
select pg_temp.assert_true((select count(*) = 0 from changed));
insert into public.dating_preferences(user_id, preferred_genders, min_age, max_age, relationship_intention)
values (auth.uid(), array['man'], 18, 40, 'casual');
select pg_temp.assert_true((select count(*) = 1 from public.dating_preferences));
reset role;
set local role anon;
select pg_temp.expect_error('select * from public.dating_preferences', '42501');
select pg_temp.expect_error('update public.dating_preferences set min_age = 18', '42501');
select pg_temp.expect_error('insert into public.dating_preferences(user_id, preferred_genders, min_age, max_age, relationship_intention) values (current_setting(''test.owner'')::uuid, array[''man''],18,40,''casual'')', '42501');
rollback;
