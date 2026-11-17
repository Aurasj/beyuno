-- One-time owner bootstrap without opening public registration.
-- Candidate only: do not install until legal text and the exact owner email are approved.
begin;
set local statement_timeout='5s';
set local lock_timeout='2s';
select pg_advisory_xact_lock(2101,1);

create table private.owner_bootstrap (
 singleton boolean primary key default true check(singleton),
 email_digest text not null check(email_digest ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz not null,
 approval_id uuid not null,
 created_at timestamptz not null default clock_timestamp(),
 used_at timestamptz,
 used_by uuid,
 check ((used_at is null)=(used_by is null))
);
alter table private.owner_bootstrap enable row level security;
revoke all on private.owner_bootstrap from public,anon,authenticated,service_role,supabase_auth_admin;

create function private.owner_bootstrap_matches(p_email text)
returns boolean language sql volatile security definer set search_path='' as $$
 select p_email is not null and exists(
  select 1 from private.owner_bootstrap b
  where b.singleton and b.used_at is null and b.expires_at>clock_timestamp()
   and b.email_digest=encode(sha256(convert_to(lower(btrim(p_email)),'UTF8')),'hex')
   and not exists(select 1 from private.safety_moderators where active)
 )
$$;

create function private.owner_bootstrap_legal(
 p_email text,p_birth date,p_age boolean,p_terms boolean,p_privacy boolean,
 p_tv text,p_th text,p_pv text,p_ph text
) returns void language plpgsql security definer set search_path='' as $$
begin
 if not private.owner_bootstrap_matches(p_email)
  or p_birth is null
  or p_birth>((clock_timestamp() at time zone 'Europe/Bucharest')::date-interval '18 years')::date
  or p_birth<((clock_timestamp() at time zone 'Europe/Bucharest')::date-interval '120 years')::date
  or p_age is distinct from true or p_terms is distinct from true or p_privacy is distinct from true
  or not exists(
   select 1 from private.public_registration_policy r
   join public.legal_documents t on t.id=r.terms_document
   join public.legal_documents p on p.id=r.privacy_document
   where r.singleton and r.approval_id is not null
    and t.is_active and t.document_type='terms' and p.is_active and p.document_type='privacy'
    and t.version=p_tv and p.version=p_pv
    and r.terms_sha256=p_th and r.privacy_sha256=p_ph
  )
 then raise exception using errcode='42501',message='Valid owner bootstrap and current legal choices required';end if;
end
$$;

create function private.configure_owner_bootstrap(
 p_email text,p_expires_at timestamptz,p_approval uuid,p_confirmation text
) returns void language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 perform private.beta_owner();
 perform private.lifecycle_gate();
 if p_email is null or length(p_email)>320
  or p_email!~*'^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  or p_expires_at is null or p_expires_at<=clock_timestamp()
  or p_expires_at>clock_timestamp()+interval '30 minutes'
  or p_approval is null
  or p_confirmation is distinct from 'owner-approved-one-time-moderator-bootstrap'
  or exists(select 1 from private.safety_moderators where active)
  or exists(select 1 from private.owner_bootstrap where used_at is not null)
  or not exists(
   select 1 from private.public_registration_policy r
   join public.legal_documents t on t.id=r.terms_document
   join public.legal_documents p on p.id=r.privacy_document
   where r.singleton and not r.enabled and not r.google_enabled
    and r.approval_id is not null
    and t.is_active and t.document_type='terms'
    and p.is_active and p.document_type='privacy'
    and r.terms_sha256 ~ '^[a-f0-9]{64}$' and r.privacy_sha256 ~ '^[a-f0-9]{64}$'
  )
 then raise exception using errcode='42501',message='Owner bootstrap preconditions rejected';end if;

 insert into private.owner_bootstrap(singleton,email_digest,expires_at,approval_id)
 values(true,encode(sha256(convert_to(lower(btrim(p_email)),'UTF8')),'hex'),p_expires_at,p_approval)
 on conflict(singleton) do update set email_digest=excluded.email_digest,
  expires_at=excluded.expires_at,approval_id=excluded.approval_id,created_at=clock_timestamp()
 where private.owner_bootstrap.used_at is null;
 get diagnostics n=row_count;
 if n<>1 then raise exception using errcode='42501',message='Owner bootstrap already consumed';end if;
end
$$;

revoke all on function private.owner_bootstrap_matches(text) from public,anon,authenticated,service_role,supabase_auth_admin;
revoke all on function private.owner_bootstrap_legal(text,date,boolean,boolean,boolean,text,text,text,text) from public,anon,authenticated,service_role,supabase_auth_admin;
revoke all on function private.configure_owner_bootstrap(text,timestamp with time zone,uuid,text) from public,anon,authenticated,service_role,supabase_auth_admin;

create or replace function private.check_signup_age(event jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 provider text:=event->'user'->'app_metadata'->>'provider';
 email text:=event->'user'->>'email';
 d date;
 owner_path boolean;
begin
 owner_path:=provider='email' and private.owner_bootstrap_matches(email);
 if provider not in('email','google') or provider is null
  or (not private.public_registration_open(provider='google') and not owner_path)
 then return jsonb_build_object('error',jsonb_build_object('http_code',403,'message','Registration is closed.'));end if;
 if provider='google' then return '{}'::jsonb;end if;
 begin
  if event->'user'->'user_metadata'->>'birth_date' is null
   or event->'user'->'user_metadata'->>'birth_date'!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   or event->'user'->'user_metadata'->'age_confirmed' is distinct from 'true'::jsonb
   or event->'user'->'user_metadata'->'terms_accepted' is distinct from 'true'::jsonb
   or event->'user'->'user_metadata'->'privacy_acknowledged' is distinct from 'true'::jsonb
  then raise exception using errcode='42501';end if;
  d:=(event->'user'->'user_metadata'->>'birth_date')::date;
  if owner_path then
   perform private.owner_bootstrap_legal(email,d,
    (event->'user'->'user_metadata'->>'age_confirmed')::boolean,
    (event->'user'->'user_metadata'->>'terms_accepted')::boolean,
    (event->'user'->'user_metadata'->>'privacy_acknowledged')::boolean,
    event->'user'->'user_metadata'->>'terms_version',
    event->'user'->'user_metadata'->>'terms_sha256',
    event->'user'->'user_metadata'->>'privacy_version',
    event->'user'->'user_metadata'->>'privacy_sha256');
  else
   perform private.public_registration_legal(d,
    (event->'user'->'user_metadata'->>'age_confirmed')::boolean,
    (event->'user'->'user_metadata'->>'terms_accepted')::boolean,
    (event->'user'->'user_metadata'->>'privacy_acknowledged')::boolean,
    event->'user'->'user_metadata'->>'terms_version',
    event->'user'->'user_metadata'->>'terms_sha256',
    event->'user'->'user_metadata'->>'privacy_version',
    event->'user'->'user_metadata'->>'privacy_sha256');
  end if;
 exception when others then
  return jsonb_build_object('error',jsonb_build_object('http_code',403,'message','Valid registration information required.'));
 end;
 return '{}'::jsonb;
end
$$;

create or replace function private.handle_new_user()
returns trigger language plpgsql security definer set search_path='' as $$
declare
 provider text:=new.raw_app_meta_data->>'provider';
 d date;
 r private.public_registration_policy;
 owner_path boolean;
 n integer;
begin
 perform private.lifecycle_gate();
 owner_path:=provider='email' and private.owner_bootstrap_matches(new.email);
 if provider not in('email','google') or provider is null
  or (not private.public_registration_open(provider='google') and not owner_path)
 then raise exception using errcode='42501',message='Registration is closed';end if;
 if provider='google' then
  insert into private.public_registration_records(user_id,provider,state) values(new.id,'google','pending');
  insert into private.public_registration_events(action,user_id) values('google_pending',new.id);
  return new;
 end if;
 if new.raw_user_meta_data->>'birth_date' is null
  or new.raw_user_meta_data->>'birth_date'!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  or new.raw_user_meta_data->'age_confirmed' is distinct from 'true'::jsonb
  or new.raw_user_meta_data->'terms_accepted' is distinct from 'true'::jsonb
  or new.raw_user_meta_data->'privacy_acknowledged' is distinct from 'true'::jsonb
 then raise exception using errcode='42501';end if;
 d:=(new.raw_user_meta_data->>'birth_date')::date;
 if owner_path then
  perform private.owner_bootstrap_legal(new.email,d,
   (new.raw_user_meta_data->>'age_confirmed')::boolean,
   (new.raw_user_meta_data->>'terms_accepted')::boolean,
   (new.raw_user_meta_data->>'privacy_acknowledged')::boolean,
   new.raw_user_meta_data->>'terms_version',new.raw_user_meta_data->>'terms_sha256',
   new.raw_user_meta_data->>'privacy_version',new.raw_user_meta_data->>'privacy_sha256');
  update private.owner_bootstrap set used_at=clock_timestamp(),used_by=new.id
   where singleton and used_at is null and expires_at>clock_timestamp()
    and email_digest=encode(sha256(convert_to(lower(btrim(new.email)),'UTF8')),'hex');
  get diagnostics n=row_count;
  if n<>1 then raise exception using errcode='42501',message='Owner bootstrap unavailable or already used';end if;
 else
  perform private.public_registration_legal(d,
   (new.raw_user_meta_data->>'age_confirmed')::boolean,
   (new.raw_user_meta_data->>'terms_accepted')::boolean,
   (new.raw_user_meta_data->>'privacy_acknowledged')::boolean,
   new.raw_user_meta_data->>'terms_version',new.raw_user_meta_data->>'terms_sha256',
   new.raw_user_meta_data->>'privacy_version',new.raw_user_meta_data->>'privacy_sha256');
 end if;
 select * into strict r from private.public_registration_policy where singleton;
 insert into private.public_registration_records(user_id,provider,state,completed_at,request_id,request_hash,terms_document,privacy_document,terms_sha256,privacy_sha256)
 values(new.id,'email','complete',clock_timestamp(),new.id,
  private.worker_hash(jsonb_build_array(new.id,d,r.terms_document,r.privacy_document)),
  r.terms_document,r.privacy_document,r.terms_sha256,r.privacy_sha256);
 insert into public.profiles(id,birth_date) values(new.id,d);
 insert into public.legal_acceptances(user_id,document_id,document_type) values(new.id,r.terms_document,'terms');
 insert into private.public_registration_events(action,user_id) values('completed',new.id);
 return new;
end
$$;

commit;
