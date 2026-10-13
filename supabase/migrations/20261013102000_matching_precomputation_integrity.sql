-- Forward-only hardening: canonical set identity and historical dependency checks.
select pg_advisory_xact_lock(2101,1);
create function private.precompute_canonical(data jsonb) returns jsonb language sql immutable set search_path='' as $$
 select data||jsonb_build_object('candidates',
  (select coalesce(jsonb_agg(c||jsonb_build_object(
   'preferred_genders',(select coalesce(jsonb_agg(x order by x),'[]') from jsonb_array_elements(c->'preferred_genders') x),
   'excluded_ids',(select coalesce(jsonb_agg(x order by x),'[]') from jsonb_array_elements(c->'excluded_ids') x)) order by c->>'id'),'[]')
   from jsonb_array_elements(data->'candidates') c),
  'edges',(select coalesce(jsonb_agg(jsonb_build_array(least(e->>0,e->>1),greatest(e->>0,e->>1)) order by least(e->>0,e->>1),greatest(e->>0,e->>1)),'[]') from jsonb_array_elements(data->'edges') e))
$$;
create or replace function private.precompute_evidence(rid uuid) returns text language sql security definer set search_path='' as $$
 select private.worker_hash(jsonb_build_object('sources',private.worker_evidence(rid),
 'roster',array(select u from unnest(s.fixture_users) u order by u),'baseline',s.baseline,'capacity',s.capacity,
 'history',(select jsonb_agg(to_jsonb(h) order by user_low,user_high) from private.pair_history h where user_low=any(s.fixture_users) or user_high=any(s.fixture_users)),
 'ledger',(select jsonb_agg(to_jsonb(a) order by match_id) from private.published_assignments a where user_low=any(s.fixture_users) or user_high=any(s.fixture_users))))
 from private.matching_shadow_scopes s where s.round_id=rid
$$;
create or replace function private.precompute_identity(data jsonb,evidence text,solver text) returns text
language sql immutable set search_path='' as $$
 select private.worker_hash(jsonb_build_object('serialization','precompute-v1','solver',solver,'evidence',evidence,'data',d,
  'degrees',(select coalesce(jsonb_agg(jsonb_build_object('id',c->>'id','degree',
    (select count(*) from jsonb_array_elements(d->'edges') e where e ? (c->>'id'))) order by c->>'id'),'[]') from jsonb_array_elements(d->'candidates') c),
  'edge_objectives',(select coalesce(jsonb_agg(jsonb_build_object('pair',e,'cardinality',1,
   'waiting',(a->>'waitingDays')::bigint+(b->>'waitingDays')::bigint,
   'recent',(a->>'recentMatchCount')::integer+(b->>'recentMatchCount')::integer,
   'scarcity',2*jsonb_array_length(d->'candidates')-(select count(*) from jsonb_array_elements(d->'edges') x where x ? (a->>'id'))-(select count(*) from jsonb_array_elements(d->'edges') x where x ? (b->>'id')))
   order by e->>0,e->>1),'[]') from jsonb_array_elements(d->'edges') e
   join jsonb_array_elements(d->'candidates') a on a->>'id'=e->>0
   join jsonb_array_elements(d->'candidates') b on b->>'id'=e->>1)))
 from (select private.precompute_canonical(data) d) normalized
$$;

-- No real fairness reconstruction: this rejects unproven or inconsistent history.
create function private.precompute_history_check(rid uuid) returns void language plpgsql security definer set search_path='' as $$
declare ids uuid[];
begin
 select fixture_users into ids from private.matching_shadow_scopes where round_id=rid;
 if exists(select 1 from private.published_assignments a
  where (a.user_low=any(ids) or a.user_high=any(ids)) and not exists(select 1 from private.pair_history h
   where h.user_low=a.user_low and h.user_high=a.user_high and h.published_attempts=(select count(*) from private.published_assignments x where x.user_low=a.user_low and x.user_high=a.user_high)
   and h.last_match_id=(select x.match_id from private.published_assignments x where x.user_low=a.user_low and x.user_high=a.user_high order by x.attempt_number desc limit 1)
   and h.last_published_at=(select x.published_at from private.published_assignments x where x.match_id=h.last_match_id)
   and h.last_expires_at=(select x.expires_at from private.published_assignments x where x.match_id=h.last_match_id))) then
  raise exception using errcode='22023',message='Published history reconciliation incomplete.';
 end if;
end $$;

create function private.precompute_round_dirty() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.state is distinct from old.state and (new.state in ('completed','failed','cancelled') or old.state in ('completed','failed','cancelled')) then
  update private.matching_precomputations p set dirty_revision=dirty_revision+1 from private.matching_shadow_scopes s
  where p.round_id=s.round_id and p.round_id<>new.id and exists(select 1 from private.matching_round_participants x where x.round_id=new.id and x.user_id=any(s.fixture_users));
 end if;
 return null;
end $$;
create trigger precompute_round_gate before update on private.matching_rounds for each statement execute function private.matching_write_gate();
create trigger precompute_round_dirty after update on private.matching_rounds for each row execute function private.precompute_round_dirty();
revoke all on function private.precompute_canonical(jsonb),private.precompute_history_check(uuid),private.precompute_round_dirty()
 from public,anon,authenticated,service_role,matching_shadow_worker;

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
