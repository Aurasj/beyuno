-- Permanent preferences only. Age limits are inclusive, 18 through 120.
create table public.dating_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  preferred_genders text[] not null,
  min_age integer not null,
  max_age integer not null,
  relationship_intention text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint valid_preferred_genders check (
    cardinality(preferred_genders) between 1 and 5
    and array_ndims(preferred_genders) = 1
    and array_lower(preferred_genders, 1) = 1
    and array_position(preferred_genders, null) is null
    and preferred_genders <@ array['man', 'woman', 'non_binary', 'self_describe', 'prefer_not_to_say']::text[]
    -- Each supported category contributes at most one, rejecting duplicates.
    and cardinality(preferred_genders) =
      (case when 'man' = any(preferred_genders) then 1 else 0 end) +
      (case when 'woman' = any(preferred_genders) then 1 else 0 end) +
      (case when 'non_binary' = any(preferred_genders) then 1 else 0 end) +
      (case when 'self_describe' = any(preferred_genders) then 1 else 0 end) +
      (case when 'prefer_not_to_say' = any(preferred_genders) then 1 else 0 end)
  ),
  constraint valid_preferred_ages check (min_age >= 18 and max_age <= 120 and min_age <= max_age),
  constraint valid_relationship_intention check (relationship_intention in ('long_term', 'casual', 'figuring_out'))
);

alter table public.dating_preferences enable row level security;
revoke all on public.dating_preferences from public, anon, authenticated;
grant select on public.dating_preferences to authenticated;
grant insert (user_id, preferred_genders, min_age, max_age, relationship_intention)
  on public.dating_preferences to authenticated;
grant update (preferred_genders, min_age, max_age, relationship_intention)
  on public.dating_preferences to authenticated;

create policy "Read own dating preferences" on public.dating_preferences
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Insert own dating preferences" on public.dating_preferences
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Update own dating preferences" on public.dating_preferences
  for update to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create function private.touch_dating_preferences()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function private.touch_dating_preferences() from public, anon, authenticated;
create trigger touch_dating_preferences before update on public.dating_preferences
  for each row execute function private.touch_dating_preferences();
