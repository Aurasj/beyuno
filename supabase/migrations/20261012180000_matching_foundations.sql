-- Phase 2.1 only. Additive foundations: no enrollment/backfill, rounds or jobs.
-- Run transactionally against the verified local project. No existing data rewritten.

create function private.matching_round_times(p_date date)
returns table(cutoff_at timestamptz, planned_publish_at timestamptz, stale_at timestamptz)
language sql immutable strict set search_path = '' as $$
  select (p_date + time '19:55') at time zone 'Europe/Bucharest',
         (p_date + time '20:00') at time zone 'Europe/Bucharest',
         (p_date + time '22:00') at time zone 'Europe/Bucharest';
$$;
create function private.matching_next_round(p_now timestamptz)
returns date language sql immutable strict set search_path = '' as $$
  select (p_now at time zone 'Europe/Bucharest')::date +
    case when (p_now at time zone 'Europe/Bucharest')::time >= time '19:55' then 1 else 0 end;
$$;

create table private.matching_participation (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default false,
  eligible_from_round_date date,
  first_started_at timestamptz,
  allow_second_chances boolean not null default true,
  second_chances_disclosure_version text check (second_chances_disclosure_version = 'second-chances-v1'),
  revision bigint not null default 0 check (revision >= 0),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check (not enabled or (eligible_from_round_date is not null and first_started_at is not null and second_chances_disclosure_version is not null)),
  check (eligible_from_round_date is null or isfinite(eligible_from_round_date))
);
create index matching_enabled_from on private.matching_participation(eligible_from_round_date,user_id) where enabled;

create table private.matching_account_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  suspended_at timestamptz,
  deleting_at timestamptz,
  safety_excluded boolean not null default true,
  revision bigint not null default 1 check (revision > 0),
  updated_at timestamptz not null default clock_timestamp()
);
create index matching_restricted_accounts on private.matching_account_state(user_id)
  where safety_excluded or suspended_at is not null or deleting_at is not null;

create table private.user_blocks (
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  active boolean not null default true,
  revision bigint not null default 1 check (revision > 0),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  primary key(blocker_id,blocked_id), check (blocker_id <> blocked_id)
);
-- Keep an inactive tombstone so future snapshots can observe an unblock revision.
create index matching_blocks_reverse on private.user_blocks(blocked_id,blocker_id);

create table private.matching_rounds (
  id uuid primary key default gen_random_uuid(),
  round_date date not null unique check (isfinite(round_date)),
  cutoff_at timestamptz generated always as ((round_date + time '19:55') at time zone 'Europe/Bucharest') stored,
  planned_publish_at timestamptz generated always as ((round_date + time '20:00') at time zone 'Europe/Bucharest') stored,
  stale_at timestamptz generated always as ((round_date + time '22:00') at time zone 'Europe/Bucharest') stored,
  state text not null default 'scheduled' check (state in ('scheduled','snapshot_ready','solving','ready','release_pending','published','completed','failed','cancelled')),
  input_generation bigint not null default 1 check (input_generation > 0),
  policy_version text not null default 'phase-2.1' check (policy_version ~ '^[a-zA-Z0-9][a-zA-Z0-9._+-]{0,79}$'),
  solver_version text check (solver_version ~ '^[a-zA-Z0-9][a-zA-Z0-9._+-]{0,79}$'),
  input_digest text check (input_digest ~ '^[0-9a-f]{64}$'),
  result_digest text check (result_digest ~ '^[0-9a-f]{64}$'),
  validation_status text not null default 'not_run' check (validation_status in ('not_run','passed','failed')),
  eligible_count integer not null default 0 check (eligible_count >= 0),
  edge_count integer not null default 0 check (edge_count >= 0),
  pair_count integer not null default 0 check (pair_count >= 0 and pair_count <= eligible_count / 2),
  published_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  check (cutoff_at < planned_publish_at and planned_publish_at < stale_at),
  check (published_at is null or (isfinite(published_at) and published_at >= planned_publish_at and published_at <= stale_at)),
  check (completed_at is null or (isfinite(completed_at) and completed_at >= cutoff_at and (published_at is null or completed_at >= published_at)))
);
create index matching_rounds_due on private.matching_rounds(state,planned_publish_at);

create table private.matching_operations (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references private.matching_rounds(id) on delete restrict,
  stage text not null check (stage in ('snapshot','solve','validate','publish','finalize','reconcile')),
  generation bigint not null check (generation > 0),
  state text not null default 'queued' check (state in ('queued','leased','succeeded','retryable_failed','terminal_failed')),
  lease_owner uuid,
  lease_until timestamptz,
  fencing_token bigint not null default 0 check (fencing_token >= 0),
  attempts integer not null default 0 check (attempts >= 0),
  next_retry_at timestamptz,
  heartbeat_at timestamptz,
  failure_category text check (failure_category in ('input','capacity','solver','validation','overlap','stale','worker','database')),
  created_at timestamptz not null default clock_timestamp(),
  unique(round_id,stage,generation),
  unique(id,round_id),
  check ((lease_owner is null) = (lease_until is null)),
  check (state <> 'leased' or (lease_owner is not null and fencing_token > 0 and attempts > 0)),
  check (lease_until is null or isfinite(lease_until)),
  check (heartbeat_at is null or (lease_until is not null and heartbeat_at <= lease_until))
);
create index matching_operations_due on private.matching_operations(state,next_retry_at);

create table private.matching_events (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references private.matching_rounds(id) on delete restrict,
  operation_id uuid,
  foreign key(operation_id,round_id) references private.matching_operations(id,round_id) on delete restrict,
  stage text not null check (stage in ('snapshot','solve','validate','publish','finalize','reconcile')),
  state text not null check (state in ('started','succeeded','failed','retrying')),
  occurred_at timestamptz not null default clock_timestamp(),
  eligible_count integer not null check (eligible_count >= 0),
  edge_count integer not null check (edge_count >= 0),
  pair_count integer not null check (pair_count >= 0 and pair_count <= eligible_count / 2),
  duration_ms bigint check (duration_ms >= 0),
  failure_category text check (failure_category in ('input','capacity','solver','validation','overlap','stale','worker','database')),
  validation_status text not null check (validation_status in ('not_run','passed','failed'))
);
-- Deliberately no arbitrary JSON/text payload, actor IDs, pairs or private content.
create index matching_events_round_time on private.matching_events(round_id,occurred_at);

create table private.operation_receipts (
  actor_id uuid not null references auth.users(id) on delete cascade,
  operation_name text not null check (operation_name in ('start','pause','resume','second_chances','block','unblock')),
  idempotency_key uuid not null,
  request_hash text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  outcome jsonb not null check (jsonb_typeof(outcome) = 'object' and
    outcome - array['enabled','eligible_from_round_date','allow_second_chances','second_chances_disclosure_version','revision'] = '{}'::jsonb),
  recorded_at timestamptz not null default clock_timestamp(),
  primary key(actor_id,operation_name,idempotency_key)
);

-- All seven tables: no browser/anon/service direct access, no client policies.
do $$ declare t text; begin
  foreach t in array array['matching_participation','matching_account_state','user_blocks','matching_rounds','matching_operations','matching_events','operation_receipts'] loop
    execute format('alter table private.%I enable row level security', t);
    execute format('revoke all on table private.%I from public, anon, authenticated, service_role', t);
  end loop;
end $$;

create function private.matching_verified_user() returns uuid
language plpgsql security definer set search_path = '' as $$
declare u uuid := auth.uid();
begin
  if u is null or auth.role() is distinct from 'authenticated' or not exists (
    select 1 from auth.users where id=u and email_confirmed_at is not null
      and not is_anonymous and deleted_at is null and (banned_until is null or banned_until <= clock_timestamp())
  ) then raise exception using errcode='42501',message='A confirmed, available account is required.'; end if;
  return u;
end $$;

create function private.matching_require_backend() returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if current_setting('role',true) is distinct from 'service_role'
     and not (session_user='postgres' and current_setting('role',true)='none') then
    raise exception using errcode='42501',message='Matching backend access required.';
  end if;
end $$;

create function private.matching_status(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('enabled',coalesce(p.enabled,false),
    'eligible_from_round_date',p.eligible_from_round_date,
    'allow_second_chances',coalesce(p.allow_second_chances,true),
    'second_chances_disclosure_version',p.second_chances_disclosure_version,
    'revision',coalesce(p.revision,0))
  from (select 1) x left join private.matching_participation p on p.user_id=p_user;
$$;
create function public.get_matching_participation() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  return private.matching_status(private.matching_verified_user()) || jsonb_build_object(
    'required_disclosure_version','second-chances-v1',
    'second_chances_notice','Allow second chances defaults to ON. If enabled in a future release, both people must permit a single rematch at least 30 days after the previous conversation expires. This setting does not start matching.',
    'matching_execution_available',false);
end $$;

create function private.matching_bump_revision() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  new.revision := old.revision + 1;
  new.updated_at := clock_timestamp();
  return new;
end $$;
create trigger matching_participation_revision before update on private.matching_participation
for each row execute function private.matching_bump_revision();
create trigger matching_account_revision before update on private.matching_account_state
for each row execute function private.matching_bump_revision();
create trigger matching_block_revision before update on private.user_blocks
for each row execute function private.matching_bump_revision();

-- One short transaction gate now; no computation/scheduling/publication attached.
create function private.matching_write_gate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin perform pg_catalog.pg_advisory_xact_lock(2101,1); return null; end $$;
create trigger matching_profile_gate before update on public.profiles
for each statement execute function private.matching_write_gate();
create trigger matching_preferences_gate before insert or update on public.dating_preferences
for each statement execute function private.matching_write_gate();

create function private.matching_source_revision() returns trigger
language plpgsql security definer set search_path = '' as $$
declare u uuid; t timestamptz := clock_timestamp();
begin
  if tg_table_name='profiles' then
    if row(new.birth_date,new.gender,new.onboarding_completed_at) is not distinct from
       row(old.birth_date,old.gender,old.onboarding_completed_at) then return new; end if;
    u := new.id;
  else
    if tg_op='UPDATE' then
      if row(new.preferred_genders,new.min_age,new.max_age,new.relationship_intention) is not distinct from
         row(old.preferred_genders,old.min_age,old.max_age,old.relationship_intention) then return new; end if;
    end if;
    u := new.user_id;
  end if;
  -- Never creates a participation row or enrolls a user. A revision fences future snapshots.
  update private.matching_participation set eligible_from_round_date =
    case when enabled then greatest(eligible_from_round_date,private.matching_next_round(t)) else eligible_from_round_date end
    where user_id=u;
  return new;
end $$;
create trigger matching_profile_source after update on public.profiles
for each row execute function private.matching_source_revision();
create trigger matching_preferences_source after insert or update on public.dating_preferences
for each row execute function private.matching_source_revision();

create function private.matching_change(p_action text,p_expected_revision bigint,p_request_id uuid,
  p_disclosure text default null,p_value boolean default null,p_target uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid; p private.matching_participation; a private.matching_account_state;
  r private.operation_receipts; h text; result jsonb; t timestamptz; changed integer;
begin
  u := private.matching_verified_user();
  if p_action is null or p_action not in ('start','pause','resume','second_chances','block','unblock')
     or p_expected_revision is null or p_expected_revision < 0 or p_request_id is null then
    raise exception using errcode='22023',message='A valid action, revision and request ID are required.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(2101,1);
  h := encode(sha256(convert_to(jsonb_build_array(p_action,p_expected_revision,p_disclosure,p_value,p_target)::text,'UTF8')),'hex');
  select * into r from private.operation_receipts where actor_id=u and operation_name=p_action and idempotency_key=p_request_id;
  if found then
    if r.request_hash<>h then raise exception using errcode='22023',message='Request ID already represents a different request.'; end if;
    return r.outcome;
  end if;
  insert into private.matching_participation(user_id) values(u) on conflict do nothing;
  select * into p from private.matching_participation where user_id=u for update;
  if p.revision<>p_expected_revision then raise exception using errcode='40001',message='Matching settings changed. Reload before retrying.'; end if;
  t := clock_timestamp(); -- after serialization, never browser input / transaction-start time
  if p_action in ('start','resume') then
    select * into a from private.matching_account_state where user_id=u for update;
    if not found or a.safety_excluded or a.suspended_at is not null or a.deleting_at is not null then
      raise exception using errcode='42501',message='Matching is unavailable for this account. Contact support.';
    end if;
    if not exists(select 1 from public.profiles where id=u and onboarding_completed_at is not null
      and first_name is not null and gender is not null and city is not null
      and birth_date <= ((t at time zone 'Europe/Bucharest')::date - interval '18 years')::date
      and extract(year from age((t at time zone 'Europe/Bucharest')::date,birth_date)) <= 120) then
      raise exception using errcode='22023',message='Complete an eligible adult profile before starting matching.';
    end if;
    if not exists(select 1 from public.dating_preferences where user_id=u) then
      raise exception using errcode='22023',message='Save Dating Preferences before starting matching.';
    end if;
    if p_action='start' and p_disclosure is distinct from 'second-chances-v1' then
      raise exception using errcode='22023',message='Review the second-chances disclosure before starting.';
    end if;
    if p_action='resume' and p.first_started_at is null then
      raise exception using errcode='22023',message='Select Start Matching before using Resume.';
    end if;
    if not p.enabled then
      update private.matching_participation set enabled=true,eligible_from_round_date=private.matching_next_round(t),
        first_started_at=coalesce(first_started_at,t),second_chances_disclosure_version='second-chances-v1' where user_id=u;
    end if;
  elsif p_action='pause' then
    -- Even a no-op Pause fences an in-flight Start using the previous revision.
    -- Replaying the same request ID returns its receipt without another increment.
    update private.matching_participation set enabled=false where user_id=u;
  elsif p_action='second_chances' then
    if p_value is null or p_disclosure is distinct from 'second-chances-v1' then
      raise exception using errcode='22023',message='Review the second-chances disclosure and choose a setting.';
    end if;
    if p.allow_second_chances is distinct from p_value or p.second_chances_disclosure_version is distinct from p_disclosure then
      update private.matching_participation set allow_second_chances=p_value,second_chances_disclosure_version=p_disclosure where user_id=u;
    end if;
  else
    if p_target is null or p_target=u then raise exception using errcode='22023',message='A different account is required.'; end if;
    if not exists(select 1 from auth.users where id=p_target and deleted_at is null) then
      raise exception using errcode='22023',message='Account unavailable.';
    end if;
    if p_action='block' then
      insert into private.user_blocks(blocker_id,blocked_id) values(u,p_target)
      on conflict(blocker_id,blocked_id) do update set active=true where not private.user_blocks.active;
    else
      update private.user_blocks set active=false where blocker_id=u and blocked_id=p_target and active;
    end if;
    get diagnostics changed = row_count;
    if changed>0 then
      update private.matching_participation set updated_at=t where user_id=u;
      -- Existing target snapshots must also become stale. Missing rows never gain safety clearance.
      update private.matching_account_state set updated_at=t where user_id=p_target;
    end if;
  end if;
  result := private.matching_status(u);
  insert into private.operation_receipts(actor_id,operation_name,idempotency_key,request_hash,outcome)
    values(u,p_action,p_request_id,h,result);
  return result;
end $$;

create function public.start_matching(expected_revision bigint,request_id uuid,disclosure_version text)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.matching_change('start',expected_revision,request_id,disclosure_version);
$$;
create function public.pause_matching(expected_revision bigint,request_id uuid)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.matching_change('pause',expected_revision,request_id);
$$;
create function public.resume_matching(expected_revision bigint,request_id uuid)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.matching_change('resume',expected_revision,request_id);
$$;
create function public.set_matching_second_chances(allowed boolean,expected_revision bigint,request_id uuid,disclosure_version text)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.matching_change('second_chances',expected_revision,request_id,disclosure_version,allowed);
$$;
create function public.block_matching_user(target_user_id uuid,expected_revision bigint,request_id uuid)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.matching_change('block',expected_revision,request_id,null,null,target_user_id);
$$;
create function public.unblock_matching_user(target_user_id uuid,expected_revision bigint,request_id uuid)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.matching_change('unblock',expected_revision,request_id,null,null,target_user_id);
$$;
create function public.get_matching_blocks() returns table(blocked_user_id uuid)
language plpgsql security definer set search_path = '' as $$
declare u uuid := private.matching_verified_user();
begin return query select blocked_id from private.user_blocks where blocker_id=u and active order by blocked_id; end $$;

create function private.matching_set_account_state(p_user uuid,p_expected_revision bigint,
  p_suspended_at timestamptz,p_deleting_at timestamptz,p_safety_excluded boolean)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v bigint;
begin
  perform private.matching_require_backend();
  perform pg_catalog.pg_advisory_xact_lock(2101,1);
  select revision into v from private.matching_account_state where user_id=p_user for update;
  if p_expected_revision is null or coalesce(v,0)<>p_expected_revision or p_safety_excluded is null then
    raise exception using errcode='40001',message='Safety state changed or invalid. Reload before retrying.';
  end if;
  insert into private.matching_account_state(user_id,suspended_at,deleting_at,safety_excluded)
    values(p_user,p_suspended_at,p_deleting_at,p_safety_excluded)
  on conflict(user_id) do update set suspended_at=excluded.suspended_at,deleting_at=excluded.deleting_at,safety_excluded=excluded.safety_excluded
  returning revision into v;
  if p_safety_excluded or p_suspended_at is not null or p_deleting_at is not null then
    update private.matching_participation set enabled=false where user_id=p_user;
  end if;
  return v;
end $$;

create function private.matching_append_event(p_round uuid,p_operation uuid,p_stage text,p_state text,
  p_duration_ms bigint default null,p_failure_category text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  perform private.matching_require_backend();
  insert into private.matching_events(round_id,operation_id,stage,state,eligible_count,edge_count,pair_count,duration_ms,failure_category,validation_status)
  select id,p_operation,p_stage,p_state,eligible_count,edge_count,pair_count,p_duration_ms,p_failure_category,validation_status
    from private.matching_rounds where id=p_round returning id into v;
  if v is null then raise exception using errcode='22023',message='Round unavailable.'; end if;
  return v;
end $$;

-- Revoke default function EXECUTE without touching existing signup/onboarding functions.
do $$ declare f record; begin
  for f in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where (n.nspname='private' and p.proname like 'matching_%') or
      (n.nspname='public' and p.proname in ('get_matching_participation','start_matching','pause_matching','resume_matching','set_matching_second_chances','block_matching_user','unblock_matching_user','get_matching_blocks')) loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role',f.signature);
  end loop;
end $$;
grant execute on function private.matching_change(text,bigint,uuid,text,boolean,uuid) to authenticated;
grant execute on function public.get_matching_participation(), public.start_matching(bigint,uuid,text),
  public.pause_matching(bigint,uuid),public.resume_matching(bigint,uuid),public.set_matching_second_chances(boolean,bigint,uuid,text),
  public.block_matching_user(uuid,bigint,uuid),public.unblock_matching_user(uuid,bigint,uuid),public.get_matching_blocks() to authenticated;
grant usage on schema private to service_role;
grant execute on function private.matching_set_account_state(uuid,bigint,timestamptz,timestamptz,boolean),
  private.matching_append_event(uuid,uuid,text,text,bigint,text) to service_role;
