-- Forward-only owner fixture helper; no source records are changed.
-- The historical all-population research function is deliberately left intact.
select pg_advisory_xact_lock(2101,1);
create function private.matching_prepare_registered_shadow(p_round uuid,p_generation bigint default 1)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s private.matching_shadow_scopes; p_date date; floor_at timestamptz; r private.matching_rounds; h private.matching_input_heads; v private.matching_input_versions;
 c private.matching_round_consents; latest_c private.matching_round_consents;
 f jsonb; d jsonb; a integer; reason text; wt timestamptz; wr text; t timestamptz; total integer; eligible integer; digest text;
begin
 if session_user<>'postgres' or current_setting('role') not in ('none','postgres') then
  raise exception using errcode='42501',message='Local owner fixture preparation required.';
 end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception using errcode='25000',message='READ COMMITTED required.'; end if;
 perform pg_catalog.pg_advisory_xact_lock(2101,1);
 select * into s from private.matching_shadow_scopes where round_id=p_round for update;
 select fixture_floor into floor_at from private.synthetic_publication_boundary where singleton;
 if floor_at is null or s.round_id is null or s.baseline<>'new_synthetic_zero'
  or s.fixture_started_at<floor_at or s.fixture_started_at>clock_timestamp()
  or cardinality(s.fixture_users) not between 1 and 27
  or cardinality(s.fixture_users)<>(select count(distinct u) from unnest(s.fixture_users) u)
  or exists(select 1 from unnest(s.fixture_users) u left join auth.users a on a.id=u
    where a.id is null or a.created_at is null or a.created_at<s.fixture_started_at
     or a.email is distinct from u::text||'@worker-fixture.invalid') then
   raise exception using errcode='42501',message='Registered fresh synthetic scope required.';
 end if;
 if exists(select 1 from private.matching_shadow_scopes other where other.round_id<>p_round and other.fixture_users && s.fixture_users)
  or exists(select 1 from private.matching_round_participants where round_id=p_round and not(user_id=any(s.fixture_users))) then
   raise exception using errcode='42501',message='Mixed synthetic scope rejected.';
 end if;
 select round_date into p_date from private.matching_rounds where id=p_round;
 t:=private.matching_history_now();
 if p_date is null or not isfinite(p_date) or p_generation is null or p_generation<1 then raise exception using errcode='22023',message='Invalid shadow request.'; end if;
 select * into r from private.matching_rounds where id=p_round for update;
 if r.input_generation<>p_generation then raise exception using errcode='40001',message='Obsolete snapshot generation.'; end if;
 if r.published_at is not null or r.state not in ('scheduled','snapshot_ready') or r.policy_version<>'phase-2.2-shadow' then
   raise exception using errcode='22023',message='Unsupported shadow round lifecycle.';
 end if;
 if t<r.cutoff_at or t>r.stale_at or r.cutoff_at<=(select enabled_at from private.matching_history_epoch) then
   raise exception using errcode='22023',message='Cutoff outside supported history or preparation window.';
 end if;
 -- Verify the ENTIRE registered synthetic cohort before selecting eligible members.
 -- Never inspect or snapshot unrelated Auth heads. This is not a production roster adapter.
 if exists(select 1 from auth.users au left join private.matching_input_heads ih on ih.user_id=au.id where au.id=any(s.fixture_users) and ih.user_id is null) then
   raise exception using errcode='22023',message='Missing matching history head.';
 end if;
 for h in select * from private.matching_input_heads where user_id=any(s.fixture_users) order by user_id loop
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
 for h in select * from private.matching_input_heads where user_id=any(s.fixture_users) and first_admitted_at<r.cutoff_at order by user_id loop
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


revoke all on function private.matching_prepare_registered_shadow(uuid,bigint)
 from public,anon,authenticated,service_role,matching_shadow_worker,matching_contract_worker;
