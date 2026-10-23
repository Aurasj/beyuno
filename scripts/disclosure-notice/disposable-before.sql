-- ONLY the fresh disposable cluster, after all eight P52 categories pass.
-- These additional fixtures are unrelated to any live identity.
begin;
create schema p53_test;
grant usage on schema p53_test to authenticated;
create function p53_test.ok(label text,value boolean) returns void language plpgsql as $$begin
 if value is distinct from true then raise exception 'P53_ASSERT_%',label;end if;end$$;
create function p53_test.actor(u uuid) returns void language plpgsql as $$begin
 perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated','session_id',
 (select id from auth.sessions where user_id=u order by id limit 1),'amr',jsonb_build_array(jsonb_build_object('method','password','timestamp',extract(epoch from clock_timestamp())::bigint)))::text,true);
end$$;
revoke all on function p53_test.actor(uuid) from public;
insert into auth.users(id,email,aud,role,created_at,updated_at,email_confirmed_at,is_anonymous,raw_app_meta_data,raw_user_meta_data)
select id,id::text||'@notice53.invalid','authenticated','authenticated',clock_timestamp(),clock_timestamp(),clock_timestamp(),false,'{}'::jsonb,
 jsonb_build_object('birth_date','1990-01-01','age_confirmed',true,'terms_accepted',true,'terms_version','dev-0.1')
from unnest(array['10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000004']::uuid[]) id;
update public.profiles set first_name='Disposable',gender='woman',city='Fictional city',bio='Disposable notice fixture',onboarding_completed_at=clock_timestamp()
 where id in('10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000004');
insert into auth.sessions(id,user_id,created_at,updated_at)
select gen_random_uuid(),id,clock_timestamp(),clock_timestamp() from auth.users where id in('10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000004');
select p53_test.actor('10000000-0000-4000-8000-000000000002');
set local role authenticated;
do $$declare n jsonb;begin n:=public.get_profile_disclosure_notice();
 perform public.enroll_profile_disclosure(n->>'notice_version',(n->>'token')::uuid,0,gen_random_uuid(),true);end$$;
reset role;
select p53_test.actor('10000000-0000-4000-8000-000000000003');
set local role authenticated;
do $$declare n jsonb;begin n:=public.get_profile_disclosure_notice();
 perform public.enroll_profile_disclosure(n->>'notice_version',(n->>'token')::uuid,0,gen_random_uuid(),true);
 perform set_config('p53.cutoff',clock_timestamp()::text,true);
 perform public.revoke_profile_disclosure_enrollment();end$$;
reset role;
-- An unused old token must not be promoted to v2.
select p53_test.actor('10000000-0000-4000-8000-000000000004');
set local role authenticated;
select public.get_profile_disclosure_notice() is not null;
reset role;
create table p53_test.evidence as select
 current_setting('p53.cutoff')::timestamptz cutoff,
 (select jsonb_agg(to_jsonb(e) order by user_id) from private.profile_disclosure_enrollments e) enrollments,
 (select jsonb_agg(to_jsonb(e) order by user_id,revision) from private.disclosure_enrollment_events e) events,
 (select jsonb_agg(to_jsonb(e) order by user_id,request_id) from private.disclosure_enrollment_receipts e) receipts,
 (select jsonb_agg(jsonb_build_array(id,private.profile_disclosure_active(id),private.disclosure_revision_at(id,'infinity'),private.disclosure_revision_at(id,current_setting('p53.cutoff')::timestamptz),private.disclosure_profile_eligible(id)) order by id) from auth.users) eligibility,
 (select id from private.disclosure_notice_sessions where user_id='10000000-0000-4000-8000-000000000004' and used_at is null) old_token;
select p53_test.ok('V1_ACTIVE',private.profile_disclosure_active('10000000-0000-4000-8000-000000000002'));
select p53_test.ok('PRE_WITHDRAWAL_CUTOFF',private.disclosure_revision_at('10000000-0000-4000-8000-000000000003',(select cutoff from p53_test.evidence))=1);
select p53_test.ok('V1_REVOKED',not private.profile_disclosure_active('10000000-0000-4000-8000-000000000003'));
commit;
select 'P53_V1_FIXTURES_READY';
