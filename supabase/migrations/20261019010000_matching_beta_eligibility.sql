-- Phase 4.1. Forward-only; no existing user, baseline, or historical input is updated.
select pg_advisory_xact_lock(2101,1);
create table private.beta_environment (
 singleton boolean primary key default true check(singleton),
 clean_initialized boolean not null default false,
 initialized_at timestamptz,
 check(clean_initialized=(initialized_at is not null))
);
insert into private.beta_environment(singleton) values(true);
create table private.beta_account_origins (
 user_id uuid primary key references auth.users(id) on delete cascade,
 recorded_at timestamptz not null default clock_timestamp()
);
create table private.beta_invitations (
 email_digest text primary key check(email_digest ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz not null
);
create table private.beta_admissions (
 user_id uuid primary key references private.beta_account_origins(user_id) on delete restrict,
 scope_id uuid references private.operational_test_scopes(id) on delete restrict,
 admitted_at timestamptz not null default clock_timestamp(),
 revoked_at timestamptz,
 revision bigint not null default 1 check(revision>0)
);
create index beta_admissions_current on private.beta_admissions(user_id) where revoked_at is null;
alter table private.operational_baselines alter column scope_id drop not null;
alter table private.operational_baselines drop constraint operational_baselines_origin_check;
alter table private.operational_baselines add constraint operational_baselines_provenance check(
 (origin='verified_new_test_account' and scope_id is not null) or (origin='verified_clean_beta_account' and scope_id is null));
alter table private.operational_baselines add constraint operational_baselines_beta_origin
 foreign key(user_id) references auth.users(id) on delete restrict;
alter table private.operational_inputs add column admission_revision bigint not null default 0;

create function private.beta_owner() returns void language plpgsql security invoker set search_path='' as $$begin
 if not(session_user='postgres' and current_setting('role')='none') then raise exception using errcode='42501';end if;
end$$;
create function private.beta_initialize_clean() returns void language plpgsql security definer set search_path='' as $$begin
 perform private.beta_owner();perform private.lifecycle_gate();
 if exists(select 1 from auth.users) or exists(select 1 from private.published_assignments)
 or exists(select 1 from private.operational_baselines) or exists(select 1 from private.matching_rounds) then
 raise exception using errcode='42501',message='A verified empty independent environment is required';end if;
 update private.beta_environment set clean_initialized=true,initialized_at=clock_timestamp() where singleton and not clean_initialized;
end$$;
create function private.beta_invite(email text,expires_at timestamptz) returns void language plpgsql security definer set search_path='' as $$begin
 perform private.beta_owner();perform private.lifecycle_gate();
 if email is null or length(email)>320 or position('@' in email)=0 or expires_at<=clock_timestamp() then raise exception using errcode='22023';end if;
 insert into private.beta_invitations values(encode(sha256(convert_to(lower(btrim(email)),'UTF8')),'hex'),expires_at)
 on conflict(email_digest) do update set expires_at=excluded.expires_at;
end$$;
-- Existing hook still performs all age/legal validation. Local behavior stays unchanged.
alter function private.check_signup_age(jsonb) rename to beta_original_signup_check;
create function private.check_signup_age(event jsonb) returns jsonb language plpgsql security definer set search_path='' as $$begin
 if (select clean_initialized from private.beta_environment where singleton) and not exists(
 select 1 from private.beta_invitations where email_digest=encode(sha256(convert_to(lower(btrim(event->'user'->>'email')),'UTF8')),'hex') and expires_at>clock_timestamp()) then
 return jsonb_build_object('error',jsonb_build_object('http_code',403,'message','Registration is by invitation.'));end if;
 return private.beta_original_signup_check(event);
end$$;

create function private.beta_admit_new(u uuid) returns void language plpgsql security definer set search_path='' as $$
declare first_day date;begin
 perform private.lifecycle_gate();
 if not(select clean_initialized from private.beta_environment where singleton) then raise exception using errcode='42501';end if;
 if exists(select 1 from private.beta_admissions where user_id=u and scope_id is null) then return;end if;
 if not exists(select 1 from auth.users a join private.beta_account_origins o on o.user_id=a.id cross join private.beta_environment e
 where a.id=u and o.recorded_at>=e.initialized_at and a.email_confirmed_at is not null and not a.is_anonymous and a.deleted_at is null
 and exists(select 1 from private.beta_invitations i where i.email_digest=encode(sha256(convert_to(lower(btrim(a.email)),'UTF8')),'hex') and i.expires_at>clock_timestamp()))
 or exists(select 1 from private.match_participants where user_id=u)
 or exists(select 1 from private.published_assignments where u in(user_low,user_high))
 or exists(select 1 from private.connections where u in(user_low,user_high))
 or exists(select 1 from private.operational_baselines where user_id=u)
 or exists(select 1 from private.matching_shadow_scopes where u=any(fixture_users)) then
 raise exception using errcode='42501',message='New-account history or invitation unavailable';end if;
 first_day:=private.matching_next_round(clock_timestamp());
 insert into private.beta_admissions(user_id) values(u);
 insert into private.operational_baselines values(u,null,first_day,'verified_clean_beta_account');
 insert into private.operational_fairness_heads values(u,first_day-1,0,0);
end$$;

create function private.beta_auto_participate(u uuid) returns void language plpgsql security definer set search_path='' as $$begin
 perform private.lifecycle_gate();
 -- No backfill; a paused or already-started account is never automatically resumed.
 if not exists(select 1 from private.beta_admissions where user_id=u and revoked_at is null)
 or exists(select 1 from private.matching_participation where user_id=u and first_started_at is not null)
 or not exists(select 1 from auth.users a join public.profiles p on p.id=a.id
 join public.dating_preferences d on d.user_id=a.id join private.matching_account_state s on s.user_id=a.id
 where a.id=u and a.email_confirmed_at is not null and not a.is_anonymous and a.deleted_at is null
 and (a.banned_until is null or a.banned_until<=clock_timestamp()) and p.onboarding_completed_at is not null
 and p.birth_date<=((clock_timestamp() at time zone 'Europe/Bucharest')::date-interval '18 years')::date
 and extract(year from age((clock_timestamp() at time zone 'Europe/Bucharest')::date,p.birth_date))<=120
 and p.gender is not null and s.suspended_at is null and s.deleting_at is null and not s.safety_excluded) then return;end if;
 insert into private.matching_participation(user_id,enabled,eligible_from_round_date,first_started_at,second_chances_disclosure_version)
 values(u,true,private.matching_next_round(clock_timestamp()),clock_timestamp(),'second-chances-v1')
 on conflict(user_id) do update set enabled=true,eligible_from_round_date=excluded.eligible_from_round_date,
 first_started_at=excluded.first_started_at,second_chances_disclosure_version=excluded.second_chances_disclosure_version
 where private.matching_participation.first_started_at is null;
end$$;
create function private.beta_auth_capture() returns trigger language plpgsql security definer set search_path='' as $$begin
 if tg_op='INSERT' then insert into private.beta_account_origins(user_id) values(new.id);end if;
 if new.email_confirmed_at is not null and (select clean_initialized from private.beta_environment where singleton) then perform private.beta_admit_new(new.id);end if;
 perform private.beta_auto_participate(new.id);return null;
end$$;
create trigger zzzz_beta_created after insert on auth.users for each row execute function private.beta_auth_capture();
create trigger zzzz_beta_confirmed after update of email_confirmed_at on auth.users for each row execute function private.beta_auth_capture();
create function private.beta_setup_capture() returns trigger language plpgsql security definer set search_path='' as $$begin
 perform private.beta_auto_participate(coalesce(to_jsonb(new)->>'user_id',to_jsonb(new)->>'id')::uuid);return null;
end$$;
create trigger zzzz_beta_setup after update on public.profiles for each row execute function private.beta_setup_capture();
create trigger zzzz_beta_setup after insert or update on public.dating_preferences for each row execute function private.beta_setup_capture();
alter table public.dating_preferences alter column min_age set default 18;
alter table public.dating_preferences alter column max_age set default 99;
alter table public.dating_preferences alter column relationship_intention set default 'figuring_out';

-- Only the owner can admit a newly registered fixture to exercise auto participation.
create function private.beta_admit_contract(root uuid,u uuid) returns void language plpgsql security definer set search_path='' as $$
declare sid uuid;begin
 perform private.beta_owner();perform private.lifecycle_gate();perform private.synthetic_publication_provenance(root);
 select id into sid from private.operational_test_scopes where root_round=root;
 if sid is null or not exists(select 1 from private.matching_shadow_scopes where round_id=root and u=any(fixture_users))
 or not exists(select 1 from private.beta_account_origins where user_id=u) then raise exception using errcode='42501';end if;
 insert into private.beta_admissions(user_id,scope_id) values(u,sid) on conflict do nothing;
 perform private.beta_auto_participate(u);
end$$;
create function private.operational_roster(rid uuid) returns setof private.operational_baselines language sql stable security definer set search_path='' as $$
 select b.* from private.operational_baselines b join private.operational_rounds o on o.round_id=rid
 join private.matching_rounds r on r.id=rid where b.first_date<=r.round_date and
 ((o.mode='contract_test' and b.scope_id=o.scope_id) or (o.mode='production' and b.scope_id is null and b.origin='verified_clean_beta_account'))
 order by b.user_id
$$;
create function private.operational_input_integrity(u uuid,cutoff timestamptz) returns void language plpgsql security definer set search_path='' as $$
declare h private.matching_input_heads;begin
 select * into h from private.matching_input_heads where user_id=u;
 if h.user_id is null or cutoff<=(select enabled_at from private.matching_history_epoch)
 or (select count(*) from private.matching_input_versions where user_id=u)<>h.version
 or not exists(select 1 from private.matching_input_versions where user_id=u and version=1 and admitted_at=h.first_admitted_at)
 or not exists(select 1 from private.matching_input_versions where user_id=u and version=h.version and facts=private.matching_current_facts(u)) then
 raise exception using errcode='22023',message='Incomplete matching input history';end if;
end$$;
create function private.beta_input_admission() returns trigger language plpgsql security definer set search_path='' as $$begin
 if exists(select 1 from private.operational_rounds where round_id=new.round_id and mode='production') then
 select revision into new.admission_revision from private.beta_admissions a join private.matching_rounds r on r.id=new.round_id
 where a.user_id=new.user_id and a.scope_id is null and a.admitted_at<r.cutoff_at and a.revoked_at is null;
 if new.admission_revision is null then new.admission_revision:=0;new.cutoff_eligible:=false;end if;
 end if;return new;
end$$;
create trigger beta_input_admission before insert on private.operational_inputs for each row execute function private.beta_input_admission();

-- Production preparation is available only in a separately initialized clean environment.
-- Publication itself remains guarded by the original CHECK(false) seal below.
create or replace function private.operational_guard(rid uuid) returns void language plpgsql security definer set search_path='' as $$
declare r private.operational_rounds;s private.operational_test_scopes;begin
 if current_setting('role')<>'matching_contract_worker' and not(session_user='postgres' and current_setting('role')='none') then raise exception using errcode='42501';end if;
 select * into r from private.operational_rounds where round_id=rid;
 if r.round_id is null then raise exception using errcode='42501';end if;
 if r.mode='production' then
 if not(select clean_initialized from private.beta_environment where singleton) then raise exception using errcode='42501',message='Independent clean beta required';end if;
 else
 select * into s from private.operational_test_scopes where id=r.scope_id;
 perform private.synthetic_publication_provenance(s.root_round);
 if not exists(select 1 from private.matching_shadow_scopes x cross join private.operational_boundary b where x.round_id=s.root_round and x.fixture_started_at>=b.fixture_floor) then raise exception using errcode='42501';end if;
 end if;
end$$;
create or replace function private.operational_member(cid uuid) returns void language plpgsql security definer set search_path='' as $$
declare r private.operational_rounds;s private.operational_test_scopes;begin
 select o.* into r from private.daily_matches m join private.operational_releases p on p.id=m.release_id
 join private.operational_rounds o on o.round_id=p.round_id
 where m.conversation_id=cid and p.admitted_at=m.published_at and p.expires_at=m.expires_at and o.state='completed';
 if r.round_id is null then raise exception using errcode='42501',message='Relationship unavailable';end if;
 if r.mode='contract_test' then
 select * into s from private.operational_test_scopes where id=r.scope_id;
 perform private.synthetic_publication_provenance(s.root_round);
 if not exists(select 1 from private.daily_matches m join private.matching_shadow_scopes x on x.round_id=s.root_round where m.conversation_id=cid and m.user_low=any(x.fixture_users) and m.user_high=any(x.fixture_users)) then raise exception using errcode='42501';end if;
 end if;
 -- Committed authority is independent of new-publication enablement. The caller
 -- still delegates to existing membership, expiry, Block and safety checks.
end$$;

-- Reuse Phase 4.0 transaction bodies with a roster adapter and the reviewed repairs.
create or replace function private.operational_fairness(u uuid,d date) returns jsonb language plpgsql security definer set search_path='' as $$
declare b private.operational_baselines;h private.operational_fairness_heads;o record;expected date;waiting bigint:=0;recent integer:=0;begin
 select * into b from private.operational_baselines where user_id=u;
 select * into h from private.operational_fairness_heads where user_id=u;
 if b.user_id is null or h.user_id is null or d<b.first_date or h.through_date<>d-1 then raise exception using errcode='22023',message='Incomplete fairness history';end if;
 expected:=b.first_date;
 for o in select x.*,r.state,r.scope_id from private.operational_outcomes x join private.operational_rounds r on r.round_id=x.round_id where x.user_id=u order by x.round_date loop
  if o.round_date<>expected or o.round_date>=d or o.scope_id is distinct from b.scope_id or o.state not in('completed','failed','cancelled')
   or (o.state='completed')<>(o.release_id is not null)
   or (o.outcome='published' and not exists(select 1 from private.published_assignments a join private.operational_releases p on p.id=a.release_id
      where a.match_id=o.match_id and p.id=o.release_id and p.round_id=o.round_id and a.round_date=o.round_date and u in(a.user_low,a.user_high))) then
   raise exception using errcode='22023',message='Invalid fairness evidence';end if;
  if o.outcome='published' then waiting:=0;if o.round_date>=d-7 then recent:=recent+1;end if;
  elsif o.outcome='eligible_unmatched' then waiting:=waiting+1;end if;
  expected:=expected+1;
 end loop;
 if expected<>d or waiting<>h.waiting_days or h.revision<>d-b.first_date
 or exists(select 1 from private.published_assignments a where u in(a.user_low,a.user_high) and
  (a.round_date>d or not exists(select 1 from private.operational_releases p join private.operational_rounds r on r.round_id=p.round_id
     where p.id=a.release_id and r.scope_id is not distinct from b.scope_id) or (a.round_date<d and not exists(
   select 1 from private.operational_outcomes x where x.user_id=u and x.match_id=a.match_id and x.outcome='published')))) then
  raise exception using errcode='22023',message='Unreconciled or unsupported history';end if;
 return jsonb_build_object('waitingDays',waiting,'recentMatchCount',recent);
end$$;
create or replace function private.operational_freeze(rid uuid) returns void language plpgsql security definer set search_path='' as $$
declare r private.matching_rounds;o private.operational_rounds;u uuid;v private.matching_input_versions;
 c private.matching_round_consents;f jsonb;p jsonb;age_years integer;dr bigint;eligible boolean;begin
 select * into r from private.matching_rounds where id=rid;
 select * into o from private.operational_rounds where round_id=rid;
 if exists(select 1 from private.operational_inputs where round_id=rid) then return;end if;
 for u in select user_id from private.operational_roster(rid) loop
  perform private.operational_input_integrity(u,r.cutoff_at);perform private.operational_fairness(u,r.round_date);
  select * into v from private.matching_input_versions where user_id=u and admitted_at<r.cutoff_at order by admitted_at desc,version desc limit 1;
  if v.user_id is null then raise exception using errcode='22023',message='Missing cutoff history';end if;
  f:=v.facts;p:=f->'preferences';
  select * into c from private.matching_round_consents where round_id=rid and user_id=u and admitted_at<r.cutoff_at order by revision desc limit 1;
  age_years:=extract(year from age(r.round_date,(f->>'birth_date')::date));
  dr:=private.disclosure_revision_at(u,r.cutoff_at);
  eligible:=coalesce((f->>'confirmed')::boolean and not(f->>'anonymous')::boolean and not(f->>'deleted')::boolean
   and ((f->>'banned_until')::timestamptz is null or (f->>'banned_until')::timestamptz<=r.cutoff_at)
   and (f->>'profile_complete')::boolean and (f->>'enabled')::boolean and (f->>'eligible_from')::date<=r.round_date
   and not(f->>'restricted')::boolean and (f->>'safety_present')::boolean and dr>0 and age_years between 18 and 120
   and f->>'gender' is not null and p<>'null'::jsonb
   and not(coalesce(c.approved,false) and c.min_age is not null and (c.min_age>(p->>'min_age')::integer or c.max_age<(p->>'max_age')::integer))
   and not exists(select 1 from private.match_participants mp join private.daily_matches m on m.id=mp.match_id
      where mp.user_id=u and mp.active_during @> r.cutoff_at and m.expires_at>r.planned_publish_at),false);
  insert into private.operational_inputs(round_id,user_id,input_version,consent_revision,disclosure_revision,cutoff_eligible,candidate) values(rid,u,v.version,coalesce(c.revision,0),dr,eligible,
   jsonb_build_object('id',u,'age',age_years,'gender',f->>'gender','preferred_genders',p->'preferred_genders',
    'min_age',case when c.approved and c.min_age is not null then c.min_age else (p->>'min_age')::integer end,
    'max_age',case when c.approved and c.max_age is not null then c.max_age else (p->>'max_age')::integer end,
    'intention',p->>'relationship_intention','flex',coalesce(c.approved and c.intent_flexibility,false),
    'excluded_ids',coalesce(f->'blocked_ids','[]')));
 end loop;
end$$;
create or replace function private.operational_payload(rid uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare r private.matching_rounds;o private.operational_rounds;p private.operational_inputs;candidate jsonb;candidates jsonb:='[]';edges jsonb;excluded jsonb;begin
 select * into r from private.matching_rounds where id=rid;
 select * into o from private.operational_rounds where round_id=rid;
 if (select count(*) from private.operational_inputs where round_id=rid)<>(select count(*) from private.operational_roster(rid)) then
  raise exception using errcode='22023',message='Incomplete snapshot';end if;
 for p in select * from private.operational_inputs where round_id=rid order by user_id loop
  if (o.mode='production' and not exists(select 1 from private.beta_admissions a where a.user_id=p.user_id and a.scope_id is null and a.revoked_at is null and a.revision=p.admission_revision)) or not p.cutoff_eligible or not private.profile_disclosure_active(p.user_id)
   or p.disclosure_revision is distinct from (select revision from private.profile_disclosure_enrollments where user_id=p.user_id)
   or p.input_version is distinct from (select version from private.matching_input_heads where user_id=p.user_id)
   or p.consent_revision<>coalesce((select max(revision) from private.matching_round_consents where round_id=rid and user_id=p.user_id),0)
   or not exists(select 1 from private.matching_participation where user_id=p.user_id and enabled and eligible_from_round_date<=r.round_date)
   or not exists(select 1 from auth.users a join private.matching_account_state s on s.user_id=a.id where a.id=p.user_id
    and a.email_confirmed_at is not null and not a.is_anonymous and a.deleted_at is null
    and (a.banned_until is null or a.banned_until<=private.operational_now(rid))
    and s.suspended_at is null and s.deleting_at is null and not s.safety_excluded)
   or exists(select 1 from private.match_participants mp where mp.user_id=p.user_id and mp.active_during &&
      tstzrange(greatest(private.operational_now(rid),r.planned_publish_at),private.round_deadline(rid,r.planned_publish_at),'[)')) then continue;end if;
  candidate:=p.candidate;
  select coalesce(jsonb_agg(peer order by peer),'[]') into excluded from (
   select jsonb_array_elements_text(candidate->'excluded_ids') peer
   union select case when blocker_id=p.user_id then blocked_id else blocker_id end::text from private.user_blocks where active and p.user_id in(blocker_id,blocked_id)
   union select case when user_low=p.user_id then user_high else user_low end::text from private.pair_history where p.user_id in(user_low,user_high)
   union select case when user_low=p.user_id then user_high else user_low end::text from private.connections where p.user_id in(user_low,user_high)
  ) x where exists(select 1 from private.operational_inputs known where known.round_id=rid and known.user_id::text=x.peer);
  candidates:=candidates||jsonb_build_array(candidate||jsonb_build_object('excluded_ids',excluded)||private.operational_fairness(p.user_id,r.round_date));
 end loop;
 if jsonb_array_length(candidates)>128 then raise exception using errcode='54000',message='Solver capacity exceeded';end if;
 select coalesce(jsonb_agg(jsonb_build_array(a->>'id',b->>'id') order by a->>'id',b->>'id'),'[]') into edges
 from jsonb_array_elements(candidates) a cross join jsonb_array_elements(candidates) b
 where a->>'id'<b->>'id' and a->'preferred_genders' ? (b->>'gender') and b->'preferred_genders' ? (a->>'gender')
 and (a->>'age')::integer between (b->>'min_age')::integer and (b->>'max_age')::integer
 and (b->>'age')::integer between (a->>'min_age')::integer and (a->>'max_age')::integer
 and not a->'excluded_ids' ? (b->>'id') and not b->'excluded_ids' ? (a->>'id')
 and (a->>'intention'=b->>'intention' or a->>'intention'='figuring_out' or b->>'intention'='figuring_out' or (a->>'flex')::boolean and (b->>'flex')::boolean);
 return jsonb_build_object('schema','operational-v1','policy','phase-4.0-operational','deadline_policy','daily-fixed-expiration-v2',
  'round_id',rid,'round_date',r.round_date,'eligible_count',jsonb_array_length(candidates),
  'roster_count',(select count(*) from private.operational_inputs where round_id=rid),'capacity',128,'candidates',candidates,'edges',edges);
end$$;
create or replace function private.operational_reconcile(rid uuid) returns void language plpgsql security definer set search_path='' as $$
declare r private.matching_rounds;o private.operational_rounds;p private.operational_releases;b private.operational_baselines;
 h private.operational_fairness_heads;mid uuid;outcome_value text;waiting bigint;begin
 perform private.lifecycle_gate();perform private.operational_guard(rid);
 select * into r from private.matching_rounds where id=rid for update;
 select * into o from private.operational_rounds where round_id=rid for update;
 if o.state not in('completed','failed','cancelled') then raise exception using errcode='22023',message='Terminal outcome required';end if;
 select * into p from private.operational_releases where round_id=rid;
 if (o.state='completed')<>(p.id is not null) then raise exception using errcode='23514';end if;
 if exists(select 1 from private.operational_outcomes where round_id=rid) then
  if (select count(*) from private.operational_outcomes where round_id=rid)<>(select count(*) from private.operational_roster(rid)) then raise exception using errcode='23514';end if;
  for b in select * from private.operational_roster(rid) loop
   perform private.operational_fairness(b.user_id,(select through_date+1 from private.operational_fairness_heads where user_id=b.user_id));
  end loop;
  return;
 end if;
 for b in select * from private.operational_roster(rid) loop
  waiting:=(private.operational_fairness(b.user_id,r.round_date)->>'waitingDays')::bigint;
  select * into h from private.operational_fairness_heads where user_id=b.user_id for update;
  select a.match_id into mid from private.published_assignments a where a.round_id=rid and b.user_id in(a.user_low,a.user_high);
  if o.state in('failed','cancelled') then outcome_value:=o.state;
  elsif mid is not null then outcome_value:='published';waiting:=0;
  elsif exists(select 1 from jsonb_array_elements(o.payload->'candidates') c where c->>'id'=b.user_id::text) then outcome_value:='eligible_unmatched';waiting:=waiting+1;
  elsif exists(select 1 from private.operational_inputs where round_id=rid and user_id=b.user_id and cutoff_eligible) then outcome_value:='withdrawn';
  else outcome_value:='ineligible';end if;
  insert into private.operational_outcomes values(rid,b.user_id,r.round_date,outcome_value,mid,p.id);
  update private.operational_fairness_heads set through_date=r.round_date,waiting_days=waiting,revision=revision+1 where user_id=b.user_id;
 end loop;
end$$;
create or replace function private.operational_publish_core(rid uuid,worker_id uuid,gen bigint,token bigint,request uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r private.matching_rounds;o private.operational_rounds;p private.operational_releases;data jsonb;t timestamptz;
 release uuid:=gen_random_uuid();cid uuid;pair jsonb;m record;request_hash_value text;begin
 perform private.lifecycle_gate();perform private.operational_guard(rid);
 if exists(select 1 from private.operational_rounds where round_id=rid and mode='production')
 and not(select production_enabled from private.operational_boundary where singleton) then raise exception using errcode='42501',message='Production publication disabled';end if;
 select * into r from private.matching_rounds where id=rid for update;
 select * into o from private.operational_rounds where round_id=rid for update;
 request_hash_value:=private.worker_hash(jsonb_build_array(rid,worker_id,gen,token,request,o.input_digest,o.result_digest));
 select * into p from private.operational_releases where round_id=rid;
 if found then
  if p.request_hash is distinct from request_hash_value or p.request_id is distinct from request then raise exception using errcode='22023';end if;
  return jsonb_build_object('status','completed','release_id',p.id,'admitted_at',p.admitted_at,'expires_at',p.expires_at,'pair_count',p.pair_count);
 end if;
 if o.state<>'ready' or request is distinct from o.request_id or row(o.worker,o.generation,o.fence) is distinct from row(worker_id,gen,token)
 or o.lease_until is null or o.lease_until<=clock_timestamp() then raise exception using errcode='40001';end if;
 -- Gate -> round -> ordered participation/safety -> ordered relationships. No solve under lock.
 perform 1 from private.matching_participation where user_id in(select user_id from private.operational_inputs where round_id=rid) order by user_id for update;
 perform 1 from private.matching_account_state where user_id in(select user_id from private.operational_inputs where round_id=rid) order by user_id for update;
 perform 1 from private.conversations where user_low in(select user_id from private.operational_inputs where round_id=rid)
  or user_high in(select user_id from private.operational_inputs where round_id=rid) order by id for update;
 perform 1 from private.daily_matches where user_low in(select user_id from private.operational_inputs where round_id=rid)
  or user_high in(select user_id from private.operational_inputs where round_id=rid) order by id for update;
 for m in select id from private.daily_matches where state='open' and expires_at<=private.operational_now(rid)
  and round_id<>rid and private.operational_origin(release_id)
  and (user_low in(select user_id from private.operational_inputs where round_id=rid) or user_high in(select user_id from private.operational_inputs where round_id=rid)) order by conversation_id loop
  perform private.synthetic_finalize_one(m.id);
 end loop;
 data:=private.operational_payload(rid);
 if private.worker_hash(data)<>o.input_digest then
  update private.operational_rounds set state='new',generation=generation+1,lease_until=null,payload=null,result=null,input_digest=null,result_digest=null,request_id=null where round_id=rid;
  return jsonb_build_object('status','recompute');
 end if;
 perform private.precompute_validate(data,o.result);
 -- Admission, sampled after the gates/locks/validation. NOT commit visibility time.
 t:=private.operational_now(rid);
 if t<r.planned_publish_at or t>=r.stale_at or o.lease_until<=clock_timestamp() then raise exception using errcode='22023',message='Publication admission closed';end if;
 insert into private.operational_releases values(release,rid,request,request_hash_value,gen,token,t,private.round_deadline(rid,t),
  jsonb_array_length(o.result->'pairs'),o.input_digest,o.result_digest);
 for pair in select value from jsonb_array_elements(o.result->'pairs') order by value->>0,value->>1 loop
  cid:=gen_random_uuid();
  insert into private.conversations(id,user_low,user_high) values(cid,(pair->>0)::uuid,(pair->>1)::uuid);
  insert into private.daily_matches(round_id,conversation_id,user_low,user_high,release_id,published_at,state)
   values(rid,cid,(pair->>0)::uuid,(pair->>1)::uuid,release,t,'open');
 end loop;
 update private.operational_rounds set state='completed',lease_until=null where round_id=rid;
 update private.matching_rounds set state='completed',published_at=t,completed_at=t,eligible_count=(data->>'eligible_count')::integer,
  pair_count=jsonb_array_length(o.result->'pairs'),edge_count=jsonb_array_length(data->'edges'),validation_status='passed' where id=rid;
 perform private.operational_reconcile(rid);
 insert into private.matching_events(round_id,stage,state,eligible_count,edge_count,pair_count,validation_status)
 values(rid,'publish','succeeded',(data->>'eligible_count')::integer,jsonb_array_length(data->'edges'),jsonb_array_length(o.result->'pairs'),'passed');
 return jsonb_build_object('status','completed','release_id',release,'admitted_at',t,'expires_at',private.round_deadline(rid,t),'pair_count',jsonb_array_length(o.result->'pairs'));
end$$;

create or replace function private.operational_publish(rid uuid,worker_id uuid,gen bigint,token bigint,request uuid) returns jsonb
language plpgsql security definer set search_path='' as $$begin
 return private.operational_publish_core(rid,worker_id,gen,token,request);
end$$;
create function public.resolve_my_match(p_match uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare u uuid;cid uuid;begin
 u:=private.matching_verified_user();perform private.lifecycle_gate();
 select conversation_id into cid from private.daily_matches where id=p_match and u in(user_low,user_high);
 if cid is null then raise exception using errcode='42501',message='Conversation unavailable';end if;
 perform private.lifecycle_authorize(cid,u);return cid;
end$$;
create function public.get_my_daily_matching() returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid;p private.matching_participation;o private.operational_rounds;m record;cid uuid;rid uuid;
 d date;t timestamptz;state_value text;next_day date;ad private.beta_admissions;outcome_value text;begin
 u:=private.matching_verified_user();perform private.lifecycle_gate();
 t:=clock_timestamp();d:=(t at time zone 'Europe/Bucharest')::date;
 select * into ad from private.beta_admissions where user_id=u;
 if ad.scope_id is not null then
 select x.round_id into rid from private.operational_rounds x join private.matching_rounds r on r.id=x.round_id where x.scope_id=ad.scope_id order by r.round_date desc limit 1;
 t:=private.operational_now(rid);d:=(t at time zone 'Europe/Bucharest')::date;
 end if;
 select * into p from private.matching_participation where user_id=u;
 select x.* into o from private.operational_rounds x join private.matching_rounds r on r.id=x.round_id
 where r.round_date=d and ((ad.scope_id is null and x.mode='production') or x.scope_id=ad.scope_id);
 next_day:=greatest(p.eligible_from_round_date,private.matching_next_round(t));
 -- Expiry, safety and membership are always authorized by the existing backend.
 for m in select m0.conversation_id from private.daily_matches m0 join private.conversations c on c.id=m0.conversation_id
 where u in(m0.user_low,m0.user_high) and c.state='active' and c.kind='temporary' order by m0.published_at desc limit 2 loop
 begin perform private.lifecycle_authorize(m.conversation_id,u);cid:=m.conversation_id;exit;
 exception when insufficient_privilege then cid:=null;end;
 end loop;
 if cid is not null then state_value:='matched';
 elsif ad.user_id is null or ad.revoked_at is not null then state_value:='disabled';
 elsif not coalesce(p.enabled,false) then state_value:='paused';
 elsif not private.profile_disclosure_active(u) or not exists(select 1 from public.dating_preferences where user_id=u) then state_value:='setup';
 elsif o.state='completed' then
 select outcome into outcome_value from private.operational_outcomes where round_id=o.round_id and user_id=u;
 state_value:=case when outcome_value='eligible_unmatched' then 'unmatched' else 'scheduled' end;
 elsif o.state in('failed','cancelled') and exists(select 1 from private.operational_outcomes where round_id=o.round_id and user_id=u) then state_value:='failed';
 elsif ad.scope_id is null and not(select production_enabled from private.operational_boundary where singleton) then state_value:='disabled';
 elsif t>=(d+time '20:00') at time zone 'Europe/Bucharest' then state_value:='delayed';
 elsif t>=(d+time '19:55') at time zone 'Europe/Bucharest' then state_value:='preparing';
 else state_value:='scheduled';end if;
 return jsonb_build_object('state',state_value,'enabled',coalesce(p.enabled,false),'revision',coalesce(p.revision,0),
 'next_round',next_day,'round_date',d,'conversation_id',cid,'publication_enabled',(select production_enabled from private.operational_boundary where singleton));
end$$;

-- All new helpers deny direct browser and service-role execution, including the core publisher.
do $$declare f record;t text;begin
 foreach t in array array['beta_environment','beta_account_origins','beta_invitations','beta_admissions'] loop
 execute format('alter table private.%I enable row level security',t);
 execute format('revoke all on private.%I from public,anon,authenticated,service_role,matching_shadow_worker,photo_storage_backend,matching_contract_worker',t);
 end loop;
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private'
 and (p.proname like 'beta_%' or p.proname in('operational_roster','operational_input_integrity','operational_publish_core')) loop
 execute format('revoke all on function %s from public,anon,authenticated,service_role,matching_shadow_worker,photo_storage_backend,matching_contract_worker',f.signature);
 end loop;
end$$;
revoke all on function private.check_signup_age(jsonb) from public,anon,authenticated,service_role;
grant execute on function private.check_signup_age(jsonb) to supabase_auth_admin;
revoke all on function public.get_my_daily_matching(),public.resolve_my_match(uuid) from public,anon,service_role;
grant execute on function public.get_my_daily_matching(),public.resolve_my_match(uuid) to authenticated;
-- CREATE OR REPLACE retained the original worker grant on the narrow publisher.
