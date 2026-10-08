
-- ==========================================
-- 3. BLOCAM MODIFICAREA DATEI NASTERII
-- ==========================================


-- Retragem permisiunea de UPDATE pe intregul tabel.
revoke update on table public.profiles
from authenticated;

-- Permitem doar editarea campurilor din onboarding.
grant update (
  first_name,
  gender,
  gender_custom,
  city,
  bio
)
on public.profiles
to authenticated;




-- ==========================================
-- 4. DOCUMENTE LEGALE
-- ==========================================

create table public.legal_documents (
  id uuid primary key default gen_random_uuid(),

  document_type text not null,
  version text not null,
  is_active boolean not null default false,
  created_at timestamptz not null default now(),

  constraint valid_document_type check (
    document_type in ('terms', 'privacy')
  ),

  constraint unique_document_version unique (
    document_type, version
  ),

  constraint unique_document_id_type unique (
    id, document_type
  )
);

alter table public.legal_documents
enable row level security;


-- ==========================================
-- 5. ISTORICUL ACCEPTARII TERMENILOR
-- ==========================================

create table public.legal_acceptances (
  id uuid primary key default gen_random_uuid(),

  user_id uuid not null
    references auth.users(id) on delete cascade,

  document_id uuid not null,
  document_type text not null default 'terms',

  accepted_at timestamptz not null default now(),

  constraint acceptance_terms_only check (
    document_type = 'terms'
  ),

  constraint acceptance_document_fk
    foreign key (document_id, document_type)
    references public.legal_documents(id, document_type),

  constraint unique_user_document_acceptance
    unique (user_id, document_id)
);

alter table public.legal_acceptances
enable row level security;


-- ==========================================
-- 6. PERMISIUNI
-- ==========================================

revoke all on public.legal_documents
from anon, authenticated;

revoke all on public.legal_acceptances
from anon, authenticated;



-- ==========================================
-- 7. O SINGURA VERSIUNE ACTIVA
-- ==========================================

create unique index one_active_legal_document_per_type
on public.legal_documents (document_type)
where is_active = true;

-- Auth Hook poate citi documentele legale,
-- dar nu le poate modifica.
grant select on public.legal_documents
to supabase_auth_admin;

create policy "Auth can read legal documents"
on public.legal_documents
for select
to supabase_auth_admin
using (true);


-- ==========================================
-- 8. VERIFICAM VARSTA SI TERMENII
-- ==========================================

create or replace function private.check_signup_age(event jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_birth_date_text text;
  v_birth_date date;
  v_terms_version text;
begin
  v_birth_date_text :=
    event->'user'->'user_metadata'->>'birth_date';

  v_terms_version :=
    event->'user'->'user_metadata'->>'terms_version';

  -- Verificam formatul datei nasterii.
  if v_birth_date_text is null or
     v_birth_date_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  then
    return jsonb_build_object(
      'error', jsonb_build_object(
        'http_code', 400,
        'message', 'Valid birth date required'
      )
    );
  end if;

  begin
    v_birth_date := v_birth_date_text::date;
  exception when others then
    return jsonb_build_object(
      'error', jsonb_build_object(
        'http_code', 400,
        'message', 'Invalid birth date'
      )
    );
  end;

  -- Varsta minima: 18 ani.
  if v_birth_date >
     (current_date - interval '18 years')::date
  then
    return jsonb_build_object(
      'error', jsonb_build_object(
        'http_code', 403,
        'message', 'You must be at least 18 years old'
      )
    );
  end if;

  -- Confirmarea 18+ trebuie sa fie boolean true.
  if event->'user'->'user_metadata'->'age_confirmed'
     is distinct from 'true'::jsonb
  then
    return jsonb_build_object(
      'error', jsonb_build_object(
        'http_code', 400,
        'message', 'Age confirmation required'
      )
    );
  end if;

  -- Acceptarea Termenilor este obligatorie.
  if event->'user'->'user_metadata'->'terms_accepted'
     is distinct from 'true'::jsonb
  then
    return jsonb_build_object(
      'error', jsonb_build_object(
        'http_code', 400,
        'message', 'Terms acceptance required'
      )
    );
  end if;

  -- Versiunea declarata trebuie sa fie activa.
  if not exists (
    select 1
    from public.legal_documents
    where document_type = 'terms'
      and version = v_terms_version
      and is_active = true
  ) then
    return jsonb_build_object(
      'error', jsonb_build_object(
        'http_code', 400,
        'message', 'Invalid terms version'
      )
    );
  end if;

  return '{}'::jsonb;
end;
$$;


-- ==========================================
-- 9. CREARE PROFIL + ACCEPTARE TERMENI
-- ==========================================

create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_birth_date date;
  v_terms_version text;
  v_document_id uuid;
begin
  -- Datele declarate la inregistrare
  v_birth_date :=
    (new.raw_user_meta_data->>'birth_date')::date;

  v_terms_version :=
    new.raw_user_meta_data->>'terms_version';

  -- Verificare suplimentara a varstei
  if v_birth_date is null
     or v_birth_date >
       (current_date - interval '18 years')::date
  then
    raise exception 'Valid adult birth date required';
  end if;

  -- Verificam din nou confirmarile
  if new.raw_user_meta_data->'age_confirmed'
     is distinct from 'true'::jsonb
     or new.raw_user_meta_data->'terms_accepted'
     is distinct from 'true'::jsonb
  then
    raise exception 'Required confirmations missing';
  end if;

  -- Identificam versiunea activa a Termenilor
  select id
  into v_document_id
  from public.legal_documents
  where document_type = 'terms'
    and version = v_terms_version
    and is_active = true;

  if v_document_id is null then
    raise exception 'Valid terms version required';
  end if;

  -- Cream profilul
  insert into public.profiles (
    id,
    birth_date
  )
  values (
    new.id,
    v_birth_date
  );

  -- Inregistram acceptarea Termenilor
  insert into public.legal_acceptances (
    user_id,
    document_id,
    document_type
  )
  values (
    new.id,
    v_document_id,
    'terms'
  );

  return new;
end;
$$;



-- Supabase Auth trebuie sa poata accesa
-- schema in care se afla legal_documents.

grant usage on schema public
to supabase_auth_admin;


-- Permisiuni pentru Auth Hook
grant usage on schema private
to supabase_auth_admin;

revoke all on function private.check_signup_age(jsonb)
from public, anon, authenticated;

grant execute on function private.check_signup_age(jsonb)
to supabase_auth_admin;
