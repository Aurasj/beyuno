-- Only fully onboarded registrations consume production beta cohort capacity.
-- Existing admission rows are preserved; release qualification and baseline
-- seeding ignore accounts until onboarding is complete.

create or replace function private.beta_admit_new(u uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 perform private.lifecycle_gate();
 if not coalesce((select clean_initialized from private.beta_environment where singleton),false) then
  raise exception using errcode='42501';
 end if;
 if exists(select 1 from private.beta_admissions where user_id=u and scope_id is null) then return;end if;
 if not exists(
  select 1 from auth.users a
  join private.beta_account_origins o on o.user_id=a.id
  cross join private.beta_environment e
  join private.public_registration_records r on r.user_id=a.id
  where a.id=u and o.recorded_at>=e.initialized_at and e.singleton and e.clean_initialized
   and r.state='complete' and a.email_confirmed_at is not null and not a.is_anonymous
   and a.deleted_at is null and (a.banned_until is null or a.banned_until<=clock_timestamp())
 ) then
  raise exception using errcode='42501',message='New completed public account provenance unavailable';
 end if;
 -- A legally complete identity is not a cohort member until its profile is
 -- finalized. Preferences may be deliberately deferred; participation keeps
 -- its existing separate preference eligibility check.
 if not exists(
  select 1 from public.profiles p where p.id=u and p.onboarding_completed_at is not null
   and p.first_name is not null and p.birth_date is not null and p.gender is not null and p.city is not null
   and p.birth_date<=((clock_timestamp() at time zone 'Europe/Bucharest')::date-interval '18 years')::date
   and extract(year from age((clock_timestamp() at time zone 'Europe/Bucharest')::date,p.birth_date))<=120
 ) then return;end if;
 if exists(select 1 from private.match_participants where user_id=u)
  or exists(select 1 from private.published_assignments where u in(user_low,user_high))
  or exists(select 1 from private.connections where u in(user_low,user_high))
  or exists(select 1 from private.operational_baselines where user_id=u)
  or exists(select 1 from private.matching_shadow_scopes where u=any(fixture_users)) then
  raise exception using errcode='42501',message='New completed public account provenance unavailable';
 end if;
 insert into private.beta_admissions(user_id) values(u);
end$$;

-- The profile finalization trigger is already installed by the matching
-- foundation migration. It admits only completed profiles, then runs the
-- unchanged participation eligibility function. Preference writes continue
-- to retry participation through this same trigger.
create or replace function private.beta_setup_capture()
returns trigger language plpgsql security definer set search_path='' as $$
declare u uuid:=coalesce(to_jsonb(new)->>'user_id',to_jsonb(new)->>'id')::uuid;
begin
 if tg_table_name='profiles' and to_jsonb(new)->>'onboarding_completed_at' is not null then
  perform private.beta_admit_new(u);
 end if;
 perform private.beta_auto_participate(u);
 return null;
end$$;

-- Auth creation/confirmation never admits an unfinished profile. Keep the
-- existing participation callback, whose own eligibility contract is intact.
create or replace function private.beta_auth_capture()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform private.lifecycle_gate();
 if not exists(select 1 from private.beta_environment where singleton)
  or not exists(select 1 from private.operational_boundary where singleton) then
  raise exception using errcode='42501';
 end if;
 if tg_op='INSERT' then insert into private.beta_account_origins(user_id) values(new.id);end if;
 if new.email_confirmed_at is not null
  and coalesce((select clean_initialized from private.beta_environment where singleton),false)
  and exists(select 1 from private.public_registration_records where user_id=new.id and state='complete')
  and exists(select 1 from public.profiles p where p.id=new.id and p.onboarding_completed_at is not null) then
  perform private.beta_admit_new(new.id);
 end if;
 if exists(select 1 from private.public_registration_records where user_id=new.id and state='complete') then
  perform private.beta_auto_participate(new.id);
 end if;
 return null;
end$$;

-- Registration records and legal evidence are still completed atomically, but
-- admission/participation now starts only from the onboarding completion
-- trigger above, after profile fields have been finalized.
create or replace function public.complete_public_registration(
 p_birth_date date,p_terms_version text,p_terms_sha256 text,
 p_privacy_version text,p_privacy_sha256 text,p_age_confirmed boolean,
 p_terms_accepted boolean,p_privacy_acknowledged boolean,p_request_id uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 u uuid:=private.public_registration_actor();
 r private.public_registration_records;
 pol private.public_registration_policy;
 h text;
begin
 select * into strict r from private.public_registration_records where user_id=u for update;
 h:=private.worker_hash(jsonb_build_array(p_birth_date,p_terms_version,p_terms_sha256,p_privacy_version,p_privacy_sha256,p_age_confirmed,p_terms_accepted,p_privacy_acknowledged,p_request_id));
 if r.state='complete' then
  if r.provider<>'google' or r.request_id is distinct from p_request_id or r.request_hash is distinct from h then
   raise exception using errcode='22023',message='Registration request changed';
  end if;
  return jsonb_build_object('state','complete','recorded',true);
 end if;
 if r.state<>'pending' or r.provider<>'google' or r.pending_until<=clock_timestamp()
  or p_request_id is null or not private.public_registration_open(true)
  or not exists(select 1 from auth.identities i join auth.users a on a.id=i.user_id
   where i.user_id=u and i.provider='google' and i.identity_data->'email_verified'='true'::jsonb
    and lower(i.identity_data->>'email')=lower(a.email) and nullif(i.identity_data->>'sub','') is not null) then
  raise exception using errcode='42501',message='A verified Google registration is required';
 end if;
 perform private.public_registration_legal(p_birth_date,p_age_confirmed,p_terms_accepted,p_privacy_acknowledged,
  p_terms_version,p_terms_sha256,p_privacy_version,p_privacy_sha256);
 select * into strict pol from private.public_registration_policy where singleton;
 update private.public_registration_records set state='complete',completed_at=clock_timestamp(),request_id=p_request_id,
  request_hash=h,terms_document=pol.terms_document,privacy_document=pol.privacy_document,
  terms_sha256=pol.terms_sha256,privacy_sha256=pol.privacy_sha256 where user_id=u;
 insert into public.profiles(id,birth_date) values(u,p_birth_date);
 insert into public.legal_acceptances(user_id,document_id,document_type) values(u,pol.terms_document,'terms');
 insert into private.public_registration_events(action,user_id) values('completed',u);
 return jsonb_build_object('state','complete','recorded',true);
end$$;

-- Preserve previously recorded rows, but do not let incomplete legacy records
-- consume one of the bounded production release cohort slots.
create or replace function private.production_release_enabled()
returns boolean language sql volatile security definer set search_path='' as $$
 select coalesce((select true from private.production_round_permits p
  where p.round_date=(clock_timestamp() at time zone 'Europe/Bucharest')::date and p.revoked_at is null
   and clock_timestamp()<(p.round_date+time '22:00') at time zone 'Europe/Bucharest'
   and exists(select 1 from private.operational_boundary where singleton and not production_enabled)
   and exists(select 1 from private.beta_environment where singleton and clean_initialized)
   and p.cohort=array(
    select a.user_id from private.beta_admissions a join public.profiles pr on pr.id=a.user_id
    where a.scope_id is null and a.revoked_at is null and pr.onboarding_completed_at is not null
    order by a.user_id
   )),false)
$$;

create or replace function private.authorize_production_round(
 day date,users uuid[],approval uuid,evidence text,confirmation text
) returns void language plpgsql security definer set search_path='' as $$
declare cohort_value uuid[];t timestamptz;
begin
 perform private.beta_owner();perform private.lifecycle_gate();t:=clock_timestamp();
 if confirmation is distinct from 'owner-approved-invited-beta-round' or approval is null or evidence is null or evidence !~ '^[a-f0-9]{64}$'
  or day is null or users is null or cardinality(users) not between 2 and 32 or array_position(users,null) is not null
  or day not between (t at time zone 'Europe/Bucharest')::date and (t at time zone 'Europe/Bucharest')::date+1
  or t>=(day+time '19:55') at time zone 'Europe/Bucharest'
 then raise exception using errcode='22023',message='Bounded pre-cutoff owner approval required';end if;
 select array_agg(u order by u) into cohort_value from (select distinct unnest(users) as u) s;
 if cardinality(cohort_value)<>cardinality(users)
  or not exists(select 1 from private.operational_boundary where singleton and not production_enabled)
  or not exists(select 1 from private.beta_environment where singleton and clean_initialized)
  or cohort_value is distinct from array(
   select a.user_id from private.beta_admissions a join public.profiles pr on pr.id=a.user_id
   where a.scope_id is null and a.revoked_at is null and pr.onboarding_completed_at is not null
   order by a.user_id
  )
  or (select count(*) from auth.users u join private.beta_account_origins o on o.user_id=u.id
   cross join private.beta_environment e join public.profiles pr on pr.id=u.id
   where u.id=any(cohort_value) and o.recorded_at>=e.initialized_at and e.singleton and e.clean_initialized
    and pr.onboarding_completed_at is not null and u.email_confirmed_at is not null
    and not u.is_anonymous and u.deleted_at is null and (u.banned_until is null or u.banned_until<=t)
  )<>cardinality(cohort_value)
 then raise exception using errcode='42501',message='Exact completed cohort or clean provenance unavailable';end if;
 -- INSERT only: never reactivate or rewrite a prior date, even after revocation.
 insert into private.production_round_permits(round_date,approval_id,cohort,evidence_digest)
 values(day,approval,cohort_value,evidence);
end$$;

create or replace function private.beta_seed_round_baselines(rid uuid)
returns void language plpgsql security definer set search_path='' as $$
declare r private.matching_rounds;o private.operational_rounds;u uuid;
begin
 perform private.lifecycle_gate();perform private.operational_guard(rid);
 select * into r from private.matching_rounds where id=rid for update;
 select * into o from private.operational_rounds where round_id=rid for update;
 if o.mode<>'production' or not(select production_enabled from private.operational_boundary where singleton)
  or r.round_date<>(clock_timestamp() at time zone 'Europe/Bucharest')::date
  or clock_timestamp()<r.cutoff_at or clock_timestamp()>=r.stale_at then
  raise exception using errcode='42501',message='Enabled canonical cutoff required';
 end if;
 for u in
  select a.user_id from private.beta_admissions a
   join private.beta_account_origins b on b.user_id=a.user_id
   cross join private.beta_environment e join public.profiles pr on pr.id=a.user_id
  where a.scope_id is null and a.revoked_at is null and a.admitted_at<r.cutoff_at
   and b.recorded_at>=e.initialized_at and e.clean_initialized
   and pr.onboarding_completed_at is not null
   and not exists(select 1 from private.operational_baselines where user_id=a.user_id)
  order by a.user_id
 loop
  if exists(select 1 from private.published_assignments where u in(user_low,user_high))
   or exists(select 1 from private.match_participants where user_id=u)
   or exists(select 1 from private.connections where u in(user_low,user_high))
   or exists(select 1 from private.matching_shadow_scopes where u=any(fixture_users))
   or exists(select 1 from private.operational_outcomes where user_id=u)
   or exists(select 1 from private.matching_round_participants p join private.matching_rounds m on m.id=p.round_id where p.user_id=u and m.state='completed') then
   raise exception using errcode='42501',message='Empty initial history not proven';
  end if;
  insert into private.operational_baselines values(u,null,r.round_date,'verified_clean_beta_account');
  insert into private.operational_fairness_heads values(u,r.round_date-1,0,0);
 end loop;
end$$;
