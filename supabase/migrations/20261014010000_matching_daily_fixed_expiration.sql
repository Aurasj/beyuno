-- Phase 2.4.6. Owner-approved local-calendar deadline; synthetic only.
-- Existing policy and timestamps retain their exact meaning. No history UPDATE.
select pg_advisory_xact_lock(2101,1);
alter table private.matching_rounds add column deadline_policy text not null default 'elapsed-24h-v1'
 check(deadline_policy in ('elapsed-24h-v1','daily-fixed-expiration-v2'));
alter table private.daily_matches add column expiration_local_date date;
alter table private.synthetic_publications add column expiration_local_date date;
alter table private.daily_matches alter column expires_at set expression as
 (case when expiration_local_date is null then ((published_at at time zone 'UTC')+interval '24 hours') at time zone 'UTC'
 else (expiration_local_date+time '20:00') at time zone 'Europe/Bucharest' end);
alter table private.synthetic_publications alter column expires_at set expression as
 (case when expiration_local_date is null then ((activation_at at time zone 'UTC')+interval '24 hours') at time zone 'UTC'
 else (expiration_local_date+time '20:00') at time zone 'Europe/Bucharest' end);
alter table private.daily_matches add constraint daily_deadline_positive check(published_at is null or expires_at>published_at);
alter table private.synthetic_publications add constraint synthetic_deadline_positive check(expires_at>activation_at);
alter table private.matching_round_participants drop constraint matching_round_participants_eligibility_semantics_check;
alter table private.matching_round_participants add constraint matching_round_participants_eligibility_semantics_check
 check(eligibility_semantics in ('legacy-cutoff-active','provisional-target-v1','daily-fixed-expiration-v2'));

create function private.round_deadline(rid uuid,a timestamptz) returns timestamptz
language sql stable security definer set search_path='' as $$
 select case deadline_policy when 'daily-fixed-expiration-v2' then ((round_date+1)+time '20:00') at time zone 'Europe/Bucharest'
 else ((a at time zone 'UTC')+interval '24 hours') at time zone 'UTC' end from private.matching_rounds where id=rid
$$;

create function private.daily_deadline_insert() returns trigger
language plpgsql security definer set search_path='' as $$
declare r private.matching_rounds;scope_id uuid;a timestamptz;begin
 select * into r from private.matching_rounds where id=new.round_id;
 if r.deadline_policy='daily-fixed-expiration-v2' then
  -- Both membership and fresh owner registration are required even in old-chat fixtures.
  if tg_table_name='daily_matches' then
   select s.round_id into scope_id from private.matching_shadow_scopes s join private.synthetic_publication_scopes ps on ps.round_id=s.round_id
   where new.user_low=any(s.fixture_users) and new.user_high=any(s.fixture_users) order by s.round_id limit 1;
   a:=new.published_at;
  else scope_id:=new.round_id;a:=new.activation_at;end if;
  if scope_id is null then raise exception using errcode='42501',message='Registered synthetic deadline required';end if;
  perform private.synthetic_publication_provenance(scope_id);
  if new.expiration_local_date is not null and new.expiration_local_date<>r.round_date+1 then raise exception using errcode='23514';end if;
  if a is not null and (a<r.planned_publish_at or a>r.stale_at) then raise exception using errcode='23514',message='Activation outside round window';end if;
  new.expiration_local_date:=r.round_date+1;
 elsif new.expiration_local_date is not null then raise exception using errcode='23514',message='Legacy deadline cannot be reinterpreted';end if;
 return new;
end$$;
create trigger aa_daily_deadline_insert before insert on private.daily_matches for each row execute function private.daily_deadline_insert();
create trigger aa_daily_deadline_insert before insert on private.synthetic_publications for each row execute function private.daily_deadline_insert();

create function private.round_deadline_policy_guard() returns trigger
language plpgsql security definer set search_path='' as $$begin
 if new.round_date is distinct from old.round_date and old.deadline_policy='daily-fixed-expiration-v2'
 and (old.shadow_snapshot_at is not null or old.published_at is not null) then
  raise exception using errcode='23514',message='Frozen round date is immutable';
 end if;
 if new.deadline_policy is distinct from old.deadline_policy then
  perform private.lifecycle_gate();
  if old.shadow_snapshot_at is not null or old.published_at is not null or old.state<>'scheduled'
  or exists(select 1 from private.daily_matches where round_id=old.id)
  or exists(select 1 from private.matching_shadow_inputs where round_id=old.id) then
   raise exception using errcode='23514',message='Frozen deadline policy is immutable';
  end if;
  perform private.synthetic_publication_provenance(old.id);
  if private.synthetic_publication_now(old.id)>=old.cutoff_at then raise exception using errcode='23514',message='Policy must be selected before cutoff';end if;
  update private.matching_precomputations set dirty_revision=dirty_revision+1 where round_id=old.id;
 end if;
 return new;
end$$;
create trigger round_deadline_policy_guard before update on private.matching_rounds for each row execute function private.round_deadline_policy_guard();

create or replace function private.lifecycle_snapshot_exclusions() returns trigger
language plpgsql security definer set search_path='' as $$
declare cutoff timestamptz;target timestamptz;policy text;begin
 select cutoff_at,planned_publish_at,deadline_policy into cutoff,target,policy from private.matching_rounds where id=new.round_id;
 new.eligibility_semantics:=case when policy='daily-fixed-expiration-v2' then policy else 'provisional-target-v1' end;
 select max(upper(p.active_during)) into new.prior_temporary_expires_at from private.match_participants p
 join private.published_assignments a on a.match_id=p.match_id where p.user_id=new.user_id and p.active_during @> cutoff;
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
revoke all on function private.round_deadline(uuid,timestamptz),private.daily_deadline_insert(),private.round_deadline_policy_guard()
 from public,anon,authenticated,service_role,matching_shadow_worker;

-- Complete forward replacements below retain all original guards and privileges.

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
  if not p.cutoff_eligible or p.withdrawn_at is not null or h.version<>p.input_version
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
  if not p.cutoff_eligible or p.withdrawn_at is not null or h.version<>p.input_version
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

create or replace function private.synthetic_publication_schedule(rid uuid,worker uuid,gen bigint,token bigint,request uuid,solver text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r private.matching_rounds;o private.matching_operations;pub private.synthetic_publications;
 proposal private.matching_shadow_proposals;inp private.matching_shadow_inputs;check_result jsonb;
 t timestamptz;a timestamptz;release uuid:=gen_random_uuid();cid uuid;pair jsonb;begin
 perform private.worker_guard();perform private.synthetic_publication_provenance(rid);
 select * into r from private.matching_rounds where id=rid for update;
 select * into pub from private.synthetic_publications where round_id=rid;
 if found then
  if row(pub.worker_id,pub.generation,pub.fence,pub.request_id,pub.solver_digest) is distinct from row(worker,gen,token,request,solver) then raise exception using errcode='40001';end if;
  return jsonb_build_object('status',pub.state,'release_id',pub.release_id,'activation_at',pub.activation_at,'expires_at',pub.expires_at,'pair_count',pub.pair_count);
 end if;
 select * into o from private.matching_operations where round_id=rid and stage='publish' and generation=gen for update;
 if request is null or gen is distinct from r.input_generation or o.state is distinct from 'leased'
 or o.lease_owner is distinct from worker or o.fencing_token is distinct from token or o.lease_until<=clock_timestamp()
 or solver is distinct from (select solver_digest from private.synthetic_publication_scopes where round_id=rid) then raise exception using errcode='40001';end if;
 perform private.synthetic_publication_finalize_older(rid);
 t:=private.synthetic_publication_now(rid);
 a:=greatest(t,r.planned_publish_at)+interval '10 seconds';
 if t<r.planned_publish_at or a>r.stale_at then
  update private.matching_operations set state='terminal_failed',failure_category='stale' where id=o.id;
  return jsonb_build_object('status','stale');
 end if;
 -- Evaluate the entire graph for the actual prospective interval, not just selected pairs.
 update private.matching_shadow_scopes set simulated_at=a where round_id=rid;
 check_result:=private.worker_revalidate(rid);
 if check_result->>'status'<>'shadow_valid_release_blocked' then return check_result;end if;
 select * into proposal from private.matching_shadow_proposals where round_id=rid and generation=gen and invalidated_at is null;
 select * into inp from private.matching_shadow_inputs where round_id=rid and generation=gen;
 if proposal.round_id is null or inp.round_id is null or proposal.result_digest<>private.worker_hash(proposal.result) then raise exception using errcode='22023';end if;
 perform private.precompute_validate(inp.payload,proposal.result);
 insert into private.matching_release_receipts(id,round_id,source,published_at) values(release,rid,'synthetic_fixture',a);
 insert into private.synthetic_publications(round_id,generation,operation_id,worker_id,fence,request_id,release_id,source_digest,
 input_digest,result_digest,solver_digest,pair_count,state,activation_at,schedule_xid)
 values(rid,gen,o.id,worker,token,request,release,private.synthetic_publication_sources(rid),inp.digest,proposal.result_digest,solver,
 jsonb_array_length(proposal.result->'pairs'),'staging',a,pg_current_xact_id());
 for pair in select value from jsonb_array_elements(proposal.result->'pairs') loop
  cid:=gen_random_uuid();
  insert into private.conversations(id,user_low,user_high) values(cid,(pair->>0)::uuid,(pair->>1)::uuid);
  insert into private.daily_matches(round_id,conversation_id,user_low,user_high,release_id,published_at,state)
   values(rid,cid,(pair->>0)::uuid,(pair->>1)::uuid,release,a,'open');
 end loop;
 set constraints all immediate;
 -- A sampled stamp is not proof of COMMIT timing. Exceptional later availability is the approved MVP limitation.
 if private.synthetic_publication_now(rid)>=a then raise exception using errcode='40001',message='Preparation exceeded activation lead';end if;
 update private.synthetic_publications set state='scheduled' where round_id=rid;
 update private.matching_rounds set state='release_pending',published_at=a,pair_count=jsonb_array_length(proposal.result->'pairs'),
 eligible_count=(inp.payload->>'eligible_count')::integer where id=rid;
 update private.matching_operations set state='succeeded' where id=o.id;
 return jsonb_build_object('status','scheduled','release_id',release,'activation_at',a,'expires_at',private.round_deadline(rid,a),'pair_count',jsonb_array_length(proposal.result->'pairs'));
end$$;
