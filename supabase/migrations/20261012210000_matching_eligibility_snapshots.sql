-- Phase 2.2: immutable admission history and SHADOW ONLY snapshots.
-- No assignments, productive outcomes, publication ledger or scheduler.
select pg_catalog.pg_advisory_xact_lock(2101,1);

create function private.matching_history_now() returns timestamptz
language sql volatile set search_path='' as $$ select clock_timestamp() $$;

create table private.matching_history_epoch (
  singleton boolean primary key default true check(singleton),
  enabled_at timestamptz not null check(isfinite(enabled_at))
);
insert into private.matching_history_epoch values(true,private.matching_history_now());

create table private.matching_input_heads (
  user_id uuid primary key references auth.users(id) on delete cascade,
  first_admitted_at timestamptz not null,
  version bigint not null check(version>0)
);
create table private.matching_input_versions (
  user_id uuid not null references auth.users(id) on delete cascade,
  version bigint not null check(version>0),
  admitted_at timestamptz not null check(isfinite(admitted_at)),
  facts jsonb not null check(jsonb_typeof(facts)='object'),
  primary key(user_id,version)
);
create index matching_input_cutoff on private.matching_input_versions(user_id,admitted_at desc,version desc);

create table private.matching_round_consents (
  round_id uuid not null references private.matching_rounds(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete cascade,
  revision bigint not null check(revision>0),
  admitted_at timestamptz not null check(isfinite(admitted_at)),
  approved boolean not null,
  min_age integer, max_age integer,
  intent_flexibility boolean not null default false,
  primary key(round_id,user_id,revision),
  check((min_age is null)=(max_age is null)),
  check(min_age is null or (min_age>=18 and max_age<=120 and min_age<=max_age)),
  check(approved or (min_age is null and not intent_flexibility))
);
create index matching_consents_user on private.matching_round_consents(user_id,round_id,revision desc);

alter table private.matching_rounds add column shadow_snapshot_at timestamptz;
alter table private.matching_rounds add column shadow_participant_count integer check(shadow_participant_count>=0);

create table private.matching_round_participants (
  round_id uuid not null references private.matching_rounds(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete cascade,
  input_version bigint not null,
  input_generation bigint not null check(input_generation>0),
  consent_revision bigint,
  age integer,
  gender text check(gender in ('man','woman','non_binary','self_describe','prefer_not_to_say')),
  preferred_genders text[], min_age integer, max_age integer,
  relationship_intention text check(relationship_intention in ('long_term','casual','figuring_out')),
  intent_flexibility boolean not null default false,
  blocked_ids uuid[] not null default '{}',
  cutoff_eligible boolean not null,
  exclusion_reason text check(exclusion_reason in ('not_enrolled','profile','preferences','safety','auth','consent_stale')),
  withdrawn_at timestamptz,
  withdrawal_reason text check(withdrawal_reason in ('input_changed','consent_withdrawn')),
  waiting_days integer check(waiting_days>=0),
  recent_assignments integer check(recent_assignments>=0),
  fairness_integrity text not null default 'publication_ledger_unavailable' check(fairness_integrity='publication_ledger_unavailable'),
  outcome text not null default 'pending' check(outcome='pending'),
  primary key(round_id,user_id),
  foreign key(user_id,input_version) references private.matching_input_versions(user_id,version) deferrable initially deferred,
  check((withdrawn_at is null)=(withdrawal_reason is null)),
  check(cutoff_eligible=(exclusion_reason is null)),
  check(waiting_days is null and recent_assignments is null)
);
create index matching_participants_user on private.matching_round_participants(user_id,round_id);

-- Empty search path; no birthday/name/email in the worker-facing participant row.
create function private.matching_current_facts(u uuid) returns jsonb
language sql volatile security definer set search_path='' as $$
 select jsonb_build_object(
  'birth_date',p.birth_date,'gender',p.gender,
  'profile_complete',coalesce(p.onboarding_completed_at is not null and p.first_name is not null and p.city is not null,false),
  'preferences',case when d.user_id is null then null else jsonb_build_object('preferred_genders',d.preferred_genders,'min_age',d.min_age,'max_age',d.max_age,'relationship_intention',d.relationship_intention) end,
  'enabled',coalesce(m.enabled,false),'eligible_from',m.eligible_from_round_date,
  'participation_revision',coalesce(m.revision,0),'second_chances',coalesce(m.allow_second_chances,true),'disclosure',m.second_chances_disclosure_version,
  'safety_present',s.user_id is not null,'safety_revision',s.revision,
  'restricted',s.user_id is null or s.safety_excluded or s.suspended_at is not null or s.deleting_at is not null,
  'confirmed',a.email_confirmed_at is not null,'anonymous',coalesce(a.is_anonymous,true),
  'deleted',a.deleted_at is not null,'banned_until',a.banned_until,
  'blocked_ids',coalesce((select jsonb_agg(x.peer order by x.peer) from (
    select blocked_id as peer from private.user_blocks where blocker_id=u and active
    union select blocker_id from private.user_blocks where blocked_id=u and active
  ) x),'[]'::jsonb))
 from auth.users a left join public.profiles p on p.id=a.id
 left join public.dating_preferences d on d.user_id=a.id
 left join private.matching_participation m on m.user_id=a.id
 left join private.matching_account_state s on s.user_id=a.id where a.id=u
$$;

-- READ COMMITTED is required: after waiting for the gate, statements must see
-- the last committed writer, not a snapshot taken before that writer committed.
create or replace function private.matching_write_gate() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if current_setting('transaction_isolation')<>'read committed' then
   raise exception using errcode='25000',message='Matching input writes require READ COMMITTED.';
 end if;
 perform pg_catalog.pg_advisory_xact_lock(2101,1);
 return null;
end $$;

-- Existing UPDATE/INSERT gates remain. Fill missing operations and source tables.
create trigger matching_profile_extra_gate before insert or delete on public.profiles
for each statement execute function private.matching_write_gate();
create trigger matching_preferences_extra_gate before delete on public.dating_preferences
for each statement execute function private.matching_write_gate();
create trigger matching_auth_gate before insert or update or delete on auth.users
for each statement execute function private.matching_write_gate();
create trigger matching_participation_gate before insert or update or delete on private.matching_participation
for each statement execute function private.matching_write_gate();
create trigger matching_safety_gate before insert or update or delete on private.matching_account_state
for each statement execute function private.matching_write_gate();
create trigger matching_blocks_gate before insert or update or delete on private.user_blocks
for each statement execute function private.matching_write_gate();
create trigger matching_consents_gate before insert on private.matching_round_consents
for each statement execute function private.matching_write_gate();

create function private.matching_history_immutable() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 -- Honor existing Auth erasure cascades; this is not a new erasure API/policy.
 if tg_op='DELETE' and not exists(select 1 from auth.users where id=old.user_id) then return old; end if;
 raise exception using errcode='42501',message='Matching history is immutable.';
end $$;
create trigger matching_versions_immutable before update or delete on private.matching_input_versions
for each row execute function private.matching_history_immutable();
create trigger matching_consents_immutable before update or delete on private.matching_round_consents
for each row execute function private.matching_history_immutable();

create function private.matching_capture_input(u uuid) returns void
language plpgsql security definer set search_path='' as $$
declare f jsonb; last private.matching_input_versions; t timestamptz;
begin
 perform pg_catalog.pg_advisory_xact_lock(2101,1);
 f:=private.matching_current_facts(u);
 if f is null then return; end if; -- Auth deletion: no fabricated version.
 select * into last from private.matching_input_versions where user_id=u order by version desc limit 1;
 if last.facts=f then return; end if;
 t:=private.matching_history_now();
 if last.admitted_at>t then raise exception using errcode='22023',message='Matching admission clock moved backwards.'; end if;
 insert into private.matching_input_versions values(u,coalesce(last.version,0)+1,t,f);
 insert into private.matching_input_heads values(u,t,coalesce(last.version,0)+1)
 on conflict(user_id) do update set version=excluded.version;
 update private.matching_round_participants p set withdrawn_at=t,withdrawal_reason='input_changed'
 from private.matching_rounds r where p.round_id=r.id and p.user_id=u and p.withdrawn_at is null
   and r.published_at is null and r.state in ('scheduled','snapshot_ready') and t>=r.cutoff_at;
end $$;

create function private.matching_capture_source() returns trigger
language plpgsql security definer set search_path='' as $$
declare row_data jsonb;
begin
 row_data:=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
 if tg_table_name='user_blocks' then
   perform private.matching_capture_input((row_data->>'blocker_id')::uuid);
   perform private.matching_capture_input((row_data->>'blocked_id')::uuid);
 else
   perform private.matching_capture_input(coalesce(row_data->>'user_id',row_data->>'id')::uuid);
 end if;
 return null;
end $$;
-- z-prefix runs after existing source revision and signup hooks.
create trigger zz_matching_history after insert or update or delete on auth.users
for each row execute function private.matching_capture_source();
create trigger zz_matching_history after insert or update or delete on public.profiles
for each row execute function private.matching_capture_source();
create trigger zz_matching_history after insert or update or delete on public.dating_preferences
for each row execute function private.matching_capture_source();
create trigger zz_matching_history after insert or update or delete on private.matching_participation
for each row execute function private.matching_capture_source();
create trigger zz_matching_history after insert or update or delete on private.matching_account_state
for each row execute function private.matching_capture_source();
create trigger zz_matching_history after insert or update or delete on private.user_blocks
for each row execute function private.matching_capture_source();

-- Baseline NOW only: never evidence for a cutoff predating activation.
do $$ declare u uuid; begin
 for u in select id from auth.users order by id loop perform private.matching_capture_input(u); end loop;
end $$;
-- A valid round cutoff must follow completion of ALL baseline rows.
update private.matching_history_epoch set enabled_at=private.matching_history_now();

create function private.matching_snapshot_frozen() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' and not exists(select 1 from auth.users where id=old.user_id) then return old; end if;
 if tg_op='UPDATE' and
   (to_jsonb(new)-array['withdrawn_at','withdrawal_reason'])=(to_jsonb(old)-array['withdrawn_at','withdrawal_reason'])
   and old.withdrawn_at is null and new.withdrawn_at is not null then return new; end if;
 raise exception using errcode='42501',message='Frozen shadow inputs cannot be rewritten.';
end $$;
create trigger matching_snapshot_frozen before update or delete on private.matching_round_participants
for each row execute function private.matching_snapshot_frozen();

create function public.set_matching_round_consent(p_date date,p_expected_revision bigint,
 p_approved boolean,p_min_age integer,p_max_age integer,p_intent_flexibility boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid; t timestamptz; r private.matching_rounds; c private.matching_round_consents; d public.dating_preferences;
begin
 u:=private.matching_verified_user();
 if current_setting('transaction_isolation')<>'read committed' then raise exception using errcode='25000',message='READ COMMITTED required.'; end if;
 perform pg_catalog.pg_advisory_xact_lock(2101,1);
 t:=private.matching_history_now();
 if p_date is null or not isfinite(p_date) or p_expected_revision is null or p_expected_revision<0
   or p_approved is null or p_intent_flexibility is null then
   raise exception using errcode='22023',message='Invalid round consent.';
 end if;
 if p_approved then
   if p_date<>private.matching_next_round(t) then raise exception using errcode='22023',message='Choose the next available round.'; end if;
   select * into d from public.dating_preferences where user_id=u;
   if not found or (p_min_age is null)<>(p_max_age is null)
     or (p_min_age is not null and (p_min_age<18 or p_max_age>120 or p_min_age>d.min_age or p_max_age<d.max_age or p_min_age>p_max_age)) then
     raise exception using errcode='22023',message='Invalid temporary preference range.';
   end if;
   insert into private.matching_rounds(round_date,policy_version) values(p_date,'phase-2.2-shadow') on conflict(round_date) do nothing;
 elsif p_min_age is not null or p_max_age is not null or p_intent_flexibility then
   raise exception using errcode='22023',message='Withdrawal must remove temporary permissions.';
 end if;
 select * into r from private.matching_rounds where round_date=p_date for update;
 if not found or r.published_at is not null or r.state not in ('scheduled','snapshot_ready') then
   raise exception using errcode='22023',message='Round unavailable for consent.';
 end if;
 select * into c from private.matching_round_consents where round_id=r.id and user_id=u order by revision desc limit 1;
 if coalesce(c.revision,0)<>p_expected_revision then raise exception using errcode='40001',message='Consent changed. Reload before retrying.'; end if;
 if p_approved and t>=r.cutoff_at then raise exception using errcode='22023',message='Round consent cutoff passed.'; end if;
 insert into private.matching_round_consents values(r.id,u,coalesce(c.revision,0)+1,t,p_approved,p_min_age,p_max_age,p_intent_flexibility);
 if not p_approved then
   update private.matching_round_participants set withdrawn_at=t,withdrawal_reason='consent_withdrawn'
   where round_id=r.id and user_id=u and withdrawn_at is null;
 end if;
 return jsonb_build_object('round_date',p_date,'revision',coalesce(c.revision,0)+1,'approved',p_approved,
   'min_age',p_min_age,'max_age',p_max_age,'intent_flexibility',p_intent_flexibility);
end $$;

create function public.get_matching_round_consent(p_date date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=private.matching_verified_user(); c private.matching_round_consents;
begin
 select x.* into c from private.matching_round_consents x join private.matching_rounds r on r.id=x.round_id
 where r.round_date=p_date and x.user_id=u order by x.revision desc limit 1;
 return jsonb_build_object('round_date',p_date,'revision',coalesce(c.revision,0),'approved',coalesce(c.approved,false),
   'min_age',c.min_age,'max_age',c.max_age,'intent_flexibility',coalesce(c.intent_flexibility,false));
end $$;

create function private.matching_prepare_shadow(p_date date,p_generation bigint default 1)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r private.matching_rounds; h private.matching_input_heads; v private.matching_input_versions;
 c private.matching_round_consents; latest_c private.matching_round_consents;
 f jsonb; d jsonb; a integer; reason text; wt timestamptz; wr text; t timestamptz; total integer; eligible integer; digest text;
begin
 perform private.matching_require_backend();
 if current_setting('transaction_isolation')<>'read committed' then raise exception using errcode='25000',message='READ COMMITTED required.'; end if;
 perform pg_catalog.pg_advisory_xact_lock(2101,1);
 t:=private.matching_history_now();
 if p_date is null or not isfinite(p_date) or p_generation is null or p_generation<1 then raise exception using errcode='22023',message='Invalid shadow request.'; end if;
 insert into private.matching_rounds(round_date,policy_version) values(p_date,'phase-2.2-shadow') on conflict(round_date) do nothing;
 select * into r from private.matching_rounds where round_date=p_date for update;
 if r.input_generation<>p_generation then raise exception using errcode='40001',message='Obsolete snapshot generation.'; end if;
 if r.published_at is not null or r.state not in ('scheduled','snapshot_ready') or r.policy_version<>'phase-2.2-shadow' then
   raise exception using errcode='22023',message='Unsupported shadow round lifecycle.';
 end if;
 if t<r.cutoff_at or t>r.stale_at or r.cutoff_at<=(select enabled_at from private.matching_history_epoch) then
   raise exception using errcode='22023',message='Cutoff outside supported history or preparation window.';
 end if;
 -- Check the complete tracked population, not merely a selected eligible subset.
 if exists(select 1 from auth.users au left join private.matching_input_heads ih on ih.user_id=au.id where ih.user_id is null) then
   raise exception using errcode='22023',message='Missing matching history head.';
 end if;
 for h in select * from private.matching_input_heads order by user_id loop
   if (select count(*) from private.matching_input_versions where user_id=h.user_id)<>h.version
     or not exists(select 1 from private.matching_input_versions where user_id=h.user_id and version=1 and admitted_at=h.first_admitted_at)
     or not exists(select 1 from private.matching_input_versions where user_id=h.user_id and version=h.version and facts=private.matching_current_facts(h.user_id)) then
     raise exception using errcode='22023',message='Incomplete or inconsistent matching history.';
   end if;
 end loop;
 if r.shadow_snapshot_at is not null then
   if r.state<>'snapshot_ready' or (select count(*) from private.matching_round_participants where round_id=r.id)<>r.shadow_participant_count
     or exists(select 1 from private.matching_round_participants where round_id=r.id and input_generation<>p_generation) then
     raise exception using errcode='22023',message='Incomplete shadow snapshot.';
   end if;
   return jsonb_build_object('round_id',r.id,'generation',p_generation,'digest',r.input_digest,'shadow_only',true,'fairness_ready',false);
 end if;
 if exists(select 1 from private.matching_round_participants where round_id=r.id) then raise exception using errcode='22023',message='Partial snapshot rejected.'; end if;
 for h in select * from private.matching_input_heads where first_admitted_at<r.cutoff_at order by user_id loop
   select * into v from private.matching_input_versions where user_id=h.user_id and admitted_at<r.cutoff_at order by admitted_at desc,version desc limit 1;
   if not found then raise exception using errcode='22023',message='Missing cutoff history.'; end if;
   f:=v.facts; d:=f->'preferences'; reason:=null; wt:=null; wr:=null;
   a:=extract(year from age(p_date,(f->>'birth_date')::date));
   if not (f->>'confirmed')::boolean or (f->>'anonymous')::boolean or (f->>'deleted')::boolean or (f->>'banned_until')::timestamptz>r.cutoff_at then reason:='auth';
   elsif (f->>'restricted')::boolean then reason:='safety';
   elsif not (f->>'enabled')::boolean or (f->>'eligible_from')::date>p_date or f->>'eligible_from' is null then reason:='not_enrolled';
   elsif not (f->>'profile_complete')::boolean or a is null or a<18 or a>120 or f->>'gender' is null then reason:='profile';
   elsif d is null or d='null'::jsonb then reason:='preferences'; end if;
   select * into c from private.matching_round_consents where round_id=r.id and user_id=h.user_id and admitted_at<r.cutoff_at order by revision desc limit 1;
   select * into latest_c from private.matching_round_consents where round_id=r.id and user_id=h.user_id order by revision desc limit 1;
   if c.approved and c.min_age is not null and (c.min_age>(d->>'min_age')::integer or c.max_age<(d->>'max_age')::integer) then reason:=coalesce(reason,'consent_stale'); end if;
   if h.version>v.version then wt:=t; wr:='input_changed'; end if;
   if latest_c.revision>coalesce(c.revision,0) and not latest_c.approved then wt:=t; wr:='consent_withdrawn'; end if;
   insert into private.matching_round_participants(round_id,user_id,input_version,input_generation,consent_revision,
     age,gender,preferred_genders,min_age,max_age,relationship_intention,intent_flexibility,blocked_ids,
     cutoff_eligible,exclusion_reason,withdrawn_at,withdrawal_reason)
   values(r.id,h.user_id,v.version,p_generation,c.revision,a,f->>'gender',
     case when jsonb_typeof(d->'preferred_genders')='array' then array(select jsonb_array_elements_text(d->'preferred_genders')) end,
     case when c.approved and c.min_age is not null then c.min_age else (d->>'min_age')::integer end,
     case when c.approved and c.max_age is not null then c.max_age else (d->>'max_age')::integer end,
     d->>'relationship_intention',coalesce(c.approved and c.intent_flexibility,false),
     array(select jsonb_array_elements_text(f->'blocked_ids'))::uuid[],reason is null,reason,wt,wr);
 end loop;
 select count(*),count(*) filter(where cutoff_eligible and withdrawn_at is null),
   encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(p) order by user_id),'[]'::jsonb)::text,'UTF8')),'hex')
 into total,eligible,digest from private.matching_round_participants p where round_id=r.id;
 -- 128 is a hard guard only, not verified production capacity. Never truncate.
 if eligible>128 then raise exception using errcode='54000',message='Shadow pool exceeds solver safety guard.'; end if;
 update private.matching_rounds set state='snapshot_ready',shadow_snapshot_at=t,shadow_participant_count=total,
   eligible_count=eligible,input_digest=digest,validation_status='not_run' where id=r.id;
 return jsonb_build_object('round_id',r.id,'generation',p_generation,'digest',digest,'shadow_only',true,'fairness_ready',false);
end $$;

-- Explicit new-object privileges only; preserve existing Auth/onboarding grants.
do $$ declare n text; begin
 foreach n in array array['matching_history_epoch','matching_input_heads','matching_input_versions','matching_round_consents','matching_round_participants'] loop
   execute format('alter table private.%I enable row level security',n);
   execute format('revoke all on table private.%I from public,anon,authenticated,service_role',n);
 end loop;
end $$;
revoke all on function private.matching_history_now(),private.matching_current_facts(uuid),
 private.matching_history_immutable(),private.matching_capture_input(uuid),private.matching_capture_source(),
 private.matching_snapshot_frozen(),
 private.matching_prepare_shadow(date,bigint),public.set_matching_round_consent(date,bigint,boolean,integer,integer,boolean),
 public.get_matching_round_consent(date) from public,anon,authenticated,service_role;
grant execute on function private.matching_prepare_shadow(date,bigint) to service_role;
grant execute on function public.set_matching_round_consent(date,bigint,boolean,integer,integer,boolean),
 public.get_matching_round_consent(date) to authenticated;
