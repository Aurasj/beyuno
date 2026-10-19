-- Forward-only Phase 4.2 review fixes; no old migration or historical row rewritten.
select pg_advisory_xact_lock(2101,1);
alter function private.matching_automation_tick(uuid) rename to beta_automation_tick_core;
create function private.matching_automation_tick(root uuid default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare sid uuid;t timestamptz;d date;old record;result jsonb;begin
 perform private.lifecycle_gate();
 if current_setting('role')<>'matching_contract_worker' and not(session_user='postgres' and current_setting('role')='none') then raise exception using errcode='42501';end if;
 if root is null then
 if not(select clean_initialized from private.beta_environment where singleton) or not(select production_enabled from private.operational_boundary where singleton) then return private.beta_automation_tick_core(null);end if;
 t:=clock_timestamp();
 else
 perform private.operational_guard(root);
 select scope_id into sid from private.operational_rounds where round_id=root and mode='contract_test';
 if sid is null then raise exception using errcode='42501';end if;t:=private.operational_now(root);
 end if;
 d:=(t at time zone 'Europe/Bucharest')::date;
 -- Recover only EXISTING stale canonical rounds, chronologically. Never fabricate
 -- eligibility or assignments for a missing date and never create a replacement.
 for old in select o.round_id from private.operational_rounds o join private.matching_rounds r on r.id=o.round_id
 where r.round_date<d and r.stale_at<=t and o.state not in('completed','failed','cancelled')
 and ((root is null and o.mode='production') or o.scope_id=sid) order by r.round_date limit 7 loop
 perform private.operational_finish_failed(old.round_id,false);
 end loop;
 if exists(select 1 from private.operational_rounds o join private.matching_rounds r on r.id=o.round_id
 where r.round_date<d and o.state not in('completed','failed','cancelled') and ((root is null and o.mode='production') or o.scope_id=sid)) then
 return jsonb_build_object('status','recovery_pending');end if;
 -- A wholly missing calendar date or unsupported baseline requires an evidence-
 -- backed administrative decision. It must not become zero waiting or a fake round.
 if exists(select 1 from private.operational_fairness_heads h join private.operational_baselines b on b.user_id=h.user_id
 where b.first_date<=d and h.through_date<d-1 and ((root is null and b.scope_id is null) or b.scope_id=sid)) then
 return jsonb_build_object('status','history_blocked');end if;
 result:=private.beta_automation_tick_core(root);return result;
end$$;
revoke all on function private.beta_automation_tick_core(uuid),private.matching_automation_tick(uuid) from public,anon,authenticated,service_role,photo_storage_backend,matching_shadow_worker,matching_contract_worker;
grant execute on function private.matching_automation_tick(uuid) to matching_contract_worker;
-- Existing valid conversation access is still governed by its committed receipt,
-- safety and deadline, independently of new publication and recovery switches.

-- Fail before allocating an oversized graph; the candidate guard remains 128.
create or replace function private.beta_payload_core(rid uuid) returns jsonb language plpgsql security definer set search_path='' as $$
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
  if jsonb_array_length(candidates)>128 then raise exception using errcode='54000',message='Solver capacity exceeded';end if;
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
