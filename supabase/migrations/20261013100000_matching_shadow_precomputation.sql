-- Phase 2.4.2: local synthetic shadow only. No release or fairness authority.
select pg_advisory_xact_lock(2101,1);
alter table private.matching_round_participants add column eligibility_semantics text not null default 'legacy-cutoff-active'
 check(eligibility_semantics in ('legacy-cutoff-active','provisional-target-v1'));
alter table private.matching_round_participants add column prior_temporary_expires_at timestamptz;
create or replace function private.lifecycle_snapshot_exclusions() returns trigger
language plpgsql security definer set search_path='' as $$
declare cutoff timestamptz; target timestamptz;
begin
 select cutoff_at,planned_publish_at into cutoff,target from private.matching_rounds where id=new.round_id;
 new.eligibility_semantics:='provisional-target-v1';
 select max(upper(p.active_during)) into new.prior_temporary_expires_at from private.match_participants p
 join private.published_assignments a on a.match_id=p.match_id where p.user_id=new.user_id and p.active_during @> cutoff;
 if new.prior_temporary_expires_at>target then
  new.cutoff_eligible:=false; new.exclusion_reason:=coalesce(new.exclusion_reason,'active_temporary');
 end if;
 new.excluded_pair_ids:=array(select peer from (
  select case when user_low=new.user_id then user_high else user_low end peer from private.pair_history where new.user_id in(user_low,user_high)
  union select case when user_low=new.user_id then user_high else user_low end from private.connections where new.user_id in(user_low,user_high)
 ) x order by peer);
 return new;
end $$;

-- One bounded artifact per registered round. Dirty revision is an aggregate wakeup
-- marker, not a replacement for per-user source versions or final evidence checks.
create table private.matching_precomputations (
 round_id uuid primary key references private.matching_shadow_scopes(round_id) on delete restrict,
 dirty_revision bigint not null default 1 check(dirty_revision>0),
 claimed_identity text, payload jsonb, evidence_digest text, solver_digest text,
 artifact_revision bigint, artifact_identity text, result jsonb, result_digest text,
 request_id uuid, artifact_fence bigint, computed_at timestamptz,
 check(solver_digest is null or solver_digest ~ '^[0-9a-f]{64}$'),
 check(artifact_revision is null or artifact_revision<=dirty_revision)
);
alter table private.matching_precomputations enable row level security;
revoke all on private.matching_precomputations from public,anon,authenticated,service_role,matching_shadow_worker;
create trigger precompute_write_gate before insert or update or delete on private.matching_precomputations
 for each statement execute function private.matching_write_gate();
alter table private.matching_operations drop constraint matching_operations_stage_check;
alter table private.matching_operations add constraint matching_operations_stage_check
 check(stage in ('snapshot','solve','validate','publish','finalize','reconcile','precompute'));
alter table private.matching_events drop constraint matching_events_stage_check;
alter table private.matching_events add constraint matching_events_stage_check
 check(stage in ('snapshot','solve','validate','publish','finalize','reconcile','precompute'));

create function private.precompute_dirty() returns trigger language plpgsql security definer set search_path='' as $$
declare a jsonb; b jsonb; ids uuid[];
begin
 a:=case when tg_op<>'DELETE' then to_jsonb(new) else '{}'::jsonb end;
 b:=case when tg_op<>'INSERT' then to_jsonb(old) else '{}'::jsonb end;
 if tg_table_name='matching_input_heads' and tg_op='UPDATE' and a->'version'=b->'version' then return null; end if;
 ids:=array(select distinct v::uuid from jsonb_each_text(a||b) where key in ('user_id','user_low','user_high'));
 update private.matching_precomputations p set dirty_revision=dirty_revision+1
 from private.matching_shadow_scopes s where s.round_id=p.round_id and s.fixture_users && ids;
 return null;
end $$;
create trigger precompute_dirty after insert or update or delete on private.matching_input_heads for each row execute function private.precompute_dirty();
create trigger precompute_dirty after insert on private.matching_round_consents for each row execute function private.precompute_dirty();
create trigger precompute_dirty after insert or update or delete on private.daily_matches for each row execute function private.precompute_dirty();
create trigger precompute_dirty after insert or update or delete on private.connections for each row execute function private.precompute_dirty();
create trigger precompute_dirty after insert or update or delete on private.pair_history for each row execute function private.precompute_dirty();
create trigger precompute_dirty after insert or update or delete on private.published_assignments for each row execute function private.precompute_dirty();
-- Frozen snapshot bookkeeping does not change provisional facts. Withdrawals are
-- already covered by source-head/consent triggers. Future outcome writes need a
-- dedicated reconciliation version before real fairness can be supported.

create function private.precompute_evidence(rid uuid) returns text language sql security definer set search_path='' as $$
 select private.worker_hash(jsonb_build_object('sources',private.worker_evidence(rid),
 'roster',s.fixture_users,'baseline',s.baseline,'capacity',s.capacity,
 'history',(select jsonb_agg(to_jsonb(h) order by user_low,user_high) from private.pair_history h where user_low=any(s.fixture_users) or user_high=any(s.fixture_users)),
 'ledger',(select jsonb_agg(to_jsonb(a) order by match_id) from private.published_assignments a where user_low=any(s.fixture_users) or user_high=any(s.fixture_users))))
 from private.matching_shadow_scopes s where s.round_id=rid
$$;

create function private.precompute_identity(data jsonb,evidence text,solver text) returns text
language sql immutable set search_path='' as $$
 select private.worker_hash(jsonb_build_object('serialization','precompute-v1','solver',solver,'evidence',evidence,'data',data,
  'degrees',(select coalesce(jsonb_agg(jsonb_build_object('id',c->>'id','degree',
    (select count(*) from jsonb_array_elements(data->'edges') e where e ? (c->>'id'))) order by c->>'id'),'[]') from jsonb_array_elements(data->'candidates') c),
  'edge_objectives',(select coalesce(jsonb_agg(jsonb_build_object('pair',e,'cardinality',1,
   'waiting',(a->>'waitingDays')::bigint+(b->>'waitingDays')::bigint,
   'recent',(a->>'recentMatchCount')::integer+(b->>'recentMatchCount')::integer,
   'scarcity',2*jsonb_array_length(data->'candidates')-(select count(*) from jsonb_array_elements(data->'edges') x where x ? (a->>'id'))-(select count(*) from jsonb_array_elements(data->'edges') x where x ? (b->>'id')))
   order by e->>0,e->>1),'[]') from jsonb_array_elements(data->'edges') e
   join jsonb_array_elements(data->'candidates') a on a->>'id'=e->>0
   join jsonb_array_elements(data->'candidates') b on b->>'id'=e->>1)))
$$;

create function private.precompute_validate(data jsonb,result jsonb) returns void language plpgsql set search_path='' as $$
declare used text[]; v jsonb; n integer:=jsonb_array_length(data->'candidates'); w bigint:=0; r bigint:=0; s bigint:=0;
begin
 if result is null or jsonb_typeof(result) is distinct from 'object' or jsonb_typeof(result->'pairs') is distinct from 'array'
 or (select count(*) from jsonb_object_keys(result))<>4
 or result-array['pairs','waitingDaysServed','recentMatchesServed','scarcityScore']<>'{}'::jsonb
 or exists(select 1 from jsonb_array_elements(result->'pairs') e where jsonb_typeof(e)<>'array' or jsonb_array_length(e)<>2 or (e->>0)>=(e->>1) or not data->'edges' @> jsonb_build_array(e)) then
  raise exception using errcode='22023',message='Invalid shadow result.'; end if;
 select array_agg(x) into used from jsonb_array_elements(result->'pairs') p cross join lateral jsonb_array_elements_text(p) x;
 if cardinality(used)<>(select count(distinct x) from unnest(used) x) then raise exception using errcode='22023',message='Duplicate participant.'; end if;
 for v in select value from jsonb_array_elements(data->'candidates') where value->>'id'=any(used) loop
  w:=w+(v->>'waitingDays')::bigint; r:=r+(v->>'recentMatchCount')::bigint;
  s:=s+n-(select count(*) from jsonb_array_elements(data->'edges') e where e ? (v->>'id'));
 end loop;
 if result->>'waitingDaysServed' is distinct from w::text or result->>'recentMatchesServed' is distinct from r::text or result->>'scarcityScore' is distinct from s::text then
 raise exception using errcode='22023',message='Invalid objective.'; end if;
end $$;

create function private.worker_precompute_claim(rid uuid,worker uuid,solver text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r private.matching_rounds; p private.matching_precomputations; o private.matching_operations;
 data jsonb; evidence text; ident text; t timestamptz;
begin
 perform private.worker_guard();
 if worker is null or solver is null or solver !~ '^[0-9a-f]{64}$' then raise exception using errcode='22023',message='Invalid worker contract.'; end if;
 select * into r from private.matching_rounds where id=rid for update;
 data:=private.precompute_dataset(rid); evidence:=private.precompute_evidence(rid); ident:=private.precompute_identity(data,evidence,solver);
 insert into private.matching_precomputations(round_id) values(rid) on conflict do nothing;
 select * into p from private.matching_precomputations where round_id=rid for update;
 if p.artifact_revision=p.dirty_revision and p.artifact_identity=ident and p.result_digest=private.worker_hash(p.result)
 and p.payload=data and p.evidence_digest=evidence and p.solver_digest=solver then
  perform private.precompute_validate(data,p.result);
  return jsonb_build_object('status','cached','revision',p.dirty_revision,'pair_count',jsonb_array_length(p.result->'pairs'));
 end if;
 -- Version changes, time-dependent facts or corrupt artifacts cannot reuse an old claim.
 if p.claimed_identity is not null and (p.claimed_identity<>ident or p.artifact_revision=p.dirty_revision) then
  update private.matching_precomputations set dirty_revision=dirty_revision+1 where round_id=rid returning * into p;
 end if;
 insert into private.matching_operations(round_id,stage,generation) values(rid,'precompute',p.dirty_revision) on conflict do nothing;
 select * into o from private.matching_operations where round_id=rid and stage='precompute' and generation=p.dirty_revision for update;
 t:=clock_timestamp();
 if o.state='leased' and o.lease_until>t then raise exception using errcode='55P03',message='Precomputation leased.'; end if;
 if o.attempts>=3 then raise exception using errcode='54000',message='Checkpoint retry budget exhausted.'; end if;
 update private.matching_operations set state='leased',lease_owner=worker,lease_until=t+interval '30 seconds',heartbeat_at=t,
 fencing_token=fencing_token+1,attempts=attempts+1 where id=o.id returning * into o;
 update private.matching_precomputations set claimed_identity=ident,payload=data,evidence_digest=evidence,solver_digest=solver where round_id=rid;
 insert into private.matching_events(round_id,operation_id,stage,state,eligible_count,edge_count,pair_count,validation_status)
 values(rid,o.id,'precompute','started',jsonb_array_length(data->'candidates'),jsonb_array_length(data->'edges'),0,'not_run');
 return jsonb_build_object('status','leased','generation',p.dirty_revision,'fence',o.fencing_token,'payload_text',data::text,'digest',private.worker_hash(data));
end $$;

create function private.worker_precompute_store(rid uuid,worker uuid,rev bigint,fence bigint,request uuid,result_text text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare p private.matching_precomputations; o private.matching_operations; data jsonb; v_result jsonb;
begin
 perform private.worker_guard(); perform 1 from private.matching_rounds where id=rid for update;
 select * into p from private.matching_precomputations where round_id=rid for update;
 select * into o from private.matching_operations where round_id=rid and stage='precompute' and generation=rev for update;
 if request is null or result_text is null or octet_length(result_text)>65536 then raise exception using errcode='22023',message='Invalid artifact.'; end if;
 v_result:=result_text::jsonb;
 if p.dirty_revision is distinct from rev or o.lease_owner is distinct from worker or o.fencing_token is distinct from fence then
  raise exception using errcode='40001',message='Stale checkpoint.'; end if;
 data:=private.precompute_dataset(rid);
 if p.claimed_identity is distinct from private.precompute_identity(data,private.precompute_evidence(rid),p.solver_digest) then
  raise exception using errcode='40001',message='Inputs changed.'; end if;
 if o.state='succeeded' and p.request_id=request and p.result_digest=private.worker_hash(v_result) and p.artifact_fence=fence then
  return jsonb_build_object('status','stored','revision',rev); end if;
 if o.state is distinct from 'leased' or o.lease_until<=clock_timestamp() then raise exception using errcode='40001',message='Checkpoint lease lost.'; end if;
 perform private.precompute_validate(data,v_result);
 update private.matching_precomputations set artifact_revision=rev,artifact_identity=claimed_identity,result=v_result,
 result_digest=private.worker_hash(v_result),request_id=request,artifact_fence=fence,computed_at=clock_timestamp() where round_id=rid;
 update private.matching_operations set state='succeeded' where id=o.id;
 insert into private.matching_events(round_id,operation_id,stage,state,eligible_count,edge_count,pair_count,validation_status)
 values(rid,o.id,'precompute','succeeded',jsonb_array_length(data->'candidates'),jsonb_array_length(data->'edges'),jsonb_array_length(v_result->'pairs'),'passed');
 return jsonb_build_object('status','stored','revision',rev);
end $$;

create function private.worker_cutoff_claim(rid uuid,worker uuid,solver text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r private.matching_rounds; p private.matching_precomputations; claim jsonb; data jsonb; valid boolean;
begin
 perform private.worker_guard(); select * into r from private.matching_rounds where id=rid for update;
 -- Snapshot creation is still mandatory and owner/backend controlled. Never copy a
 -- provisional lease: a separate authoritative operation starts a new generation.
 if r.shadow_snapshot_at is null then raise exception using errcode='22023',message='Authoritative snapshot required.'; end if;
 if not exists(select 1 from private.matching_operations where round_id=rid and stage='solve') then
  update private.matching_rounds set input_generation=input_generation+1 where id=rid;
 end if;
 claim:=private.worker_claim(rid,worker);
 if claim->>'status'='proposal_exists' then return claim; end if;
 data:=(claim->>'payload_text')::jsonb;
 select * into p from private.matching_precomputations where round_id=rid;
 -- Snapshot INSERTs are bookkeeping, not new matching facts. Source versions and
 -- full evidence independently establish equality; never borrow cache permission.
 valid:=p.artifact_revision=p.dirty_revision and p.artifact_identity=private.precompute_identity(data,private.precompute_evidence(rid),solver)
 and p.solver_digest=solver and p.payload=data and p.result_digest=private.worker_hash(p.result);
 if coalesce(valid,false) then
  begin perform private.precompute_validate(data,p.result);
  exception when others then valid:=false; end;
 end if;
 return claim||jsonb_build_object('cache_hit',coalesce(valid,false),'cached_result',case when valid then p.result else null end);
end $$;


create or replace function private.worker_dataset(rid uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare s private.matching_shadow_scopes; r private.matching_rounds; p private.matching_round_participants;
 h private.matching_input_heads; u uuid; candidates jsonb:='[]'; edges jsonb; blocked jsonb; recent integer;
begin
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
       ((greatest(s.simulated_at,r.planned_publish_at) at time zone 'UTC')+interval '24 hours') at time zone 'UTC','[)'))) then continue; end if;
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
  'roster_count',cardinality(s.fixture_users),'eligible_count',jsonb_array_length(candidates),'capacity',s.capacity,'candidates',candidates,'edges',edges);
end $$;

create function private.precompute_dataset(rid uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare s private.matching_shadow_scopes; r private.matching_rounds; p private.matching_round_participants;
 h private.matching_input_heads; u uuid; candidates jsonb:='[]'; edges jsonb; blocked jsonb; recent integer; f jsonb; d jsonb; c private.matching_round_consents; derived_age integer;
begin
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
       ((greatest(s.simulated_at,r.planned_publish_at) at time zone 'UTC')+interval '24 hours') at time zone 'UTC','[)'))) then continue; end if;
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
  'roster_count',cardinality(s.fixture_users),'eligible_count',jsonb_array_length(candidates),'capacity',s.capacity,'candidates',candidates,'edges',edges);
end $$;


-- Explicit grants only; helpers and clocks remain backend-internal.
revoke all on function private.precompute_dirty(),private.precompute_evidence(uuid),private.precompute_identity(jsonb,text,text),
 private.precompute_validate(jsonb,jsonb),private.precompute_dataset(uuid),
 private.worker_precompute_claim(uuid,uuid,text),private.worker_precompute_store(uuid,uuid,bigint,bigint,uuid,text),
 private.worker_cutoff_claim(uuid,uuid,text)
 from public,anon,authenticated,service_role,matching_shadow_worker;
grant execute on function private.worker_precompute_claim(uuid,uuid,text),private.worker_precompute_store(uuid,uuid,bigint,bigint,uuid,text),
 private.worker_cutoff_claim(uuid,uuid,text) to matching_shadow_worker;
