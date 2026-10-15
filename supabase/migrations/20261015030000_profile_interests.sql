-- Phase 3.1.3C. Private curated interests; no existing-row backfill.
select pg_advisory_xact_lock(2101,1);
create function private.profile_interests_valid(ids text[]) returns boolean
language sql immutable set search_path='' as $$
 select ids is not null and cardinality(ids)<=8
 and (cardinality(ids)=0 or (array_ndims(ids)=1 and array_lower(ids,1)=1))
 and array_position(ids,null) is null
 and cardinality(ids)=(select count(distinct id) from unnest(ids) id)
 and ids <@ array['music','live_music','concerts','cinema','series','reading','podcasts','board_games','video_games','technology','puzzles','learning','travel','hiking','nature','gardening','camping','cycling','running','swimming','fitness','yoga','dancing','tennis','cooking','baking','coffee','food_discovery','photography','art','drawing','crafts','museums','theatre','volunteering','picnics']::text[]
$$;
create table private.profile_interests (
 user_id uuid primary key references auth.users(id) on delete cascade,
 selected_ids text[] not null check(private.profile_interests_valid(selected_ids)),
 catalog_version text not null default 'curated-interests-v1' check(catalog_version='curated-interests-v1'),
 revision bigint not null check(revision>=1),updated_at timestamptz not null default clock_timestamp()
);
alter table private.profile_interests enable row level security;
revoke all on private.profile_interests from public,anon,authenticated,service_role,matching_shadow_worker;
create trigger profile_interests_gate before insert or update or delete on private.profile_interests
 for each statement execute function private.matching_write_gate();
create function private.profile_interests_guard() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and new.user_id<>old.user_id then raise exception using errcode='42501',message='Owner is immutable.';end if;
 new.revision:=case when tg_op='INSERT' then 1 else old.revision+1 end;
 new.updated_at:=clock_timestamp();return new;
end$$;
create trigger profile_interests_guard before insert or update on private.profile_interests for each row execute function private.profile_interests_guard();
create function public.get_my_profile_interests() returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=private.matching_verified_user(); result jsonb;
begin
 perform private.lifecycle_gate();
 select jsonb_build_object('catalog_version',catalog_version,'ids',selected_ids,'revision',revision) into result
 from private.profile_interests where user_id=u;
 return coalesce(result,jsonb_build_object('catalog_version','curated-interests-v1','ids','[]'::jsonb,'revision',0));
end$$;
create function public.set_my_profile_interests(p_ids text[],p_expected_revision bigint) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=private.matching_verified_user(); prior private.profile_interests; canonical text[];
begin
 perform private.lifecycle_gate();
 if not private.profile_interests_valid(p_ids) or p_expected_revision is null or p_expected_revision<0 then
  raise exception using errcode='22023',message='Choose up to eight unique catalog interests.';
 end if;
 select coalesce(array_agg(id order by id),'{}'::text[]) into canonical from unnest(p_ids) id;
 select * into prior from private.profile_interests where user_id=u for update;
 if coalesce(prior.revision,0)<>p_expected_revision then
  if prior.revision=p_expected_revision+1 and prior.selected_ids=canonical then return public.get_my_profile_interests();end if;
  raise exception using errcode='40001',message='Interests changed. Reload before saving.';
 end if;
 if prior.selected_ids is distinct from canonical then
  insert into private.profile_interests(user_id,selected_ids,revision) values(u,canonical,1)
  on conflict(user_id) do update set selected_ids=excluded.selected_ids;
 end if;
 return public.get_my_profile_interests();
end$$;
revoke all on function private.profile_interests_valid(text[]),private.profile_interests_guard(),public.get_my_profile_interests(),public.set_my_profile_interests(text[],bigint)
 from public,anon,authenticated,service_role,matching_shadow_worker;
grant execute on function public.get_my_profile_interests(),public.set_my_profile_interests(text[],bigint) to authenticated;

create or replace function public.get_conversation_disclosure(p_conversation uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 u uuid:=private.matching_verified_user();m private.daily_matches;peer uuid;
 progress jsonb;level integer;fields jsonb:='{}'::jsonb;
 given_name text;dob date;biography text;t timestamptz;years integer;interests text[];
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
 -- Interests are private and selected from the curated catalog only.
 if level>=1 then
  select selected_ids into interests from private.profile_interests where user_id=peer;
  fields:=jsonb_build_object('interests',coalesce(interests,'{}'::text[]));
 end if;
 if level>=2 then
  select first_name,birth_date,case when level>=3 then bio else null end
  into given_name,dob,biography from public.profiles where id=peer;
 end if;
 -- Recheck server-authoritative expiry AFTER all subordinate reads. Profile,
 -- enrollment, safety, Block and lifecycle writes share the same global gate.
 t:=private.messaging_admission_time(m);
 if level>=2 then
  if dob is not null then years:=extract(year from age((t at time zone 'Europe/Bucharest')::date,dob))::integer;end if;
  fields:=fields||jsonb_strip_nulls(jsonb_build_object('first_name',nullif(btrim(given_name),''),
   'age',case when years>=18 then years else null end));
 end if;
 if level>=3 and nullif(btrim(biography),'') is not null then fields:=fields||jsonb_build_object('bio',biography);end if;
 return jsonb_build_object('authorized',true,'policy_version','automatic-profile-disclosure-v1',
  'unlocked_level',level,'disclosure_enabled',true,'fields',fields,'photo_access',false);
end$$;
