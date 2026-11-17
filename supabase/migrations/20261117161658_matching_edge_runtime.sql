begin;

do $role$
begin
  if exists (select 1 from pg_roles where rolname = 'beyuno_matching_edge_login') then
    raise exception 'MATCHING_EDGE_LOGIN_ALREADY_EXISTS';
  end if;
  create role beyuno_matching_edge_login
    nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
  grant matching_contract_worker to beyuno_matching_edge_login
    with admin false, inherit false, set true;
end
$role$;

create or replace function public.beyuno_matching_runtime_config(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare config jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role'
    or p_token is null or p_token !~ '^[a-f0-9]{64}$' then
    raise exception using errcode = '42501', message = 'MATCHING_RUNTIME_DENIED';
  end if;

  select d.decrypted_secret::jsonb into config
  from vault.decrypted_secrets d
  where d.name = 'beyuno_matching_runtime';

  if config is null
    or config->>'BEYUNO_EDGE_MATCHING_TOKEN' is distinct from p_token then
    raise exception using errcode = '42501', message = 'MATCHING_RUNTIME_DENIED';
  end if;

  return config;
end
$function$;

revoke all on function public.beyuno_matching_runtime_config(text) from public, anon, authenticated, service_role;
grant execute on function public.beyuno_matching_runtime_config(text) to service_role;

commit;