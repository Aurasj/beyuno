-- Phase 4.1/4.2 bootstrap correction. Admission and automatic participation intent
-- may precede service activation. Do not start a historical calendar at signup.
-- Existing baselines/outcomes are NEVER reset or rewritten.
select pg_advisory_xact_lock(2101,1);
create or replace function private.beta_admit_new(u uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 perform private.lifecycle_gate();
 if not(select clean_initialized from private.beta_environment where singleton) then raise exception using errcode='42501';end if;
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
end$$;

create function private.beta_seed_round_baselines(rid uuid) returns void language plpgsql security definer set search_path='' as $$
declare r private.matching_rounds;o private.operational_rounds;u uuid;begin
 perform private.lifecycle_gate();perform private.operational_guard(rid);
 select * into r from private.matching_rounds where id=rid for update;
 select * into o from private.operational_rounds where round_id=rid for update;
 if o.mode<>'production' or not(select production_enabled from private.operational_boundary where singleton)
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
end$$;
alter function private.operational_freeze(uuid) rename to beta_freeze_core;
create function private.operational_freeze(rid uuid) returns void language plpgsql security definer set search_path='' as $$begin
 if exists(select 1 from private.operational_rounds where round_id=rid and mode='production') then perform private.beta_seed_round_baselines(rid);end if;
 perform private.beta_freeze_core(rid);
end$$;
revoke all on function private.beta_seed_round_baselines(uuid),private.beta_freeze_core(uuid),private.operational_freeze(uuid)
 from public,anon,authenticated,service_role,matching_contract_worker,matching_shadow_worker,photo_storage_backend;
