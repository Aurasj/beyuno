-- Phase 3.1.3D. Forward-only informed enrollment; NO legacy enrollment/backfill.
select pg_advisory_xact_lock(2101,1);

create function private.disclosure_notice_version() returns text language sql immutable set search_path='' as $$select 'profile-disclosure-notice-v1'::text$$;
-- Canonical versioned notice body is appended below, before any public use.
create table private.disclosure_notice_sessions (
 id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users(id) on delete restrict,
 notice_version text not null,notice_digest text not null,preview_digest text not null,
 enrollment_revision bigint not null check(enrollment_revision>=0),created_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null,used_at timestamptz,check(expires_at>created_at)
);
create index disclosure_notice_sessions_user on private.disclosure_notice_sessions(user_id,created_at);
create table private.disclosure_enrollment_events (
 user_id uuid not null references auth.users(id) on delete restrict,revision bigint not null check(revision>0),
 active boolean not null,policy_version text not null,notice_version text,origin text not null,
 occurred_at timestamptz not null,admitted_at timestamptz not null,
 primary key(user_id,revision)
);
create index disclosure_events_cutoff on private.disclosure_enrollment_events(user_id,admitted_at desc,revision desc);
create table private.disclosure_enrollment_receipts (
 user_id uuid not null references auth.users(id) on delete restrict,request_id uuid not null,
 request_hash text not null,outcome jsonb not null,created_at timestamptz not null default clock_timestamp(),
 primary key(user_id,request_id)
);
alter table private.profile_disclosure_enrollments alter column fixture_round drop not null;
alter table private.profile_disclosure_enrollments add column origin text not null default 'synthetic_fixture' check(origin in('synthetic_fixture','informed_self'));
alter table private.profile_disclosure_enrollments add column notice_version text;
alter table private.profile_disclosure_enrollments add column preview_digest text;
alter table private.profile_disclosure_enrollments add column notice_session_id uuid references private.disclosure_notice_sessions(id) on delete restrict;
alter table private.profile_disclosure_enrollments add constraint disclosure_origin_evidence check(
 (origin='synthetic_fixture' and fixture_round is not null and notice_version is null and notice_session_id is null and preview_digest is null)
 or (origin='informed_self' and fixture_round is null and notice_version is not null and notice_session_id is not null and preview_digest is not null));
comment on table private.profile_disclosure_enrollments is 'Explicit current enrollment only. No legacy inference. Informed self enrollment references a served versioned notice and profile preview; synthetic provisioning remains owner/provenance restricted.';

create function private.disclosure_profile_eligible(u uuid) returns boolean language sql volatile security definer set search_path='' as $$
 select exists(select 1 from auth.users a join public.profiles p on p.id=a.id join private.matching_account_state s on s.user_id=a.id
 where a.id=u and a.email_confirmed_at is not null and not a.is_anonymous and a.deleted_at is null
 and (a.banned_until is null or a.banned_until<=clock_timestamp()) and p.onboarding_completed_at is not null
 and p.first_name is not null and p.gender is not null and p.city is not null
 and extract(year from age((clock_timestamp() at time zone 'Europe/Bucharest')::date,p.birth_date)) between 18 and 120
 and s.suspended_at is null and s.deleting_at is null and not s.safety_excluded)
$$;
create function private.disclosure_preview(u uuid) returns jsonb language sql volatile security definer set search_path='' as $$
 select jsonb_strip_nulls(jsonb_build_object('first_name',p.first_name,
 'age',extract(year from age((clock_timestamp() at time zone 'Europe/Bucharest')::date,p.birth_date))::integer,
 'bio',nullif(btrim(p.bio),''),'interests',coalesce((select selected_ids from private.profile_interests where user_id=u),'{}'::text[])))
 from public.profiles p where p.id=u
$$;
create function private.profile_disclosure_active(u uuid,rid uuid default null) returns boolean
language sql volatile security definer set search_path='' as $$
 select exists(select 1 from private.profile_disclosure_enrollments e where e.user_id=u and e.revoked_at is null
 and e.policy_version='automatic-profile-disclosure-v1' and
 ((e.origin='informed_self' and e.notice_version=private.disclosure_notice_version())
 or (e.origin='synthetic_fixture' and (rid is null or e.fixture_round=rid))))
$$;
-- Preserve the existing private synthetic clocks. Browsers cannot select or
-- override these; ordinary accounts always use server matching admission time.
create function private.disclosure_admission_now(u uuid) returns timestamptz
language plpgsql security definer set search_path='' as $$
declare rid uuid;begin
 select s.round_id into rid from private.matching_shadow_scopes s join private.synthetic_publication_scopes p on p.round_id=s.round_id
 where u=any(s.fixture_users);
 if found then perform private.synthetic_publication_provenance(rid);return private.synthetic_publication_now(rid);end if;
 return private.matching_history_now();
end$$;
create function private.disclosure_revision_at(u uuid,t timestamptz) returns bigint
language sql volatile security definer set search_path='' as $$
 select coalesce((select case when active and policy_version='automatic-profile-disclosure-v1'
 and (origin='synthetic_fixture' or notice_version=private.disclosure_notice_version()) then revision else 0 end
 from private.disclosure_enrollment_events where user_id=u and admitted_at<t order by admitted_at desc,revision desc limit 1),0)
$$;
create function private.disclosure_fixture_user(u uuid) returns boolean language sql volatile security definer set search_path='' as $$
 select exists(select 1 from private.matching_shadow_scopes s join auth.users a on a.id=u
 cross join private.synthetic_publication_boundary b where b.singleton and u=any(s.fixture_users)
 and s.baseline='new_synthetic_zero' and s.fixture_started_at>=b.fixture_floor
 and a.created_at>=s.fixture_started_at and a.created_at>=b.fixture_floor
 and a.email=a.id::text||'@worker-fixture.invalid')
$$;

create function public.get_my_profile_disclosure_enrollment() returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=private.matching_verified_user();e private.profile_disclosure_enrollments;begin
 perform private.lifecycle_gate();select * into e from private.profile_disclosure_enrollments where user_id=u;
 return jsonb_build_object('notice_version',private.disclosure_notice_version(),'active',private.profile_disclosure_active(u),
 'revision',coalesce(e.revision,0),'accepted_at',e.accepted_at,'revoked_at',e.revoked_at);
end$$;

create function public.get_profile_disclosure_notice() returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=private.matching_verified_user();token uuid;deadline timestamptz;preview jsonb;eligible boolean;
 status jsonb;notice jsonb;begin
 perform private.lifecycle_gate();status:=public.get_my_profile_disclosure_enrollment();
 preview:=coalesce(private.disclosure_preview(u),'{}'::jsonb);notice:=private.disclosure_notice();eligible:=private.disclosure_profile_eligible(u);
 if eligible then
  deadline:=clock_timestamp()+interval '10 minutes';
  insert into private.disclosure_notice_sessions(user_id,notice_version,notice_digest,preview_digest,enrollment_revision,expires_at)
  values(u,private.disclosure_notice_version(),private.worker_hash(notice),private.worker_hash(preview),(status->>'revision')::bigint,deadline) returning id into token;
 end if;
 return jsonb_build_object('notice_version',private.disclosure_notice_version(),'notice',notice,'preview',preview,
 'eligible',eligible,'token',token,'expires_at',deadline,'enrollment',status);
end$$;

create or replace function private.profile_disclosure_enrollment_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare n private.disclosure_notice_sessions;u uuid;begin
 perform private.lifecycle_gate();
 if tg_op='DELETE' then
  if session_user<>'postgres' or current_setting('role')<>'none' or not private.disclosure_fixture_user(old.user_id) then
   raise exception using errcode='42501',message='Trusted exact fixture cleanup required.';
  end if;return old;
 end if;
 if tg_op='UPDATE' then
  if new.user_id<>old.user_id then raise exception using errcode='42501',message='Enrollment owner is immutable.';end if;
  if old.revoked_at is null and new.revoked_at is not null and
   (to_jsonb(new)-array['revoked_at','revision'])=(to_jsonb(old)-array['revoked_at','revision']) then
   new.revoked_at:=clock_timestamp();new.revision:=old.revision+1;return new;
  end if;
  if old.revoked_at is null or new.revoked_at is not null or new.notice_session_id is not distinct from old.notice_session_id then
   raise exception using errcode='42501',message='A fresh affirmative enrollment is required.';
  end if;
 end if;
 if new.origin='synthetic_fixture' then
  if tg_op<>'INSERT' or session_user<>'postgres' or current_setting('role')<>'none' then
   raise exception using errcode='42501',message='Trusted synthetic enrollment required.';
  end if;
  perform private.synthetic_publication_provenance(new.fixture_round);
  if not exists(select 1 from private.matching_shadow_scopes where round_id=new.fixture_round and new.user_id=any(fixture_users)) then
   raise exception using errcode='42501',message='Trusted synthetic enrollment required.';
  end if;
 else
  u:=private.matching_verified_user();
  select * into n from private.disclosure_notice_sessions where id=new.notice_session_id for update;
  if u<>new.user_id or n.user_id is distinct from u or n.used_at is not null or n.expires_at<=clock_timestamp()
   or n.notice_version<>private.disclosure_notice_version() or new.notice_version is distinct from n.notice_version
   or n.notice_digest<>private.worker_hash(private.disclosure_notice()) or new.preview_digest is distinct from n.preview_digest
   or n.preview_digest<>private.worker_hash(private.disclosure_preview(u)) or not private.disclosure_profile_eligible(u)
   or n.enrollment_revision<>(case when tg_op='INSERT' then 0 else old.revision end) then
   raise exception using errcode='42501',message='Review the current notice and profile preview again.';
  end if;
 end if;
 new.accepted_at:=clock_timestamp();new.revoked_at:=null;new.revision:=case when tg_op='INSERT' then 1 else old.revision+1 end;
 return new;
end$$;

create function public.enroll_profile_disclosure(p_notice_version text,p_notice_token uuid,p_expected_revision bigint,p_request_id uuid,p_confirm boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=private.matching_verified_user();n private.disclosure_notice_sessions;prior private.profile_disclosure_enrollments;
 receipt private.disclosure_enrollment_receipts;h text;outcome jsonb;
begin
 perform private.lifecycle_gate();
 if p_notice_version is distinct from private.disclosure_notice_version() or p_confirm is distinct from true
 or p_notice_token is null or p_request_id is null or p_expected_revision is null or p_expected_revision<0 then
  raise exception using errcode='22023',message='Review the current notice and affirm your choice.';
 end if;
 h:=private.worker_hash(jsonb_build_array(p_notice_version,p_notice_token,p_expected_revision,p_confirm));
 select * into receipt from private.disclosure_enrollment_receipts where user_id=u and request_id=p_request_id;
 if found then
  if receipt.request_hash<>h then raise exception using errcode='22023',message='Request ID conflict.';end if;
  return receipt.outcome; -- Original receipt NEVER performs a second enrollment.
 end if;
 select * into prior from private.profile_disclosure_enrollments where user_id=u for update;
 select * into n from private.disclosure_notice_sessions where id=p_notice_token for update;
 if coalesce(prior.revision,0)<>p_expected_revision or n.user_id is distinct from u or n.used_at is not null
 or n.enrollment_revision<>p_expected_revision or n.expires_at<=clock_timestamp() or private.profile_disclosure_active(u) then
  raise exception using errcode='40001',message='Enrollment changed. Review the current notice again.';
 end if;
 if prior.user_id is null then
  insert into private.profile_disclosure_enrollments(user_id,policy_version,fixture_round,accepted_at,revision,origin,notice_version,preview_digest,notice_session_id)
  values(u,'automatic-profile-disclosure-v1',null,clock_timestamp(),1,'informed_self',p_notice_version,n.preview_digest,n.id);
 else
  update private.profile_disclosure_enrollments set fixture_round=null,accepted_at=clock_timestamp(),revoked_at=null,origin='informed_self',
  notice_version=p_notice_version,preview_digest=n.preview_digest,notice_session_id=n.id where user_id=u;
 end if;
 update private.disclosure_notice_sessions set used_at=clock_timestamp() where id=n.id;
 outcome:=public.get_my_profile_disclosure_enrollment();
 insert into private.disclosure_enrollment_receipts(user_id,request_id,request_hash,outcome) values(u,p_request_id,h,outcome);
 return outcome;
end$$;

create function private.disclosure_enrollment_changed() returns trigger
language plpgsql security definer set search_path='' as $$
declare t timestamptz:=private.disclosure_admission_now(new.user_id);
begin
 if exists(select 1 from private.disclosure_enrollment_events where user_id=new.user_id and admitted_at>t) then
  raise exception using errcode='22023',message='Disclosure admission clock moved backwards.';
 end if;
 insert into private.disclosure_enrollment_events values(new.user_id,new.revision,new.revoked_at is null,
 new.policy_version,new.notice_version,new.origin,clock_timestamp(),t);
 update private.matching_round_participants p set withdrawn_at=t,withdrawal_reason='input_changed'
 from private.matching_rounds r where r.id=p.round_id and p.user_id=new.user_id and p.withdrawn_at is null
 and r.published_at is null and r.state in('scheduled','snapshot_ready') and t>=r.cutoff_at;
 return null;
end$$;
create trigger disclosure_enrollment_changed after insert or update on private.profile_disclosure_enrollments
 for each row execute function private.disclosure_enrollment_changed();
-- Share existing publication-before-source boundary and whole-round cancellation.
create trigger zz_synthetic_publication_before_source before insert or update or delete on private.profile_disclosure_enrollments
 for each row execute function private.synthetic_publication_before_source();
create trigger zz_synthetic_publication_invalidate after insert or update or delete on private.profile_disclosure_enrollments
 for each row execute function private.synthetic_publication_invalidate();

create function private.disclosure_event_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' and session_user='postgres' and current_setting('role')='none' and private.disclosure_fixture_user(old.user_id) then return old;end if;
 raise exception using errcode='42501',message='Disclosure history is immutable.';
end$$;
create trigger disclosure_event_guard before update or delete on private.disclosure_enrollment_events for each row execute function private.disclosure_event_guard();
create or replace function private.profile_disclosure_cleanup_fixture(rid uuid) returns void
language plpgsql security definer set search_path='' as $$
declare users uuid[];begin
 if session_user<>'postgres' or current_setting('role')<>'none' then raise exception using errcode='42501',message='Trusted exact fixture cleanup required.';end if;
 perform private.lifecycle_gate();select fixture_users into users from private.matching_shadow_scopes where round_id=rid for update;
 if users is null or exists(select 1 from unnest(users) u where not private.disclosure_fixture_user(u)) then
  raise exception using errcode='42501',message='Registered new fixture scope required.';
 end if;
 -- No exception for older identities, mixed scopes or browser-selected owners.
 delete from private.profile_disclosure_enrollments where user_id=any(users);
 delete from private.disclosure_enrollment_receipts where user_id=any(users);
 delete from private.disclosure_enrollment_events where user_id=any(users);
 delete from private.disclosure_notice_sessions where user_id=any(users);
end$$;

alter table private.matching_round_participants add column disclosure_revision bigint not null default 0 check(disclosure_revision>=0);
alter table private.matching_round_participants drop constraint matching_round_participants_exclusion_reason_check;
alter table private.matching_round_participants add constraint matching_round_participants_exclusion_reason_check
 check(exclusion_reason in('not_enrolled','profile','preferences','safety','auth','consent_stale','active_temporary','disclosure_unenrolled'));

-- Remaining forward replacements, canonical notice and explicit grants follow.

create function private.disclosure_notice() returns jsonb language sql immutable set search_path='' as $$select '{"title":"Let the conversation reveal a little more","paragraphs":["With your choice to enroll, eligible details from your dating profile become available automatically at Levels 1–3. There is no confirmation button at each milestone.","Only the other authorized participant in your conversation can receive these details. Your conversations and messages do not become public.","Please leave contact details, precise locations and sensitive information out of your biography and other profile text.","Someone may remember or save information they have viewed. Withdrawing stops future authorized disclosure, but cannot reliably retrieve or erase what another person has already seen.","Reaching Level 4 never makes photographs visible automatically. Photo sharing will require separate affirmative approval from both people for that particular conversation. Photo sharing is not available yet."],"milestones":[{"level":1,"total":5,"each":2,"fields":"Your selected interests and hobbies"},{"level":2,"total":10,"each":4,"fields":"Your first name and computed age, plus interests"},{"level":3,"total":15,"each":6,"fields":"Your short biography, plus earlier details"},{"level":4,"total":20,"each":8,"fields":"Photo-sharing eligibility only; photographs stay locked"}],"choice":"I have reviewed this notice and my profile preview, and choose automatic profile disclosure.","pause":"Pausing future matching does not withdraw disclosure from an existing authorized conversation. You can withdraw disclosure separately here."}'::jsonb$$;

-- Extend new snapshot rows only; preserve immutable historical input facts.
create or replace function private.lifecycle_snapshot_exclusions() returns trigger
language plpgsql security definer set search_path='' as $$
declare cutoff timestamptz;target timestamptz;policy text;begin
 select cutoff_at,planned_publish_at,deadline_policy into cutoff,target,policy from private.matching_rounds where id=new.round_id;
 new.eligibility_semantics:=case when policy='daily-fixed-expiration-v2' then policy else 'provisional-target-v1' end;
 select max(upper(p.active_during)) into new.prior_temporary_expires_at from private.match_participants p
 join private.published_assignments a on a.match_id=p.match_id where p.user_id=new.user_id and p.active_during @> cutoff;
 new.disclosure_revision:=private.disclosure_revision_at(new.user_id,cutoff);
 if new.disclosure_revision=0 or not private.profile_disclosure_active(new.user_id)
 or new.disclosure_revision is distinct from (select revision from private.profile_disclosure_enrollments where user_id=new.user_id) then
  new.cutoff_eligible:=false;new.exclusion_reason:=coalesce(new.exclusion_reason,'disclosure_unenrolled');
 end if;
 -- Fixed daily chats end at target. Legacy late 24h chats stay excluded, never shortened.
 if new.prior_temporary_expires_at>target then
  new.cutoff_eligible:=false;new.exclusion_reason:=coalesce(new.exclusion_reason,'active_temporary');
 end if;
 new.excluded_pair_ids:=array(select peer from (
  select case when user_low=new.user_id then user_high else user_low end peer from private.pair_history where new.user_id in(user_low,user_high)
  union select case when user_low=new.user_id then user_high else user_low end from private.connections where new.user_id in(user_low,user_high)
 ) x order by peer);
 return new;
end$$;

create or replace function private.worker_dataset(rid uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare s private.matching_shadow_scopes; r private.matching_rounds; p private.matching_round_participants;
 h private.matching_input_heads; u uuid; candidates jsonb:='[]'; edges jsonb; blocked jsonb; recent integer;
begin
 perform private.precompute_history_check(rid);
 select * into s from private.matching_shadow_scopes where round_id=rid;
 select * into r from private.matching_rounds where id=rid;
 if s.round_id is null or r.policy_version<>'phase-2.2-shadow' or r.shadow_snapshot_at is null
  or r.published_at is not null or r.state<>'snapshot_ready' then raise exception using errcode='22023',message='Synthetic shadow scope required.'; end if;
 if s.simulated_at<r.cutoff_at or s.simulated_at>r.stale_at then raise exception using errcode='22023',message='Shadow round outside time window.'; end if;
 if cardinality(s.fixture_users)<>(select count(distinct x) from unnest(s.fixture_users) x)
 or exists(select 1 from unnest(s.fixture_users) x left join auth.users a on a.id=x where a.id is null or a.created_at is null or a.created_at<s.fixture_started_at)
 or (select count(*) from private.matching_round_participants where round_id=rid)<>r.shadow_participant_count then
  raise exception using errcode='22023',message='Incomplete synthetic roster or snapshot.';
 end if;
 -- No fabricated initial fairness: only newly-created synthetic identities, with
 -- no other worker round or completed unmatched history. Later real history is blocked.
 if exists(select 1 from private.matching_shadow_scopes other where other.round_id<>rid and other.fixture_users && s.fixture_users)
 or exists(select 1 from private.matching_round_participants p2 join private.matching_rounds r2 on r2.id=p2.round_id
   where p2.user_id=any(s.fixture_users) and r2.id<>rid and r2.state='completed') then
  raise exception using errcode='22023',message='Fairness reconciliation unavailable.';
 end if;
 foreach u in array s.fixture_users loop
  select * into h from private.matching_input_heads where user_id=u;
  select * into p from private.matching_round_participants where round_id=rid and user_id=u;
  if h.user_id is null or p.user_id is null
   or (select count(*) from private.matching_input_versions where user_id=u)<>h.version
   or not exists(select 1 from private.matching_input_versions where user_id=u and version=h.version and facts=private.matching_current_facts(u))
   or p.input_version is distinct from (select version from private.matching_input_versions where user_id=u and admitted_at<r.cutoff_at order by version desc limit 1) then
    raise exception using errcode='22023',message='Incomplete or inconsistent cutoff history.';
  end if;
  -- New snapshots record provisional eligibility explicitly; no adapter resurrection.
  if not p.cutoff_eligible or not private.profile_disclosure_active(u) or p.disclosure_revision is distinct from (select revision from private.profile_disclosure_enrollments where user_id=u) or p.withdrawn_at is not null or h.version<>p.input_version
   or exists(select 1 from private.matching_round_consents where round_id=rid and user_id=u and revision>coalesce(p.consent_revision,0))
   or not exists(select 1 from private.matching_participation where user_id=u and enabled and eligible_from_round_date<=r.round_date)
   or not exists(select 1 from private.matching_account_state where user_id=u and suspended_at is null and deleting_at is null and not safety_excluded)
   or exists(select 1 from auth.users where id=u and (deleted_at is not null or is_anonymous or email_confirmed_at is null or banned_until>s.simulated_at))
   or exists(select 1 from private.match_participants mp join private.daily_matches m on m.id=mp.match_id
     where mp.user_id=u and (mp.active_during @> r.cutoff_at and m.expires_at>r.planned_publish_at
       or mp.active_during && tstzrange(greatest(s.simulated_at,r.planned_publish_at),
       private.round_deadline(rid,greatest(s.simulated_at,r.planned_publish_at)),'[)'))) then continue; end if;
  select coalesce(jsonb_agg(peer order by peer),'[]') into blocked from (
   select case when blocker_id=u then blocked_id else blocker_id end peer from private.user_blocks where active and u in(blocker_id,blocked_id)
   union select case when user_low=u then user_high else user_low end from private.pair_history where u in(user_low,user_high)
   union select case when user_low=u then user_high else user_low end from private.connections where u in(user_low,user_high)
   union select unnest(p.blocked_ids)
  ) peers;
  select count(*) into recent from private.published_assignments a join private.matching_release_receipts rr on rr.id=a.release_id
   where u in(a.user_low,a.user_high) and a.round_date>=r.round_date-7 and a.round_date<r.round_date and rr.source='synthetic_fixture';
  candidates:=candidates||jsonb_build_array(jsonb_build_object('id',u,'age',p.age,'gender',p.gender,'preferred_genders',array(select x from unnest(p.preferred_genders) x order by x),
   'min_age',p.min_age,'max_age',p.max_age,'intention',p.relationship_intention,'flex',p.intent_flexibility,
   'excluded_ids',blocked,'waitingDays',0,'recentMatchCount',recent));
 end loop;
 select coalesce(jsonb_agg(v order by v->>'id'),'[]') into candidates from jsonb_array_elements(candidates) v;
 if jsonb_array_length(candidates)>s.capacity or jsonb_array_length(candidates)>128 then raise exception using errcode='54000',message='Shadow capacity exceeded.'; end if;
 select coalesce(jsonb_agg(jsonb_build_array(a->>'id',b->>'id') order by a->>'id',b->>'id'),'[]') into edges
 from jsonb_array_elements(candidates) a cross join jsonb_array_elements(candidates) b
 where a->>'id'<b->>'id' and a->'preferred_genders' ? (b->>'gender') and b->'preferred_genders' ? (a->>'gender')
 and (a->>'age')::integer between (b->>'min_age')::integer and (b->>'max_age')::integer
 and (b->>'age')::integer between (a->>'min_age')::integer and (a->>'max_age')::integer
 and not a->'excluded_ids' ? (b->>'id') and not b->'excluded_ids' ? (a->>'id')
 and (a->>'intention'=b->>'intention' or a->>'intention'='figuring_out' or b->>'intention'='figuring_out' or (a->>'flex')::boolean and (b->>'flex')::boolean);
 return jsonb_build_object('schema','shadow-v1','policy','phase-2.4-shadow','round_id',rid,'round_date',r.round_date,
  'roster_count',cardinality(s.fixture_users),'eligible_count',jsonb_array_length(candidates),'capacity',s.capacity,'candidates',candidates,'edges',edges)
  ||case when r.deadline_policy='daily-fixed-expiration-v2' then jsonb_build_object('deadline_policy',r.deadline_policy) else '{}'::jsonb end;
end $$;

create or replace function private.precompute_dataset(rid uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare s private.matching_shadow_scopes; r private.matching_rounds; p private.matching_round_participants;
 h private.matching_input_heads; u uuid; candidates jsonb:='[]'; edges jsonb; blocked jsonb; recent integer; f jsonb; d jsonb; c private.matching_round_consents; derived_age integer;
begin
 perform private.precompute_history_check(rid);
 select * into s from private.matching_shadow_scopes where round_id=rid;
 select * into r from private.matching_rounds where id=rid;
 if s.round_id is null or r.policy_version<>'phase-2.2-shadow' or r.shadow_snapshot_at is not null
  or r.published_at is not null or r.state<>'scheduled' then raise exception using errcode='22023',message='Synthetic shadow scope required.'; end if;
 if s.simulated_at>=r.cutoff_at or (s.simulated_at at time zone 'Europe/Bucharest')::date<>r.round_date then raise exception using errcode='22023',message='Shadow round outside time window.'; end if;
 if cardinality(s.fixture_users)<>(select count(distinct x) from unnest(s.fixture_users) x)
 or exists(select 1 from unnest(s.fixture_users) x left join auth.users a on a.id=x where a.id is null or a.created_at is null or a.created_at<s.fixture_started_at)
  then
  raise exception using errcode='22023',message='Incomplete synthetic roster or snapshot.';
 end if;
 -- No fabricated initial fairness: only newly-created synthetic identities, with
 -- no other worker round or completed unmatched history. Later real history is blocked.
 if exists(select 1 from private.matching_shadow_scopes other where other.round_id<>rid and other.fixture_users && s.fixture_users)
 or exists(select 1 from private.matching_round_participants p2 join private.matching_rounds r2 on r2.id=p2.round_id
   where p2.user_id=any(s.fixture_users) and r2.id<>rid and r2.state='completed') then
  raise exception using errcode='22023',message='Fairness reconciliation unavailable.';
 end if;
 foreach u in array s.fixture_users loop
  select * into h from private.matching_input_heads where user_id=u;
  f:=private.matching_current_facts(u); d:=f->'preferences';
  derived_age:=extract(year from age(r.round_date,(f->>'birth_date')::date));
  select * into c from private.matching_round_consents where round_id=rid and user_id=u order by revision desc limit 1;
  p.user_id:=u; p.input_version:=h.version; p.consent_revision:=c.revision;
  p.age:=derived_age; p.gender:=f->>'gender';
  p.preferred_genders:=array(select jsonb_array_elements_text(d->'preferred_genders'));
  p.min_age:=case when c.approved and c.min_age is not null then c.min_age else (d->>'min_age')::integer end;
  p.max_age:=case when c.approved and c.max_age is not null then c.max_age else (d->>'max_age')::integer end;
  p.relationship_intention:=d->>'relationship_intention'; p.intent_flexibility:=coalesce(c.approved and c.intent_flexibility,false);
  p.blocked_ids:=array(select jsonb_array_elements_text(f->'blocked_ids'))::uuid[];
  p.cutoff_eligible:=coalesce((f->>'confirmed')::boolean and not (f->>'anonymous')::boolean and not (f->>'deleted')::boolean
   and not (f->>'restricted')::boolean and (f->>'enabled')::boolean and (f->>'eligible_from')::date<=r.round_date
   and (f->>'profile_complete')::boolean and derived_age between 18 and 120 and p.gender is not null and d<>'null'::jsonb
   and not(coalesce(c.approved,false) and c.min_age is not null and (c.min_age>(d->>'min_age')::integer or c.max_age<(d->>'max_age')::integer)),false);
  if h.user_id is null or p.user_id is null
   or (select count(*) from private.matching_input_versions where user_id=u)<>h.version
   or not exists(select 1 from private.matching_input_versions where user_id=u and version=h.version and facts=private.matching_current_facts(u))
   or not exists(select 1 from private.matching_input_versions where user_id=u and version=1 and admitted_at=h.first_admitted_at) then
    raise exception using errcode='22023',message='Incomplete or inconsistent cutoff history.';
  end if;
  -- New snapshots record provisional eligibility explicitly; no adapter resurrection.
  if not p.cutoff_eligible or not private.profile_disclosure_active(u) or p.withdrawn_at is not null or h.version<>p.input_version
   or exists(select 1 from private.matching_round_consents where round_id=rid and user_id=u and revision>coalesce(p.consent_revision,0))
   or not exists(select 1 from private.matching_participation where user_id=u and enabled and eligible_from_round_date<=r.round_date)
   or not exists(select 1 from private.matching_account_state where user_id=u and suspended_at is null and deleting_at is null and not safety_excluded)
   or exists(select 1 from auth.users where id=u and (deleted_at is not null or is_anonymous or email_confirmed_at is null or banned_until>s.simulated_at))
   or exists(select 1 from private.match_participants mp join private.daily_matches m on m.id=mp.match_id
     where mp.user_id=u and (mp.active_during @> r.cutoff_at and m.expires_at>r.planned_publish_at
       or mp.active_during && tstzrange(greatest(s.simulated_at,r.planned_publish_at),
       private.round_deadline(rid,greatest(s.simulated_at,r.planned_publish_at)),'[)'))) then continue; end if;
  select coalesce(jsonb_agg(peer order by peer),'[]') into blocked from (
   select case when blocker_id=u then blocked_id else blocker_id end peer from private.user_blocks where active and u in(blocker_id,blocked_id)
   union select case when user_low=u then user_high else user_low end from private.pair_history where u in(user_low,user_high)
   union select case when user_low=u then user_high else user_low end from private.connections where u in(user_low,user_high)
   union select unnest(p.blocked_ids)
  ) peers;
  select count(*) into recent from private.published_assignments a join private.matching_release_receipts rr on rr.id=a.release_id
   where u in(a.user_low,a.user_high) and a.round_date>=r.round_date-7 and a.round_date<r.round_date and rr.source='synthetic_fixture';
  candidates:=candidates||jsonb_build_array(jsonb_build_object('id',u,'age',p.age,'gender',p.gender,'preferred_genders',array(select x from unnest(p.preferred_genders) x order by x),
   'min_age',p.min_age,'max_age',p.max_age,'intention',p.relationship_intention,'flex',p.intent_flexibility,
   'excluded_ids',blocked,'waitingDays',0,'recentMatchCount',recent));
 end loop;
 select coalesce(jsonb_agg(v order by v->>'id'),'[]') into candidates from jsonb_array_elements(candidates) v;
 if jsonb_array_length(candidates)>s.capacity or jsonb_array_length(candidates)>128 then raise exception using errcode='54000',message='Shadow capacity exceeded.'; end if;
 select coalesce(jsonb_agg(jsonb_build_array(a->>'id',b->>'id') order by a->>'id',b->>'id'),'[]') into edges
 from jsonb_array_elements(candidates) a cross join jsonb_array_elements(candidates) b
 where a->>'id'<b->>'id' and a->'preferred_genders' ? (b->>'gender') and b->'preferred_genders' ? (a->>'gender')
 and (a->>'age')::integer between (b->>'min_age')::integer and (b->>'max_age')::integer
 and (b->>'age')::integer between (a->>'min_age')::integer and (a->>'max_age')::integer
 and not a->'excluded_ids' ? (b->>'id') and not b->'excluded_ids' ? (a->>'id')
 and (a->>'intention'=b->>'intention' or a->>'intention'='figuring_out' or b->>'intention'='figuring_out' or (a->>'flex')::boolean and (b->>'flex')::boolean);
 return jsonb_build_object('schema','shadow-v1','policy','phase-2.4-shadow','round_id',rid,'round_date',r.round_date,
  'roster_count',cardinality(s.fixture_users),'eligible_count',jsonb_array_length(candidates),'capacity',s.capacity,'candidates',candidates,'edges',edges)
  ||case when r.deadline_policy='daily-fixed-expiration-v2' then jsonb_build_object('deadline_policy',r.deadline_policy) else '{}'::jsonb end;
end $$;

create or replace function private.worker_evidence(rid uuid) returns text language sql security definer set search_path='' as $$
 select private.worker_hash(jsonb_build_object(
  'disclosure',(select jsonb_agg(to_jsonb(e) order by user_id) from private.profile_disclosure_enrollments e where user_id=any(s.fixture_users)),
 'heads',(select jsonb_agg(to_jsonb(h) order by user_id) from private.matching_input_heads h where user_id=any(s.fixture_users)),
  'consents',(select jsonb_agg(to_jsonb(c) order by user_id,revision) from private.matching_round_consents c where round_id=rid and user_id=any(s.fixture_users)),
  'matches',(select jsonb_agg(to_jsonb(m) order by id) from private.daily_matches m where user_low=any(s.fixture_users) or user_high=any(s.fixture_users)),
  'connections',(select jsonb_agg(to_jsonb(c) order by id) from private.connections c where user_low=any(s.fixture_users) or user_high=any(s.fixture_users))))
 from private.matching_shadow_scopes s where round_id=rid
$$;

create or replace function private.synthetic_publication_sources(rid uuid) returns text
language sql security definer set search_path='' as $$
 select private.worker_hash(jsonb_build_object(
 'disclosure',(select jsonb_agg(to_jsonb(e) order by user_id) from private.profile_disclosure_enrollments e where user_id=any(s.fixture_users)),
 'heads',(select jsonb_agg(to_jsonb(h) order by user_id) from private.matching_input_heads h where user_id=any(s.fixture_users)),
 'consents',(select jsonb_agg(to_jsonb(c) order by user_id,revision) from private.matching_round_consents c where round_id=rid)))
 from private.matching_shadow_scopes s where round_id=rid
$$;

create or replace function public.get_conversation_disclosure(p_conversation uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 u uuid:=private.matching_verified_user();m private.daily_matches;peer uuid;
 progress jsonb;level integer;fields jsonb:='{}'::jsonb;
 given_name text;dob date;biography text;t timestamptz;years integer;interests text[];
begin
 perform private.lifecycle_gate();m:=private.messaging_authorize(p_conversation,u);
 peer:=case when u=m.user_low then m.user_high else m.user_low end;
 if not private.profile_disclosure_active(u,m.round_id) or not private.profile_disclosure_active(peer,m.round_id) then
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

alter table private.disclosure_notice_sessions enable row level security;
alter table private.disclosure_enrollment_events enable row level security;
alter table private.disclosure_enrollment_receipts enable row level security;
revoke all on private.disclosure_notice_sessions,private.disclosure_enrollment_events,private.disclosure_enrollment_receipts from public,anon,authenticated,service_role,matching_shadow_worker;
revoke all on function private.disclosure_notice_version(),private.disclosure_notice(),private.disclosure_profile_eligible(uuid),private.disclosure_preview(uuid),
 private.profile_disclosure_active(uuid,uuid),private.disclosure_admission_now(uuid),private.disclosure_revision_at(uuid,timestamptz),private.disclosure_fixture_user(uuid),
 private.disclosure_enrollment_changed(),private.disclosure_event_guard(),public.get_my_profile_disclosure_enrollment(),public.get_profile_disclosure_notice(),
 public.enroll_profile_disclosure(text,uuid,bigint,uuid,boolean) from public,anon,authenticated,service_role,matching_shadow_worker;
grant execute on function public.get_my_profile_disclosure_enrollment(),public.get_profile_disclosure_notice(),public.enroll_profile_disclosure(text,uuid,bigint,uuid,boolean) to authenticated;
