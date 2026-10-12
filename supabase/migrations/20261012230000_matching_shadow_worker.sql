-- Phase 2.4: deliberately synthetic SHADOW ONLY. No release authority.
select pg_advisory_xact_lock(2101,1);
create role matching_shadow_worker nologin noinherit;
grant usage on schema private to matching_shadow_worker;

create table private.matching_shadow_scopes (
 round_id uuid primary key references private.matching_rounds(id) on delete restrict,
 fixture_users uuid[] not null,
 fixture_started_at timestamptz not null,
 simulated_at timestamptz not null,
 capacity integer not null default 26 check(capacity between 1 and 26),
 baseline text not null check(baseline='new_synthetic_zero'),
 check(cardinality(fixture_users)>0),check(isfinite(simulated_at))
);
create table private.matching_shadow_inputs (
 round_id uuid not null references private.matching_shadow_scopes(round_id) on delete restrict,
 generation bigint not null check(generation>0),
 payload jsonb not null, digest text not null, evidence_digest text not null,
 created_at timestamptz not null default clock_timestamp(),
 primary key(round_id,generation)
);
create table private.matching_shadow_proposals (
 round_id uuid not null,generation bigint not null,
 operation_id uuid not null references private.matching_operations(id) on delete restrict,
 fencing_token bigint not null,request_id uuid not null,
 result_digest text not null,result jsonb not null,
 solver_version text not null check(solver_version='blossom-bigint-phase-1.4'),
 validation_status text not null check(validation_status='feasible_shadow'),
 created_at timestamptz not null default clock_timestamp(),invalidated_at timestamptz,
 primary key(round_id,generation),unique(operation_id,request_id),
 foreign key(round_id,generation) references private.matching_shadow_inputs on delete restrict
);

create function private.worker_guard() returns void language plpgsql set search_path='' as $$
begin
 if current_setting('role')<>'matching_shadow_worker' and not(session_user='postgres' and current_setting('role')='none') then
  raise exception using errcode='42501',message='Shadow backend role required.';
 end if;
 perform private.lifecycle_gate();
end $$;
create function private.worker_hash(v jsonb) returns text language sql immutable set search_path='' as $$
 select encode(sha256(convert_to(v::text,'UTF8')),'hex') $$;

-- No real-user roster creation RPC exists. Only owner-created new fixtures qualify.
create function private.worker_dataset(rid uuid) returns jsonb language plpgsql security definer set search_path='' as $$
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
  -- A frozen Phase 2.3 active_temporary exclusion may be provisional under the
  -- latest Phase 2.4 contract, but never resurrect other exclusions or withdrawals.
  if (not p.cutoff_eligible and p.exclusion_reason<>'active_temporary') or p.withdrawn_at is not null or h.version<>p.input_version
   or exists(select 1 from private.matching_round_consents where round_id=rid and user_id=u and revision>coalesce(p.consent_revision,0))
   or not exists(select 1 from private.matching_participation where user_id=u and enabled and eligible_from_round_date<=r.round_date)
   or not exists(select 1 from private.matching_account_state where user_id=u and suspended_at is null and deleting_at is null and not safety_excluded)
   or exists(select 1 from auth.users where id=u and (deleted_at is not null or is_anonymous or email_confirmed_at is null or banned_until>s.simulated_at))
   or exists(select 1 from private.match_participants mp join private.daily_matches m on m.id=mp.match_id
     where mp.user_id=u and (mp.active_during @> r.cutoff_at and m.expires_at>r.planned_publish_at
       or mp.active_during @> greatest(s.simulated_at,r.planned_publish_at))) then continue; end if;
  select coalesce(jsonb_agg(peer order by peer),'[]') into blocked from (
   select case when blocker_id=u then blocked_id else blocker_id end peer from private.user_blocks where active and u in(blocker_id,blocked_id)
   union select case when user_low=u then user_high else user_low end from private.pair_history where u in(user_low,user_high)
   union select case when user_low=u then user_high else user_low end from private.connections where u in(user_low,user_high)
   union select unnest(p.blocked_ids)
  ) peers;
  select count(*) into recent from private.published_assignments a join private.matching_release_receipts rr on rr.id=a.release_id
   where u in(a.user_low,a.user_high) and a.round_date>=r.round_date-7 and a.round_date<r.round_date and rr.source='synthetic_fixture';
  candidates:=candidates||jsonb_build_array(jsonb_build_object('id',u,'age',p.age,'gender',p.gender,'preferred_genders',p.preferred_genders,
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
create function private.worker_evidence(rid uuid) returns text language sql security definer set search_path='' as $$
 select private.worker_hash(jsonb_build_object(
  'heads',(select jsonb_agg(to_jsonb(h) order by user_id) from private.matching_input_heads h where user_id=any(s.fixture_users)),
  'consents',(select jsonb_agg(to_jsonb(c) order by user_id,revision) from private.matching_round_consents c where round_id=rid and user_id=any(s.fixture_users)),
  'matches',(select jsonb_agg(to_jsonb(m) order by id) from private.daily_matches m where user_low=any(s.fixture_users) or user_high=any(s.fixture_users)),
  'connections',(select jsonb_agg(to_jsonb(c) order by id) from private.connections c where user_low=any(s.fixture_users) or user_high=any(s.fixture_users))))
 from private.matching_shadow_scopes s where round_id=rid
$$;

create function private.worker_claim(rid uuid,worker uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare r private.matching_rounds; o private.matching_operations; inp private.matching_shadow_inputs; data jsonb; t timestamptz;
begin
 perform private.worker_guard();
 if worker is null then raise exception using errcode='22023',message='Worker identity required.'; end if;
 select * into r from private.matching_rounds where id=rid for update;
 data:=private.worker_dataset(rid);
 insert into private.matching_operations(round_id,stage,generation) values(rid,'solve',r.input_generation) on conflict do nothing;
 select * into o from private.matching_operations where round_id=rid and stage='solve' and generation=r.input_generation for update;
 t:=clock_timestamp();
 if o.state='succeeded' then return jsonb_build_object('status','proposal_exists','generation',r.input_generation); end if;
 if o.state='leased' and o.lease_until>t then raise exception using errcode='55P03',message='Operation leased.'; end if;
 if o.attempts>=3 then raise exception using errcode='54000',message='Retry budget exhausted.'; end if;
 select * into inp from private.matching_shadow_inputs where round_id=rid and generation=r.input_generation;
 if found and (inp.digest<>private.worker_hash(data) or inp.evidence_digest<>private.worker_evidence(rid)) then
  raise exception using errcode='40001',message='Generation changed; revalidate before claiming.';
 end if;
 insert into private.matching_shadow_inputs(round_id,generation,payload,digest,evidence_digest)
 values(rid,r.input_generation,data,private.worker_hash(data),private.worker_evidence(rid)) on conflict do nothing;
 update private.matching_operations set state='leased',lease_owner=worker,lease_until=t+interval '30 seconds',heartbeat_at=t,
  fencing_token=fencing_token+1,attempts=attempts+1 where id=o.id returning * into o;
 insert into private.matching_events(round_id,operation_id,stage,state,eligible_count,edge_count,pair_count,validation_status)
 values(rid,o.id,'solve','started',jsonb_array_length(data->'candidates'),jsonb_array_length(data->'edges'),0,'not_run');
 return jsonb_build_object('status','leased','operation_id',o.id,'generation',r.input_generation,'fence',o.fencing_token,
 'lease_until',o.lease_until,'payload_text',data::text,'digest',private.worker_hash(data));
end $$;

create function private.worker_store(rid uuid,worker uuid,gen bigint,fence bigint,request uuid,result_text text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r private.matching_rounds; o private.matching_operations; inp private.matching_shadow_inputs; old private.matching_shadow_proposals;
 result jsonb; pairs jsonb; used text[]; v jsonb; wait_sum bigint:=0; recent_sum bigint:=0; scarcity bigint:=0; n integer; rd text;
begin
 perform private.worker_guard();
 select * into r from private.matching_rounds where id=rid for update;
 if gen is distinct from r.input_generation then raise exception using errcode='40001',message='Obsolete generation.'; end if;
 if request is null or octet_length(result_text)>65536 then raise exception using errcode='22023',message='Invalid result envelope.'; end if;
 result:=result_text::jsonb; rd:=private.worker_hash(result);
 select * into o from private.matching_operations where round_id=rid and stage='solve' and generation=gen for update;
 select * into old from private.matching_shadow_proposals where round_id=rid and generation=gen;
 if found then
  if old.request_id=request and old.result_digest=rd and old.fencing_token=fence and o.lease_owner=worker and old.invalidated_at is null then
   return jsonb_build_object('status','stored','digest',rd,'generation',gen);
  end if;
  raise exception using errcode='40001',message='Conflicting proposal retry.';
 end if;
 if o.state is distinct from 'leased' or o.lease_owner is distinct from worker or o.fencing_token is distinct from fence or o.lease_until<=clock_timestamp() then
  raise exception using errcode='40001',message='Lease lost.'; end if;
 select * into inp from private.matching_shadow_inputs where round_id=rid and generation=gen;
 if inp.digest<>private.worker_hash(private.worker_dataset(rid)) or inp.evidence_digest<>private.worker_evidence(rid) then
  raise exception using errcode='40001',message='Graph changed; revalidate generation.'; end if;
 pairs:=result->'pairs'; n:=jsonb_array_length(inp.payload->'candidates');
 if jsonb_typeof(pairs) is distinct from 'array' or result-array['pairs','waitingDaysServed','recentMatchesServed','scarcityScore']<>'{}'::jsonb
  or exists(select 1 from jsonb_array_elements(pairs) e where jsonb_typeof(e)<>'array' or jsonb_array_length(e)<>2 or not inp.payload->'edges' @> jsonb_build_array(e)) then
  raise exception using errcode='22023',message='Invalid matching output.'; end if;
 select array_agg(x) into used from jsonb_array_elements(pairs) p cross join lateral jsonb_array_elements_text(p) x;
 if cardinality(used)<>(select count(distinct x) from unnest(used) x) then raise exception using errcode='22023',message='Duplicate matched participant.'; end if;
 for v in select value from jsonb_array_elements(inp.payload->'candidates') where value->>'id'=any(used) loop
  wait_sum:=wait_sum+(v->>'waitingDays')::bigint; recent_sum:=recent_sum+(v->>'recentMatchCount')::bigint;
  scarcity:=scarcity+n-(select count(*) from jsonb_array_elements(inp.payload->'edges') e where e ? (v->>'id'));
 end loop;
 if result->>'waitingDaysServed' is distinct from wait_sum::text or result->>'recentMatchesServed' is distinct from recent_sum::text or result->>'scarcityScore' is distinct from scarcity::text then
  raise exception using errcode='22023',message='Invalid objective totals.'; end if;
 insert into private.matching_shadow_proposals values(rid,gen,o.id,fence,request,rd,result,'blossom-bigint-phase-1.4','feasible_shadow',clock_timestamp(),null);
 update private.matching_operations set state='succeeded' where id=o.id;
 insert into private.matching_events(round_id,operation_id,stage,state,eligible_count,edge_count,pair_count,validation_status)
 values(rid,o.id,'validate','succeeded',n,jsonb_array_length(inp.payload->'edges'),jsonb_array_length(pairs),'passed');
 return jsonb_build_object('status','stored','digest',rd,'generation',gen);
end $$;

create function private.worker_revalidate(rid uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare r private.matching_rounds; inp private.matching_shadow_inputs; data jsonb; changed boolean; failure text;
begin
 perform private.worker_guard(); select * into r from private.matching_rounds where id=rid for update;
 select * into inp from private.matching_shadow_inputs where round_id=rid and generation=r.input_generation;
 if not found then raise exception using errcode='22023',message='Claimed generation required.'; end if;
 begin data:=private.worker_dataset(rid);
 exception when sqlstate '22023' or sqlstate '54000' then failure:='input'; end;
 changed:=failure is not null or inp.digest is distinct from private.worker_hash(data) or inp.evidence_digest is distinct from private.worker_evidence(rid);
 if changed then
  update private.matching_shadow_proposals set invalidated_at=clock_timestamp() where round_id=rid and generation=r.input_generation and invalidated_at is null;
  update private.matching_operations set state='terminal_failed',failure_category=coalesce(failure,'validation') where round_id=rid and generation=r.input_generation;
  update private.matching_rounds set input_generation=input_generation+1 where id=rid;
  insert into private.matching_events(round_id,stage,state,eligible_count,edge_count,pair_count,failure_category,validation_status)
   values(rid,'validate','failed',0,0,0,coalesce(failure,'validation'),'failed');
  return jsonb_build_object('status','recompute','generation',r.input_generation+1);
 end if;
 -- No finalization with a simulated deadline: real lifecycle clock remains authoritative.
 if exists(select 1 from private.daily_matches m join private.matching_shadow_scopes s on s.round_id=rid
  where (m.user_low=any(s.fixture_users) or m.user_high=any(s.fixture_users)) and m.state='open' and m.expires_at<=s.simulated_at) then
  return jsonb_build_object('status','older_finalization_required','generation',r.input_generation);
 end if;
 return jsonb_build_object('status','shadow_valid_release_blocked','generation',r.input_generation);
end $$;
create function private.worker_inspect(rid uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 perform private.worker_guard();
 select jsonb_build_object('round_id',r.id,'generation',r.input_generation,'mode','synthetic-shadow','release_enabled',false,
  'operation_state',o.state,'attempts',o.attempts,'fence',o.fencing_token,'proposed_pairs',jsonb_array_length(p.result->'pairs'),
  'invalidated',p.invalidated_at is not null) into result
 from private.matching_shadow_scopes s join private.matching_rounds r on r.id=s.round_id
 left join private.matching_operations o on o.round_id=r.id and o.generation=r.input_generation and o.stage='solve'
 left join private.matching_shadow_proposals p on p.round_id=r.id and p.generation=r.input_generation where r.id=rid;
 if result is null then raise exception using errcode='22023',message='Synthetic scope required.'; end if;
 return result;
end $$;

do $$ declare n text; f record; begin
 foreach n in array array['matching_shadow_scopes','matching_shadow_inputs','matching_shadow_proposals'] loop
  execute format('alter table private.%I enable row level security',n);
  execute format('revoke all on table private.%I from public,anon,authenticated,service_role,matching_shadow_worker',n);
  execute format('create trigger worker_write_gate before insert or update or delete on private.%I for each statement execute function private.matching_write_gate()',n);
 end loop;
 for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname like 'worker_%' loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role,matching_shadow_worker',f.sig);
 end loop;
end $$;
grant execute on function private.worker_claim(uuid,uuid),private.worker_store(uuid,uuid,bigint,bigint,uuid,text),
 private.worker_revalidate(uuid),private.worker_inspect(uuid) to matching_shadow_worker;
