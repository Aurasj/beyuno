-- Validate the entire hypothetical 86400-second window, including a future
-- reservation that has not started at the proposed activation instant.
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
  -- A frozen Phase 2.3 active_temporary exclusion may be provisional under the
  -- latest Phase 2.4 contract, but never resurrect other exclusions or withdrawals.
  if (not p.cutoff_eligible and p.exclusion_reason<>'active_temporary') or p.withdrawn_at is not null or h.version<>p.input_version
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
