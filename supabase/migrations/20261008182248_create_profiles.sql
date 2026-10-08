
-- ==========================================
-- 1. SCHEMA PRIVATA PENTRU FUNCTII INTERNE
-- ==========================================

create schema if not exists private;

revoke all on schema private from public, anon, authenticated;

-- Authenticated poate executa exclusiv functiile
-- private pentru care acordam permisiune.
grant usage on schema private to authenticated;


-- ==========================================
-- 2. TABELUL PROFILES
-- ==========================================

create table public.profiles (
  id uuid primary key
    references auth.users(id) on delete cascade,

  first_name text,
  birth_date date,
  gender text,
  gender_custom text,
  city text,
  bio text,

  onboarding_completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint valid_first_name check (
    first_name is null or
    char_length(btrim(first_name)) between 1 and 50
  ),

  constraint valid_gender check (
    gender is null or gender in (
      'man',
      'woman',
      'non_binary',
      'self_describe',
      'prefer_not_to_say'
    )
  ),

  constraint valid_gender_custom check (
    (
      gender = 'self_describe'
      and gender_custom is not null
      and char_length(btrim(gender_custom)) between 1 and 100
    )
    or (
      gender is distinct from 'self_describe'
      and gender_custom is null
    )
  ),

  constraint valid_city check (
    city is null or
    char_length(btrim(city)) between 1 and 100
  ),

  constraint valid_bio check (
    bio is null or char_length(bio) <= 500
  )
);


-- ==========================================
-- 3. ROW LEVEL SECURITY
-- ==========================================

alter table public.profiles enable row level security;

revoke all on public.profiles from anon, authenticated;

grant select on public.profiles to authenticated;

grant update (
  first_name,
  birth_date,
  gender,
  gender_custom,
  city,
  bio
) on public.profiles to authenticated;

create policy "Users read own profile"
on public.profiles
for select
to authenticated
using ((select auth.uid()) = id);

create policy "Users update own profile"
on public.profiles
for update
to authenticated
using ((select auth.uid()) = id)
with check ((select auth.uid()) = id);


-- ==========================================
-- 4. VALIDARI PE SERVER
-- ==========================================

create function private.validate_profile_update()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- Data nasterii trebuie sa corespunda
  -- unei persoane de cel putin 18 ani.
  if new.birth_date is not null and
     new.birth_date >
       (current_date - interval '18 years')::date
  then
    raise exception 'User must be at least 18 years old';
  end if;

  -- Un profil finalizat nu poate pierde
  -- campurile obligatorii.
  if new.onboarding_completed_at is not null and (
    new.first_name is null or
    new.birth_date is null or
    new.gender is null or
    new.city is null
  ) then
    raise exception 'Completed profile requires mandatory fields';
  end if;

  new.updated_at := now();

  return new;
end;
$$;

create trigger before_profile_update
before update on public.profiles
for each row
execute function private.validate_profile_update();


-- ==========================================
-- 5. CREARE AUTOMATA DUPA SIGNUP
-- ==========================================

create function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id)
  values (new.id);

  return new;
end;
$$;

create trigger on_auth_user_created
after insert on auth.users
for each row
execute function private.handle_new_user();


-- ==========================================
-- 6. FINALIZARE ONBOARDING SECURIZATA
-- ==========================================

create function private.finish_onboarding()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;

  update public.profiles
  set onboarding_completed_at = now()
  where id = v_user_id
    and onboarding_completed_at is null
    and first_name is not null
    and birth_date is not null
    and birth_date <=
      (current_date - interval '18 years')::date
    and gender is not null
    and city is not null;

  if not found then
    if exists (
      select 1
      from public.profiles
      where id = v_user_id
        and onboarding_completed_at is not null
    ) then
      return;
    end if;

    raise exception 'Profile incomplete or not eligible';
  end if;
end;
$$;


-- ==========================================
-- 7. FUNCTIA RPC PENTRU FRONTEND
-- ==========================================

create function public.complete_onboarding()
returns void
language sql
security invoker
set search_path = ''
as $$
  select private.finish_onboarding();
$$;


-- ==========================================
-- 8. PERMISIUNI PENTRU FUNCTII
-- ==========================================

revoke execute on function
  private.validate_profile_update()
from public, anon, authenticated;

revoke execute on function
  private.handle_new_user()
from public, anon, authenticated;

revoke execute on function
  private.finish_onboarding()
from public, anon, authenticated;

grant execute on function
  private.finish_onboarding()
to authenticated;

revoke execute on function
  public.complete_onboarding()
from public, anon, authenticated;

grant execute on function
  public.complete_onboarding()
to authenticated;
