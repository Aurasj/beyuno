-- Phase 2.1.1: atomic new-account initialization; NO legacy backfill.
-- Existing secure signup/profile/legal trigger remains unchanged.
create function private.matching_initialize_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Fixed trigger context and NEW.id, never a browser-supplied clearance/owner.
  if tg_op <> 'INSERT' or tg_table_schema <> 'auth' or tg_table_name <> 'users' then
    raise exception using errcode='42501', message='Invalid safety initialization context.';
  end if;
  insert into private.matching_account_state
    (user_id,suspended_at,deleting_at,safety_excluded,revision)
    values (new.id,null,null,false,1)
    on conflict (user_id) do nothing;
  return new;
end $$;
revoke all on function private.matching_initialize_new_user()
  from public, anon, authenticated, service_role, supabase_auth_admin;

-- Runs after on_auth_user_created alphabetically, but atomicity does not depend
-- on trigger ordering: any trigger failure rolls back the entire INSERT.
create trigger on_auth_user_created_matching_safety
after insert on auth.users for each row
execute function private.matching_initialize_new_user();

-- Calling this function is an explicit trusted clearance decision for ONE UUID.
-- It is not a detector of safe accounts and is never called by this migration.
-- Unlike the moderation setter, it cannot overwrite any existing state.
create function private.matching_provision_approved_account(p_user uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare inserted_count integer;
begin
  perform private.matching_require_backend();
  perform pg_catalog.pg_advisory_xact_lock(2101,1);
  -- Lock the auth identity while checking authoritative Auth restrictions.
  perform 1 from auth.users where id=p_user and deleted_at is null
    and not is_anonymous and (banned_until is null or banned_until <= clock_timestamp())
    for update;
  if not found then
    raise exception using errcode='22023', message='Account unavailable for approved provisioning.';
  end if;
  insert into private.matching_account_state
    (user_id,suspended_at,deleting_at,safety_excluded,revision)
    values (p_user,null,null,false,1)
    on conflict (user_id) do nothing;
  get diagnostics inserted_count = row_count;
  return inserted_count=1;
end $$;
revoke all on function private.matching_provision_approved_account(uuid)
  from public, anon, authenticated, service_role, supabase_auth_admin;
grant execute on function private.matching_provision_approved_account(uuid) to service_role;
