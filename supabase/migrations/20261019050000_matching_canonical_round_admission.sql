-- Phase 4.1/4.2 integration review: consent may precede the worker. Never rewrite
-- legacy policies or attach a fixture/foreign prepared round to production.
select pg_advisory_xact_lock(2101,1);
create index operational_baselines_roster on private.operational_baselines(scope_id,first_date,user_id);
create index operational_rounds_scope on private.operational_rounds(scope_id,round_id);
alter function public.set_matching_round_consent(date,bigint,boolean,integer,integer,boolean) set schema private;
alter function private.set_matching_round_consent(date,bigint,boolean,integer,integer,boolean) rename to beta_original_round_consent;
create function public.set_matching_round_consent(p_date date,p_expected_revision bigint,p_approved boolean,p_min_age integer,p_max_age integer,p_intent_flexibility boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid;t timestamptz;begin
 u:=private.matching_verified_user();perform private.lifecycle_gate();t:=private.matching_history_now();
 if (select clean_initialized from private.beta_environment where singleton) then
 if not exists(select 1 from private.beta_admissions where user_id=u and scope_id is null and (not p_approved or revoked_at is null)) then raise exception using errcode='42501';end if;
 if p_approved and p_date=private.matching_next_round(t) and t<(p_date+time '19:55') at time zone 'Europe/Bucharest' then
 insert into private.matching_rounds(round_date,policy_version,deadline_policy)
 values(p_date,'phase-4.0-operational','daily-fixed-expiration-v2') on conflict(round_date) do nothing;
 if not exists(select 1 from private.matching_rounds where round_date=p_date and deadline_policy='daily-fixed-expiration-v2' and policy_version='phase-4.0-operational') then
 raise exception using errcode='42501',message='Canonical round policy unavailable';end if;
 end if;end if;
 -- Retained original validation, revision, cutoff and withdrawal semantics.
 return private.beta_original_round_consent(p_date,p_expected_revision,p_approved,p_min_age,p_max_age,p_intent_flexibility);
end$$;

create function private.beta_attach_canonical_round() returns void language plpgsql security definer set search_path='' as $$
declare t timestamptz;d date;r private.matching_rounds;begin
 perform private.lifecycle_gate();
 if current_setting('role')<>'matching_contract_worker' and not(session_user='postgres' and current_setting('role')='none') then raise exception using errcode='42501';end if;
 if not(select clean_initialized from private.beta_environment where singleton) or not(select production_enabled from private.operational_boundary where singleton) then return;end if;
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
end$$;
alter function private.matching_automation_tick(uuid) rename to beta_recovery_tick_core;
create function private.matching_automation_tick(root uuid default null) returns jsonb language plpgsql security definer set search_path='' as $$begin
 perform private.lifecycle_gate();
 if current_setting('role')<>'matching_contract_worker' and not(session_user='postgres' and current_setting('role')='none') then raise exception using errcode='42501';end if;
 if root is null then perform private.beta_attach_canonical_round();end if;
 return private.beta_recovery_tick_core(root);
end$$;
revoke all on function private.beta_original_round_consent(date,bigint,boolean,integer,integer,boolean),private.beta_attach_canonical_round(),private.beta_recovery_tick_core(uuid),private.matching_automation_tick(uuid)
 from public,anon,authenticated,service_role,photo_storage_backend,matching_shadow_worker,matching_contract_worker;
grant execute on function private.matching_automation_tick(uuid) to matching_contract_worker;
revoke all on function public.set_matching_round_consent(date,bigint,boolean,integer,integer,boolean) from public,anon,service_role;
grant execute on function public.set_matching_round_consent(date,bigint,boolean,integer,integer,boolean) to authenticated;
