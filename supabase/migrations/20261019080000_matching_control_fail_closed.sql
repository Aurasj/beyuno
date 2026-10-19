-- Phase 4.2 security review: missing authoritative control rows deny NEW work.
-- Generated from the reviewed current function definitions; CREATE OR REPLACE
-- preserves existing ACLs. Existing conversation receipt authorization is unchanged.
select pg_advisory_xact_lock(2101,1);
CREATE OR REPLACE FUNCTION private.operational_publish_core(rid uuid, worker_id uuid, gen bigint, token bigint, request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r private.matching_rounds;o private.operational_rounds;p private.operational_releases;data jsonb;t timestamptz;
 release uuid:=gen_random_uuid();cid uuid;pair jsonb;m record;request_hash_value text;begin
 perform private.lifecycle_gate();perform private.operational_guard(rid);

 select * into r from private.matching_rounds where id=rid for update;
 select * into o from private.operational_rounds where round_id=rid for update;
 request_hash_value:=private.worker_hash(jsonb_build_array(rid,worker_id,gen,token,request,o.input_digest,o.result_digest));
 select * into p from private.operational_releases where round_id=rid;
 if found then
  if p.request_hash is distinct from request_hash_value or p.request_id is distinct from request then raise exception using errcode='22023';end if;
  return jsonb_build_object('status','completed','release_id',p.id,'admitted_at',p.admitted_at,'expires_at',p.expires_at,'pair_count',p.pair_count);
 end if;
 if exists(select 1 from private.operational_rounds where round_id=rid and mode='production')
 and not coalesce((select production_enabled from private.operational_boundary where singleton),false) then raise exception using errcode='42501',message='Production publication disabled';end if;
 if o.state<>'ready' or request is distinct from o.request_id or row(o.worker,o.generation,o.fence) is distinct from row(worker_id,gen,token)
 or o.lease_until is null or o.lease_until<=clock_timestamp() then raise exception using errcode='40001';end if;
 -- Gate -> round -> ordered participation/safety -> ordered relationships. No solve under lock.
 perform 1 from private.matching_participation where user_id in(select user_id from private.operational_inputs where round_id=rid) order by user_id for update;
 perform 1 from private.matching_account_state where user_id in(select user_id from private.operational_inputs where round_id=rid) order by user_id for update;
 perform 1 from private.conversations where user_low in(select user_id from private.operational_inputs where round_id=rid)
  or user_high in(select user_id from private.operational_inputs where round_id=rid) order by id for update;
 perform 1 from private.daily_matches where user_low in(select user_id from private.operational_inputs where round_id=rid)
  or user_high in(select user_id from private.operational_inputs where round_id=rid) order by id for update;
 for m in select id from private.daily_matches where state='open' and expires_at<=private.operational_now(rid)
  and round_id<>rid and private.operational_origin(release_id)
  and (user_low in(select user_id from private.operational_inputs where round_id=rid) or user_high in(select user_id from private.operational_inputs where round_id=rid)) order by conversation_id loop
  perform private.synthetic_finalize_one(m.id);
 end loop;
 data:=private.operational_payload(rid);
 if private.worker_hash(data)<>o.input_digest then
  update private.operational_rounds set state='new',generation=generation+1,lease_until=null,payload=null,result=null,input_digest=null,result_digest=null,request_id=null where round_id=rid;
  return jsonb_build_object('status','recompute');
 end if;
 perform private.precompute_validate(data,o.result);
 -- Admission, sampled after the gates/locks/validation. NOT commit visibility time.
 t:=private.operational_now(rid);
 if t<r.planned_publish_at or t>=r.stale_at or o.lease_until<=clock_timestamp() then raise exception using errcode='22023',message='Publication admission closed';end if;
 insert into private.operational_releases values(release,rid,request,request_hash_value,gen,token,t,private.round_deadline(rid,t),
  jsonb_array_length(o.result->'pairs'),o.input_digest,o.result_digest);
 for pair in select value from jsonb_array_elements(o.result->'pairs') order by value->>0,value->>1 loop
  cid:=gen_random_uuid();
  insert into private.conversations(id,user_low,user_high) values(cid,(pair->>0)::uuid,(pair->>1)::uuid);
  insert into private.daily_matches(round_id,conversation_id,user_low,user_high,release_id,published_at,state)
   values(rid,cid,(pair->>0)::uuid,(pair->>1)::uuid,release,t,'open');
 end loop;
 update private.operational_rounds set state='completed',lease_until=null where round_id=rid;
 update private.matching_rounds set state='completed',published_at=t,completed_at=t,eligible_count=(data->>'eligible_count')::integer,
  pair_count=jsonb_array_length(o.result->'pairs'),edge_count=jsonb_array_length(data->'edges'),validation_status='passed' where id=rid;
 perform private.operational_reconcile(rid);
 insert into private.matching_events(round_id,stage,state,eligible_count,edge_count,pair_count,validation_status)
 values(rid,'publish','succeeded',(data->>'eligible_count')::integer,jsonb_array_length(data->'edges'),jsonb_array_length(o.result->'pairs'),'passed');
 return jsonb_build_object('status','completed','release_id',release,'admitted_at',t,'expires_at',private.round_deadline(rid,t),'pair_count',jsonb_array_length(o.result->'pairs'));
end$function$;
CREATE OR REPLACE FUNCTION private.beta_admit_new(u uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 perform private.lifecycle_gate();
 if not coalesce((select clean_initialized from private.beta_environment where singleton),false) then raise exception using errcode='42501';end if;
 if exists(select 1 from private.beta_admissions where user_id=u and scope_id is null) then return;end if;
 if not exists(select 1 from auth.users a join private.beta_account_origins o on o.user_id=a.id cross join private.beta_environment e
 where a.id=u and o.recorded_at>=e.initialized_at and a.email_confirmed_at is not null and not a.is_anonymous and a.deleted_at is null
 and exists(select 1 from private.beta_invitations i where i.email_digest=encode(sha256(convert_to(lower(btrim(a.email)),'UTF8')),'hex') and i.expires_at>clock_timestamp()))
 or exists(select 1 from private.match_participants where user_id=u)
 or exists(select 1 from private.published_assignments where u in(user_low,user_high))
 or exists(select 1 from private.connections where u in(user_low,user_high))
 or exists(select 1 from private.operational_baselines where user_id=u)
 or exists(select 1 from private.matching_shadow_scopes where u=any(fixture_users)) then
 raise exception using errcode='42501',message='New-account history or invitation unavailable';end if;
 insert into private.beta_admissions(user_id) values(u);
end$function$;
CREATE OR REPLACE FUNCTION private.beta_seed_round_baselines(rid uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r private.matching_rounds;o private.operational_rounds;u uuid;begin
 perform private.lifecycle_gate();perform private.operational_guard(rid);
 select * into r from private.matching_rounds where id=rid for update;
 select * into o from private.operational_rounds where round_id=rid for update;
 if o.mode<>'production' or not coalesce((select production_enabled from private.operational_boundary where singleton),false)
 or r.round_date<>(clock_timestamp() at time zone 'Europe/Bucharest')::date or clock_timestamp()<r.cutoff_at or clock_timestamp()>=r.stale_at then
 raise exception using errcode='42501',message='Enabled canonical cutoff required';end if;
 -- Only new, origin-verified admitted accounts with no baseline may enter. A
 -- missing/unsupported EXISTING baseline is not repaired by assigning zero.
 for u in select a.user_id from private.beta_admissions a join private.beta_account_origins b on b.user_id=a.user_id
 cross join private.beta_environment e where a.scope_id is null and a.revoked_at is null and a.admitted_at<r.cutoff_at
 and b.recorded_at>=e.initialized_at and e.clean_initialized
 and not exists(select 1 from private.operational_baselines where user_id=a.user_id) order by a.user_id loop
 if exists(select 1 from private.published_assignments where u in(user_low,user_high))
 or exists(select 1 from private.match_participants where user_id=u)
 or exists(select 1 from private.connections where u in(user_low,user_high))
 or exists(select 1 from private.matching_shadow_scopes where u=any(fixture_users))
 or exists(select 1 from private.operational_outcomes where user_id=u)
 or exists(select 1 from private.matching_round_participants p join private.matching_rounds m on m.id=p.round_id where p.user_id=u and m.state='completed') then
 raise exception using errcode='42501',message='Empty initial history not proven';end if;
 insert into private.operational_baselines values(u,null,r.round_date,'verified_clean_beta_account');
 insert into private.operational_fairness_heads values(u,r.round_date-1,0,0);
 end loop;
end$function$;
CREATE OR REPLACE FUNCTION private.operational_guard(rid uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r private.operational_rounds;s private.operational_test_scopes;begin
 if current_setting('role')<>'matching_contract_worker' and not(session_user='postgres' and current_setting('role')='none') then raise exception using errcode='42501';end if;
 select * into r from private.operational_rounds where round_id=rid;
 if r.round_id is null then raise exception using errcode='42501';end if;
 if r.mode='production' then
 if not coalesce((select clean_initialized from private.beta_environment where singleton),false) then raise exception using errcode='42501',message='Independent clean beta required';end if;
 else
 select * into s from private.operational_test_scopes where id=r.scope_id;
 perform private.synthetic_publication_provenance(s.root_round);
 if not exists(select 1 from private.matching_shadow_scopes x cross join private.operational_boundary b where x.round_id=s.root_round and x.fixture_started_at>=b.fixture_floor) then raise exception using errcode='42501';end if;
 end if;
end$function$;
CREATE OR REPLACE FUNCTION private.beta_initialize_clean()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$begin
 if not exists(select 1 from private.beta_environment where singleton) or not exists(select 1 from private.operational_boundary where singleton) then raise exception using errcode='42501',message='Service configuration unavailable';end if;

 perform private.beta_owner();perform private.lifecycle_gate();
 if exists(select 1 from auth.users) or exists(select 1 from private.published_assignments)
 or exists(select 1 from private.operational_baselines) or exists(select 1 from private.matching_rounds) then
 raise exception using errcode='42501',message='A verified empty independent environment is required';end if;
 update private.beta_environment set clean_initialized=true,initialized_at=clock_timestamp() where singleton and not clean_initialized;
end$function$;
CREATE OR REPLACE FUNCTION private.beta_auth_capture()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$begin
 if not exists(select 1 from private.beta_environment where singleton) or not exists(select 1 from private.operational_boundary where singleton) then raise exception using errcode='42501',message='Service configuration unavailable';end if;

 if tg_op='INSERT' then insert into private.beta_account_origins(user_id) values(new.id);end if;
 if new.email_confirmed_at is not null and (select clean_initialized from private.beta_environment where singleton) then perform private.beta_admit_new(new.id);end if;
 perform private.beta_auto_participate(new.id);return null;
end$function$;
CREATE OR REPLACE FUNCTION private.check_signup_age(event jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$begin
 if not exists(select 1 from private.beta_environment where singleton) or not exists(select 1 from private.operational_boundary where singleton) then return jsonb_build_object('error',jsonb_build_object('http_code',503,'message','Registration unavailable.'));end if;

 if (select clean_initialized from private.beta_environment where singleton) and not exists(
 select 1 from private.beta_invitations where email_digest=encode(sha256(convert_to(lower(btrim(event->'user'->>'email')),'UTF8')),'hex') and expires_at>clock_timestamp()) then
 return jsonb_build_object('error',jsonb_build_object('http_code',403,'message','Registration is by invitation.'));end if;
 return private.beta_original_signup_check(event);
end$function$;
CREATE OR REPLACE FUNCTION private.beta_daily_status_core()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare u uuid;p private.matching_participation;o private.operational_rounds;m record;cid uuid;rid uuid;
 d date;t timestamptz;state_value text;next_day date;ad private.beta_admissions;outcome_value text;begin
 u:=private.matching_verified_user();perform private.lifecycle_gate();
 t:=clock_timestamp();d:=(t at time zone 'Europe/Bucharest')::date;
 select * into ad from private.beta_admissions where user_id=u;
 if ad.scope_id is not null then
 select x.round_id into rid from private.operational_rounds x join private.matching_rounds r on r.id=x.round_id where x.scope_id=ad.scope_id order by r.round_date desc limit 1;
 t:=private.operational_now(rid);d:=(t at time zone 'Europe/Bucharest')::date;
 end if;
 select * into p from private.matching_participation where user_id=u;
 select x.* into o from private.operational_rounds x join private.matching_rounds r on r.id=x.round_id
 where r.round_date=d and ((ad.scope_id is null and x.mode='production') or x.scope_id=ad.scope_id);
 next_day:=greatest(p.eligible_from_round_date,private.matching_next_round(t));
 -- Expiry, safety and membership are always authorized by the existing backend.
 for m in select m0.conversation_id from private.daily_matches m0 join private.conversations c on c.id=m0.conversation_id
 where u in(m0.user_low,m0.user_high) and c.state='active' and c.kind='temporary' order by m0.published_at desc limit 2 loop
 begin perform private.lifecycle_authorize(m.conversation_id,u);cid:=m.conversation_id;exit;
 exception when insufficient_privilege then cid:=null;end;
 end loop;
 if cid is not null then state_value:='matched';
 elsif ad.user_id is null or ad.revoked_at is not null then state_value:='disabled';
 elsif not coalesce(p.enabled,false) then state_value:='paused';
 elsif not private.profile_disclosure_active(u) or not exists(select 1 from public.dating_preferences where user_id=u) then state_value:='setup';
 elsif o.state='completed' then
 select outcome into outcome_value from private.operational_outcomes where round_id=o.round_id and user_id=u;
 state_value:=case when outcome_value='eligible_unmatched' then 'unmatched' else 'scheduled' end;
 elsif o.state in('failed','cancelled') and exists(select 1 from private.operational_outcomes where round_id=o.round_id and user_id=u) then state_value:='failed';
 elsif ad.scope_id is null and not coalesce((select production_enabled from private.operational_boundary where singleton),false) then state_value:='disabled';
 elsif t>=(d+time '20:00') at time zone 'Europe/Bucharest' then state_value:='delayed';
 elsif t>=(d+time '19:55') at time zone 'Europe/Bucharest' then state_value:='preparing';
 else state_value:='scheduled';end if;
 return jsonb_build_object('state',state_value,'enabled',coalesce(p.enabled,false),'revision',coalesce(p.revision,0),
 'next_round',next_day,'round_date',d,'conversation_id',cid,'publication_enabled',(select production_enabled from private.operational_boundary where singleton));
end$function$;
CREATE OR REPLACE FUNCTION private.beta_automation_tick_core(root uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare sid uuid;rid uuid;d date;t timestamptz;r private.matching_rounds;o private.operational_rounds;m record;begin
 perform private.lifecycle_gate();
 if current_setting('role')<>'matching_contract_worker' and not(session_user='postgres' and current_setting('role')='none') then raise exception using errcode='42501';end if;
 if root is not null then
 perform private.operational_guard(root);
 select scope_id into sid from private.operational_rounds where round_id=root and mode='contract_test';
 if sid is null then raise exception using errcode='42501';end if;
 t:=private.operational_now(root);
 else t:=clock_timestamp();end if;
 d:=(t at time zone 'Europe/Bucharest')::date;
 -- Expiration resolution continues even while admission of NEW rounds is disabled.
 for m in select dm.id from private.daily_matches dm join private.operational_rounds op on op.round_id=dm.round_id
 where dm.state='open' and dm.expires_at<=t and ((root is null and op.mode='production') or (sid is not null and op.scope_id=sid))
 order by dm.conversation_id limit 32 loop
 perform private.synthetic_finalize_one(m.id);
 end loop;
 if root is null and (not coalesce((select clean_initialized from private.beta_environment where singleton),false)
 or not coalesce((select production_enabled from private.operational_boundary where singleton),false)) then return jsonb_build_object('status','disabled');end if;
 if t<(d+time '19:55') at time zone 'Europe/Bucharest' then return jsonb_build_object('status','waiting');end if;
 select * into r from private.matching_rounds where round_date=d for update;
 if r.id is null then
 if root is not null or t>=(d+time '22:00') at time zone 'Europe/Bucharest' then return jsonb_build_object('status','waiting');end if;
 insert into private.matching_rounds(round_date,policy_version,deadline_policy) values(d,'phase-4.0-operational','daily-fixed-expiration-v2') returning * into r;
 insert into private.operational_rounds(round_id,mode) values(r.id,'production');
 end if;
 select * into o from private.operational_rounds where round_id=r.id for update;
 if o.round_id is null or (root is not null and o.scope_id is distinct from sid) or (root is null and o.mode<>'production') then raise exception using errcode='42501';end if;
 rid:=r.id;
 if o.state in('completed','failed','cancelled') then return jsonb_build_object('status',o.state,'round_id',rid);end if;
 -- At the gate, a legitimately admitted publisher has either committed or rolled
 -- back before this transaction can terminalize its round. Clock alone never
 -- manufactures an unmatched result.
 if t>=r.stale_at or o.attempts>=10 then
 perform private.operational_finish_failed(rid,false);
 return jsonb_build_object('status','failed','round_id',rid);
 end if;
 if o.state='ready' and o.lease_until>clock_timestamp() then
 return jsonb_build_object('status','ready','round_id',rid,'admission_open',t>=r.planned_publish_at,
 'worker',o.worker,'generation',o.generation,'fence',o.fence,'request_id',o.request_id);
 end if;
 if o.lease_until>clock_timestamp() then return jsonb_build_object('status','busy','round_id',rid);end if;
 return jsonb_build_object('status','prepare','round_id',rid);
end$function$;
CREATE OR REPLACE FUNCTION public.get_my_daily_matching()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare u uuid;value jsonb;begin
 if not exists(select 1 from private.beta_environment where singleton) or not exists(select 1 from private.operational_boundary where singleton) then raise exception using errcode='42501',message='Service configuration unavailable';end if;

 u:=private.matching_verified_user();perform private.lifecycle_gate();
 value:=private.beta_daily_account_status_core();
 if value->>'state'='paused' and not exists(select 1 from private.matching_participation where user_id=u and first_started_at is not null) then
 return value||jsonb_build_object('state','setup','conversation_id',null);end if;
 return value;
end$function$;
CREATE OR REPLACE FUNCTION private.beta_attach_canonical_round()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t timestamptz;d date;r private.matching_rounds;begin
 perform private.lifecycle_gate();
 if current_setting('role')<>'matching_contract_worker' and not(session_user='postgres' and current_setting('role')='none') then raise exception using errcode='42501';end if;
 if not coalesce((select clean_initialized from private.beta_environment where singleton),false) or not coalesce((select production_enabled from private.operational_boundary where singleton),false) then return;end if;
 t:=clock_timestamp();d:=(t at time zone 'Europe/Bucharest')::date;
 if t<(d+time '19:55') at time zone 'Europe/Bucharest' or t>=(d+time '22:00') at time zone 'Europe/Bucharest' then return;end if;
 select * into r from private.matching_rounds where round_date=d for update;
 if r.id is null or exists(select 1 from private.operational_rounds where round_id=r.id) then return;end if;
 if r.state<>'scheduled' or r.deadline_policy<>'daily-fixed-expiration-v2' or r.policy_version<>'phase-4.0-operational'
 or r.shadow_snapshot_at is not null or r.published_at is not null
 or exists(select 1 from private.matching_shadow_scopes where round_id=r.id)
 or exists(select 1 from private.matching_shadow_inputs where round_id=r.id)
 or exists(select 1 from private.matching_round_participants where round_id=r.id)
 or exists(select 1 from private.daily_matches where round_id=r.id) then
 raise exception using errcode='42501',message='Unowned or frozen canonical round';end if;
 insert into private.operational_rounds(round_id,mode) values(r.id,'production');
end$function$;
CREATE OR REPLACE FUNCTION private.beta_recovery_tick_core(root uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare sid uuid;t timestamptz;d date;old record;result jsonb;begin
 perform private.lifecycle_gate();
 if current_setting('role')<>'matching_contract_worker' and not(session_user='postgres' and current_setting('role')='none') then raise exception using errcode='42501';end if;
 if root is null then
 if not coalesce((select clean_initialized from private.beta_environment where singleton),false) or not coalesce((select production_enabled from private.operational_boundary where singleton),false) then return private.beta_automation_tick_core(null);end if;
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
end$function$;
CREATE OR REPLACE FUNCTION private.matching_automation_tick(root uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$begin
 if not exists(select 1 from private.beta_environment where singleton) or not exists(select 1 from private.operational_boundary where singleton) then return jsonb_build_object('status','disabled');end if;

 perform private.lifecycle_gate();
 if current_setting('role')<>'matching_contract_worker' and not(session_user='postgres' and current_setting('role')='none') then raise exception using errcode='42501';end if;
 if root is null then perform private.beta_attach_canonical_round();end if;
 return private.beta_recovery_tick_core(root);
end$function$;