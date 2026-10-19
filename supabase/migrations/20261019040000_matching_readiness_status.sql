-- Phase 4.1 review repair: never present an incomplete newly admitted setup as
-- an intentional Pause or invite it to a Resume that cannot yet succeed.
select pg_advisory_xact_lock(2101,1);
alter function public.get_my_daily_matching() set schema private;
alter function private.get_my_daily_matching() rename to beta_daily_account_status_core;
create function public.get_my_daily_matching() returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid;value jsonb;begin
 u:=private.matching_verified_user();perform private.lifecycle_gate();
 value:=private.beta_daily_account_status_core();
 if value->>'state'='paused' and not exists(select 1 from private.matching_participation where user_id=u and first_started_at is not null) then
 return value||jsonb_build_object('state','setup','conversation_id',null);end if;
 return value;
end$$;
revoke all on function private.beta_daily_account_status_core() from public,anon,authenticated,service_role,matching_contract_worker,matching_shadow_worker,photo_storage_backend;
revoke all on function public.get_my_daily_matching() from public,anon,service_role;
grant execute on function public.get_my_daily_matching() to authenticated;
