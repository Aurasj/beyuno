-- Phase 4.0: separate release origin. Legacy synthetic receipts/provenance stay intact.
select pg_advisory_xact_lock(2101,1);
create role matching_contract_worker nologin noinherit;
-- Supabase's local postgres owner is not a superuser; only it may assume this role.
grant matching_contract_worker to postgres;
grant usage on schema private to matching_contract_worker;

create table private.operational_boundary (
 singleton boolean primary key default true check(singleton),
 production_enabled boolean not null default false check(not production_enabled),
 fixture_floor timestamptz not null default clock_timestamp()
);
insert into private.operational_boundary(singleton) values(true);
create table private.operational_test_scopes (
 id uuid primary key default gen_random_uuid(),
 root_round uuid not null unique references private.matching_shadow_scopes(round_id) on delete restrict,
 first_date date not null, clock_at timestamptz not null,
 elapsed boolean not null default false, clock_anchor timestamptz not null default clock_timestamp()
);
create table private.operational_rounds (
 round_id uuid primary key references private.matching_rounds(id) on delete restrict,
 scope_id uuid references private.operational_test_scopes(id) on delete restrict,
 mode text not null check(mode in('contract_test','production')),
 state text not null default 'new' check(state in('new','leased','ready','completed','failed','cancelled')),
 generation bigint not null default 1 check(generation>0), fence bigint not null default 0 check(fence>=0),
 worker uuid, lease_until timestamptz, attempts integer not null default 0 check(attempts between 0 and 10),
 solver_digest text check(solver_digest ~ '^[0-9a-f]{64}$'),
 input_digest text check(input_digest ~ '^[0-9a-f]{64}$'), payload jsonb, result jsonb,
 result_digest text check(result_digest ~ '^[0-9a-f]{64}$'), request_id uuid,
 check((mode='contract_test')=(scope_id is not null))
);
create index operational_rounds_due on private.operational_rounds(state,round_id);
create table private.operational_baselines (
 user_id uuid primary key references auth.users(id) on delete restrict,
 scope_id uuid not null references private.operational_test_scopes(id) on delete restrict,
 first_date date not null, origin text not null check(origin='verified_new_test_account')
);
create table private.operational_fairness_heads (
 user_id uuid primary key references private.operational_baselines(user_id) on delete restrict,
 through_date date not null, waiting_days bigint not null check(waiting_days>=0), revision bigint not null check(revision>=0)
);
create table private.operational_inputs (
 round_id uuid not null references private.operational_rounds(round_id) on delete restrict,
 user_id uuid not null references private.operational_baselines(user_id) on delete restrict,
 input_version bigint not null, consent_revision bigint not null, disclosure_revision bigint not null,
 cutoff_eligible boolean not null, candidate jsonb not null,
 primary key(round_id,user_id)
);
create table private.operational_releases (
 id uuid primary key default gen_random_uuid(),
 round_id uuid not null unique references private.operational_rounds(round_id) on delete restrict,
 request_id uuid not null, request_hash text not null check(request_hash ~ '^[0-9a-f]{64}$'),
 generation bigint not null, fence bigint not null, admitted_at timestamptz not null,
 expires_at timestamptz not null, pair_count integer not null check(pair_count>=0),
 input_digest text not null, result_digest text not null,
 check(expires_at>admitted_at), unique(id,round_id,admitted_at)
);
-- A tagged common FK target, not a replacement for the synthetic receipt subtype.
create table private.matching_release_authorities (
 id uuid primary key, round_id uuid not null unique references private.matching_rounds(id) on delete restrict,
 published_at timestamptz not null,
 origin text not null check(origin in('synthetic_fixture','operational')),
 synthetic_id uuid, operational_id uuid,
 check((origin='synthetic_fixture' and synthetic_id is not null and synthetic_id=id and operational_id is null)
    or (origin='operational' and operational_id is not null and operational_id=id and synthetic_id is null)),
 foreign key(synthetic_id,round_id,published_at) references private.matching_release_receipts(id,round_id,published_at) on delete restrict,
 foreign key(operational_id,round_id,published_at) references private.operational_releases(id,round_id,admitted_at) on delete restrict,
 unique(id,round_id,published_at)
);
insert into private.matching_release_authorities
 select id,round_id,published_at,'synthetic_fixture',id,null from private.matching_release_receipts;
create table private.operational_outcomes (
 round_id uuid not null references private.operational_rounds(round_id) on delete restrict,
 user_id uuid not null references private.operational_baselines(user_id) on delete restrict,
 round_date date not null,
 outcome text not null check(outcome in('published','eligible_unmatched','ineligible','withdrawn','failed','cancelled')),
 match_id uuid references private.published_assignments(match_id) on delete restrict,
 release_id uuid references private.operational_releases(id) on delete restrict,
 primary key(round_id,user_id), unique(user_id,round_date),
 check((outcome='published')=(match_id is not null)),
 check((outcome in('published','eligible_unmatched','ineligible','withdrawn'))=(release_id is not null))
);
create index operational_outcomes_recent on private.operational_outcomes(user_id,round_date) include(outcome,match_id);

create function private.operational_guard(rid uuid) returns void language plpgsql security definer set search_path='' as $$
declare r private.operational_rounds;s private.operational_test_scopes;begin
 if current_setting('role')<>'matching_contract_worker' and not(session_user='postgres' and current_setting('role')='none') then
  raise exception using errcode='42501',message='Operational backend required';end if;
 select * into r from private.operational_rounds where round_id=rid;
 if r.round_id is null then raise exception using errcode='42501',message='Operational scope required';end if;
 if r.mode='production' then
  -- Sealed OFF. A later separately approved migration/capability is required.
  if not coalesce((select production_enabled from private.operational_boundary where singleton),false) then
   raise exception using errcode='42501',message='Production publication disabled';end if;
 else
  select * into s from private.operational_test_scopes where id=r.scope_id;
  perform private.synthetic_publication_provenance(s.root_round);
  if not exists(select 1 from private.matching_shadow_scopes x cross join private.operational_boundary b
    where x.round_id=s.root_round and x.fixture_started_at>=b.fixture_floor) then
   raise exception using errcode='42501',message='Fresh operational fixture required';end if;
 end if;
end$$;
create function private.operational_now(rid uuid) returns timestamptz language plpgsql security definer set search_path='' as $$
declare s private.operational_test_scopes;begin
 select s0.* into s from private.operational_rounds r join private.operational_test_scopes s0 on s0.id=r.scope_id where r.round_id=rid;
 if not found then return clock_timestamp();end if;
 perform private.synthetic_publication_provenance(s.root_round);
 return s.clock_at+case when s.elapsed then clock_timestamp()-s.clock_anchor else interval '0' end;
end$$;
create function private.operational_origin(release uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from private.matching_release_authorities where id=release and origin='operational')
$$;
create function private.operational_member(cid uuid) returns void language plpgsql security definer set search_path='' as $$
declare r private.operational_rounds;s private.operational_test_scopes;m private.daily_matches;begin
 select * into m from private.daily_matches where conversation_id=cid;
 select o.* into r from private.operational_rounds o join private.operational_releases p on p.round_id=o.round_id
  where p.id=m.release_id and p.admitted_at=m.published_at and p.expires_at=m.expires_at and o.state='completed';
 if r.round_id is null then raise exception using errcode='42501',message='Relationship unavailable';end if;
 if r.mode='production' then
  if not coalesce((select production_enabled from private.operational_boundary where singleton),false) then
   raise exception using errcode='42501',message='Relationship unavailable';end if;
 else
  select * into s from private.operational_test_scopes where id=r.scope_id;
  perform private.synthetic_publication_provenance(s.root_round);
  if not exists(select 1 from private.matching_shadow_scopes where round_id=s.root_round
     and m.user_low=any(fixture_users) and m.user_high=any(fixture_users)) then
   raise exception using errcode='42501',message='Relationship unavailable';end if;
 end if;
end$$;
create function private.operational_release_bridge() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then delete from private.matching_release_authorities where id=old.id;return old;end if;
 if tg_table_name='matching_release_receipts' then
  insert into private.matching_release_authorities values(new.id,new.round_id,new.published_at,'synthetic_fixture',new.id,null);
 else
  insert into private.matching_release_authorities values(new.id,new.round_id,new.admitted_at,'operational',null,new.id);
 end if;
 return new;
end$$;
create trigger operational_release_bridge after insert on private.matching_release_receipts for each row execute function private.operational_release_bridge();
create trigger operational_release_bridge_delete before delete on private.matching_release_receipts for each row execute function private.operational_release_bridge();
create trigger operational_release_bridge after insert on private.operational_releases for each row execute function private.operational_release_bridge();
create trigger operational_release_bridge_delete before delete on private.operational_releases for each row execute function private.operational_release_bridge();
alter table private.daily_matches drop constraint daily_matches_release_id_round_id_published_at_fkey;
alter table private.daily_matches add constraint daily_matches_release_authority_fkey foreign key(release_id,round_id,published_at)
 references private.matching_release_authorities(id,round_id,published_at) on delete restrict;
alter table private.published_assignments drop constraint published_assignments_release_id_fkey;
alter table private.published_assignments add constraint published_assignments_release_authority_fkey foreign key(release_id)
 references private.matching_release_authorities(id) on delete restrict;

-- Preserve the original authorization bodies, then dispatch by a constrained origin.
alter function private.lifecycle_effective_now(uuid) rename to legacy_lifecycle_effective_now;
create function private.lifecycle_effective_now(mid uuid) returns timestamptz language plpgsql security definer set search_path='' as $$
declare rid uuid;begin
 select round_id into rid from private.daily_matches where id=mid and private.operational_origin(release_id);
 if found then return private.operational_now(rid);end if;
 return private.legacy_lifecycle_effective_now(mid);
end$$;
alter function private.lifecycle_authorize(uuid,uuid) rename to legacy_lifecycle_authorize;
create function private.lifecycle_authorize(cid uuid,u uuid) returns private.daily_matches language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from private.daily_matches where conversation_id=cid and private.operational_origin(release_id)) then
  perform private.operational_member(cid);
 end if;
 return private.legacy_lifecycle_authorize(cid,u);
end$$;
alter function private.messaging_authorize(uuid,uuid) rename to legacy_messaging_authorize;
create function private.messaging_authorize(cid uuid,u uuid) returns private.daily_matches language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from private.daily_matches where conversation_id=cid and private.operational_origin(release_id)) then
  return private.lifecycle_authorize(cid,u);
 end if;
 return private.legacy_messaging_authorize(cid,u);
end$$;

create function private.operational_deadline_insert() returns trigger language plpgsql security definer set search_path='' as $$
declare r private.matching_rounds;p private.operational_releases;begin
 select * into r from private.matching_rounds where id=new.round_id;
 select * into p from private.operational_releases where id=new.release_id and round_id=r.id;
 perform private.operational_guard(r.id);
 if p.id is null or r.deadline_policy<>'daily-fixed-expiration-v2' or new.published_at is distinct from p.admitted_at
 or p.admitted_at<r.planned_publish_at or p.admitted_at>=r.stale_at
 or p.expires_at is distinct from private.round_deadline(r.id,p.admitted_at)
 or (new.expiration_local_date is not null and new.expiration_local_date<>r.round_date+1) then
  raise exception using errcode='23514',message='Invalid operational deadline';end if;
 new.expiration_local_date:=r.round_date+1;return new;
end$$;
-- The unchanged synthetic trigger still handles EVERY non-operational insertion.
drop trigger aa_daily_deadline_insert on private.daily_matches;
create trigger aa_daily_deadline_insert before insert on private.daily_matches for each row
 when(not private.operational_origin(new.release_id)) execute function private.daily_deadline_insert();
create trigger aa_operational_deadline_insert before insert on private.daily_matches for each row
 when(private.operational_origin(new.release_id)) execute function private.operational_deadline_insert();

create function private.operational_immutable() returns trigger language plpgsql set search_path='' as $$begin
 raise exception using errcode='42501',message='Operational evidence is immutable';end$$;
create trigger operational_immutable before update on private.operational_releases for each row execute function private.operational_immutable();
create trigger operational_immutable before update on private.matching_release_authorities for each row execute function private.operational_immutable();
create trigger operational_immutable before update on private.operational_outcomes for each row execute function private.operational_immutable();
create trigger operational_immutable before update on private.operational_inputs for each row execute function private.operational_immutable();
create trigger operational_immutable before update on private.operational_baselines for each row execute function private.operational_immutable();

do $$declare t text;f record;begin
 foreach t in array array['operational_boundary','operational_test_scopes','operational_rounds','operational_baselines','operational_fairness_heads',
 'operational_inputs','operational_releases','matching_release_authorities','operational_outcomes'] loop
  execute format('alter table private.%I enable row level security',t);
  execute format('revoke all on private.%I from public,anon,authenticated,service_role,matching_shadow_worker,photo_storage_backend,matching_contract_worker',t);
 end loop;
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private'
 and (p.proname like 'operational_%' or p.proname in('legacy_lifecycle_effective_now','legacy_lifecycle_authorize','legacy_messaging_authorize','lifecycle_effective_now','lifecycle_authorize','messaging_authorize')) loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role,matching_shadow_worker,photo_storage_backend,matching_contract_worker',f.signature);
 end loop;
end$$;
