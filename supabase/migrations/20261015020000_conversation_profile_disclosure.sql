-- Phase 3.1.3A: allowlisted automatic disclosure, synthetic enrollment only.
-- No legacy enrollment, profile changes, matching activation or threshold changes.
select pg_advisory_xact_lock(2101,1);

create table private.profile_disclosure_enrollments (
 user_id uuid primary key references auth.users(id) on delete restrict,
 policy_version text not null check(policy_version='automatic-profile-disclosure-v1'),
 fixture_round uuid not null references private.matching_rounds(id) on delete restrict,
 accepted_at timestamptz not null,
 revoked_at timestamptz,
 revision bigint not null check(revision>=1),
 check(revoked_at is null or revoked_at>=accepted_at)
);
create index profile_disclosure_fixture on private.profile_disclosure_enrollments(fixture_round);
alter table private.profile_disclosure_enrollments enable row level security;
revoke all on private.profile_disclosure_enrollments from public,anon,authenticated,service_role,matching_shadow_worker;
comment on table private.profile_disclosure_enrollments is
 'Deny by default. Only new registered synthetic fixtures can enroll in this phase. Not evidence of real-user informed consent. Future reviewed affirmative onboarding is required.';

create function private.profile_disclosure_enrollment_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare rid uuid; uid uuid;
begin
 perform private.lifecycle_gate();
 if tg_op='UPDATE' then
  if row(new.user_id,new.policy_version,new.fixture_round,new.accepted_at) is distinct from
     row(old.user_id,old.policy_version,old.fixture_round,old.accepted_at)
     or old.revoked_at is not null or new.revoked_at is null then
   raise exception using errcode='42501',message='Enrollment cannot be reinstated.';
  end if;
  new.revoked_at:=clock_timestamp();new.revision:=old.revision+1;
  return new;
 end if;
 if session_user<>'postgres' or current_setting('role')<>'none' then
  raise exception using errcode='42501',message='Trusted synthetic enrollment required.';
 end if;
 if tg_op='DELETE' then rid:=old.fixture_round;uid:=old.user_id;
 else rid:=new.fixture_round;uid:=new.user_id;end if;
 perform private.synthetic_publication_provenance(rid);
 if not exists(select 1 from private.matching_shadow_scopes where round_id=rid and uid=any(fixture_users)) then
  raise exception using errcode='42501',message='Trusted synthetic enrollment required.';
 end if;
 if tg_op='DELETE' then return old;end if;
 new.accepted_at:=clock_timestamp();new.revoked_at:=null;new.revision:=1;
 return new;
end$$;
-- Statement gate precedes tuple locks; every mutation follows the existing order.
create trigger profile_disclosure_gate before insert or update or delete on private.profile_disclosure_enrollments
 for each statement execute function private.matching_write_gate();
create trigger profile_disclosure_guard before insert or update or delete on private.profile_disclosure_enrollments
 for each row execute function private.profile_disclosure_enrollment_guard();

create function private.profile_disclosure_enroll_fixture(rid uuid,uid uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if session_user<>'postgres' or current_setting('role')<>'none' then
  raise exception using errcode='42501',message='Trusted synthetic enrollment required.';
 end if;
 perform private.lifecycle_gate();perform private.synthetic_publication_provenance(rid);
 if not exists(select 1 from private.matching_shadow_scopes where round_id=rid and uid=any(fixture_users)) then
  raise exception using errcode='42501',message='Trusted synthetic enrollment required.';
 end if;
 -- Replays never clear revocation or change the original evidence.
 insert into private.profile_disclosure_enrollments(user_id,policy_version,fixture_round,accepted_at,revision)
 values(uid,'automatic-profile-disclosure-v1',rid,clock_timestamp(),1) on conflict(user_id) do nothing;
end$$;

create function private.profile_disclosure_cleanup_fixture(rid uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if session_user<>'postgres' or current_setting('role')<>'none' then
  raise exception using errcode='42501',message='Trusted synthetic cleanup required.';
 end if;
 perform private.lifecycle_gate();
 -- Older fixture types have no enrollment and need no new provenance permission.
 if not exists(select 1 from private.profile_disclosure_enrollments where fixture_round=rid) then return;end if;
 perform private.synthetic_publication_provenance(rid);
 delete from private.profile_disclosure_enrollments e using private.matching_shadow_scopes s
 where s.round_id=rid and e.fixture_round=rid and e.user_id=any(s.fixture_users);
 if exists(select 1 from private.profile_disclosure_enrollments where fixture_round=rid) then
  raise exception using errcode='42501',message='Fixture scope mismatch.';
 end if;
end$$;

-- Own opt-out only. No client enrollment/reenrollment or arbitrary-user parameter.
-- Pause affects future matching, not previously delivered data. Revocation denies
-- future disclosure in BOTH directions; it does not erase messages or memories.
create function public.revoke_profile_disclosure_enrollment() returns void
language plpgsql security definer set search_path='' as $$
declare u uuid:=private.matching_verified_user();
begin
 perform private.lifecycle_gate();
 update private.profile_disclosure_enrollments set revoked_at=clock_timestamp()
 where user_id=u and revoked_at is null;
end$$;

create or replace function public.get_conversation_disclosure(p_conversation uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 u uuid:=private.matching_verified_user();m private.daily_matches;peer uuid;
 progress jsonb;level integer;fields jsonb:='{}'::jsonb;
 given_name text;dob date;biography text;t timestamptz;years integer;
begin
 perform private.lifecycle_gate();m:=private.messaging_authorize(p_conversation,u);
 peer:=case when u=m.user_low then m.user_high else m.user_low end;
 if (select count(*) from private.profile_disclosure_enrollments
     where user_id in(u,peer) and fixture_round=m.round_id
     and policy_version='automatic-profile-disclosure-v1' and revoked_at is null)<>2 then
  raise exception using errcode='42501',message='Relationship unavailable.';
 end if;
 progress:=public.get_conversation_reveal_progress(p_conversation);
 level:=(progress->>'unlocked_level')::integer;
 -- An explicit projection, independent of future columns added to profiles.
 -- No interests/hobbies exist today. Level 1 therefore has an empty projection.
 if level>=2 then
  select first_name,birth_date,case when level>=3 then bio else null end
  into given_name,dob,biography from public.profiles where id=peer;
 end if;
 -- Recheck server-authoritative expiry AFTER all subordinate reads. Profile,
 -- enrollment, safety, Block and lifecycle writes share the same global gate.
 t:=private.messaging_admission_time(m);
 if level>=2 then
  if dob is not null then years:=extract(year from age((t at time zone 'Europe/Bucharest')::date,dob))::integer;end if;
  fields:=jsonb_strip_nulls(jsonb_build_object('first_name',nullif(btrim(given_name),''),
   'age',case when years>=18 then years else null end));
 end if;
 if level>=3 and nullif(btrim(biography),'') is not null then fields:=fields||jsonb_build_object('bio',biography);end if;
 return jsonb_build_object('authorized',true,'policy_version','automatic-profile-disclosure-v1',
  'unlocked_level',level,'disclosure_enabled',true,'fields',fields,'photo_access',false);
end$$;

revoke all on function private.profile_disclosure_enrollment_guard(),
 private.profile_disclosure_enroll_fixture(uuid,uuid),private.profile_disclosure_cleanup_fixture(uuid),
 public.revoke_profile_disclosure_enrollment(),public.get_conversation_disclosure(uuid)
 from public,anon,authenticated,service_role,matching_shadow_worker;
grant execute on function public.get_conversation_disclosure(uuid),public.revoke_profile_disclosure_enrollment() to authenticated;
