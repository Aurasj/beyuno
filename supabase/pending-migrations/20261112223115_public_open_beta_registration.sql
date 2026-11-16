-- Candidate64: public registration and Google enrollment. CLOSED on installation.
-- Authentication is never matching admission. No activation, users, credentials or schedules.
begin;
set local statement_timeout='5s';set local lock_timeout='2s';
select pg_advisory_xact_lock(2101,1);
do $baseline$ begin
 if session_user<>'postgres' or current_user<>'postgres' or current_setting('role')<>'none' or auth.uid() is not null
 or current_database()<>'postgres' or current_setting('server_version_num')::int not between 170000 and 179999
 or (select count(*) from supabase_migrations.schema_migrations)<>63
 or exists(select 1 from auth.users) or exists(select 1 from public.profiles) or exists(select 1 from storage.objects)
 or not exists(select 1 from private.beta_environment where singleton and not clean_initialized)
 or not exists(select 1 from private.operational_boundary where singleton and not production_enabled)
 or not exists(select 1 from private.notification_config where singleton and not enabled)
 then raise exception 'OPEN64_BASELINE_REJECTED';end if;
end $baseline$;
create table private.public_registration_policy (
 singleton boolean primary key default true check(singleton),mode text not null default 'public_open_beta' check(mode='public_open_beta'),
 enabled boolean not null default false,google_enabled boolean not null default false,
 terms_document uuid references public.legal_documents(id),privacy_document uuid references public.legal_documents(id),
 terms_sha256 text check(terms_sha256~'^[a-f0-9]{64}$'),privacy_sha256 text check(privacy_sha256~'^[a-f0-9]{64}$'),
 approval_id uuid,revision bigint not null default 1 check(revision>0),updated_at timestamptz not null default clock_timestamp(),
 check(not enabled or (approval_id is not null and terms_document is not null and privacy_document is not null and terms_sha256 is not null and privacy_sha256 is not null))
);
insert into private.public_registration_policy(singleton) values(true);
create table private.public_registration_records (
 user_id uuid primary key references auth.users(id) on delete cascade,provider text not null check(provider in('email','google')),
 state text not null check(state in('pending','complete','expired')),created_at timestamptz not null default clock_timestamp(),pending_until timestamptz not null default clock_timestamp()+interval '7 days',
 completed_at timestamptz,request_id uuid,request_hash text,
 terms_document uuid references public.legal_documents(id),privacy_document uuid references public.legal_documents(id),
 terms_sha256 text,privacy_sha256 text,
 check((state='complete')=(completed_at is not null)),
 check(state<>'complete' or (request_id is not null and request_hash~'^[a-f0-9]{64}$' and terms_document is not null and privacy_document is not null and terms_sha256~'^[a-f0-9]{64}$' and privacy_sha256~'^[a-f0-9]{64}$'))
);
create table private.public_registration_events (
 id bigint generated always as identity primary key,action text not null check(action in('opened','closed','google_pending','completed','expired')),
 user_id uuid,approval_id uuid,recorded_at timestamptz not null default clock_timestamp()
);
alter table private.public_registration_policy enable row level security;alter table private.public_registration_records enable row level security;alter table private.public_registration_events enable row level security;
revoke all on private.public_registration_policy,private.public_registration_records,private.public_registration_events from public,anon,authenticated,service_role;
revoke all on sequence private.public_registration_events_id_seq from public,anon,authenticated,service_role;
create function private.public_registration_immutable() returns trigger language plpgsql security definer set search_path='' as $$begin
 raise exception using errcode='42501',message='Registration evidence is immutable';end$$;
create trigger registration_event_immutable before update or delete on private.public_registration_events for each row execute function private.public_registration_immutable();
create function private.public_registration_owner() returns void language plpgsql security definer set search_path='' as $$begin
 if session_user<>'postgres' or current_setting('role')<>'none' or auth.uid() is not null then raise exception using errcode='42501';end if;perform private.lifecycle_gate();end$$;
create function private.configure_public_registration(p_enabled boolean,p_google_enabled boolean,p_terms_version text,p_terms_sha256 text,p_privacy_version text,p_privacy_sha256 text,p_approval uuid,p_confirmation text) returns void language plpgsql security definer set search_path='' as $$
declare t uuid;p uuid;begin
 perform private.public_registration_owner();
 if p_enabled is null or p_google_enabled is null or p_approval is null
 or p_confirmation is distinct from (case when p_enabled then 'owner-approved-public-open-beta-registration' else 'close-public-registration' end) then raise exception using errcode='22023';end if;
 if p_enabled then
 if not coalesce((select clean_initialized from private.beta_environment where singleton),false)
 or p_terms_version is null or p_privacy_version is null or p_terms_sha256 is null or p_privacy_sha256 is null
 or p_terms_version!~'^beyuno-terms-en-open-beta-v[1-9][0-9]*$' or p_privacy_version!~'^beyuno-privacy-en-open-beta-v[1-9][0-9]*$'
 or p_terms_sha256!~'^[a-f0-9]{64}$' or p_privacy_sha256!~'^[a-f0-9]{64}$' then raise exception using errcode='42501',message='Reviewed public legal documents and clean beta initialization required';end if;
 select id into strict t from public.legal_documents where document_type='terms' and version=p_terms_version and is_active;
 select id into strict p from public.legal_documents where document_type='privacy' and version=p_privacy_version and is_active;
 if (select count(*) from public.legal_documents where is_active and document_type in('terms','privacy'))<>2 then raise exception using errcode='42501';end if;
 end if;
 update private.public_registration_policy set enabled=p_enabled,google_enabled=p_google_enabled,
 terms_document=case when p_enabled then t else terms_document end,privacy_document=case when p_enabled then p else privacy_document end,
 terms_sha256=case when p_enabled then p_terms_sha256 else terms_sha256 end,privacy_sha256=case when p_enabled then p_privacy_sha256 else privacy_sha256 end,
 approval_id=p_approval,revision=revision+1,updated_at=clock_timestamp() where singleton;
 insert into private.public_registration_events(action,approval_id) values(case when p_enabled then 'opened' else 'closed' end,p_approval);
end$$;
create function private.public_registration_open(p_google boolean default false) returns boolean language sql volatile security definer set search_path='' as $$
 select exists(select 1 from private.public_registration_policy r join public.legal_documents t on t.id=r.terms_document join public.legal_documents p on p.id=r.privacy_document
 cross join private.beta_environment b where r.singleton and r.enabled and (not p_google or r.google_enabled) and b.singleton and b.clean_initialized
 and t.is_active and t.document_type='terms' and p.is_active and p.document_type='privacy')
$$;
create function private.public_registration_legal(p_birth date,p_age boolean,p_terms boolean,p_privacy boolean,p_tv text,p_th text,p_pv text,p_ph text) returns void language plpgsql security definer set search_path='' as $$begin
 if p_birth is null or p_birth>((clock_timestamp() at time zone 'Europe/Bucharest')::date-interval '18 years')::date
 or p_birth<((clock_timestamp() at time zone 'Europe/Bucharest')::date-interval '120 years')::date
 or p_age is distinct from true or p_terms is distinct from true or p_privacy is distinct from true
 or not exists(select 1 from private.public_registration_policy r join public.legal_documents t on t.id=r.terms_document join public.legal_documents p on p.id=r.privacy_document
 where r.singleton and r.enabled and t.is_active and p.is_active and t.version=p_tv and p.version=p_pv and r.terms_sha256=p_th and r.privacy_sha256=p_ph)
 then raise exception using errcode='42501',message='Adult birth date and current explicit legal choices required';end if;
end$$;
create function private.public_registration_actor() returns uuid language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();s text:=auth.jwt()->>'session_id';begin
 perform private.lifecycle_gate();
 if u is null or auth.role() is distinct from 'authenticated' or s is null or s!~'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
 or not exists(select 1 from auth.users where id=u and email_confirmed_at is not null and not is_anonymous and deleted_at is null and (banned_until is null or banned_until<=clock_timestamp()))
 or not exists(select 1 from auth.sessions where id=s::uuid and user_id=u and (not_after is null or not_after>clock_timestamp()))
 or exists(select 1 from private.account_deletions where user_id=u)
 then raise exception using errcode='42501',message='A current verified session is required';end if;return u;
end$$;
create or replace function private.check_signup_age(event jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare provider text:=event->'user'->'app_metadata'->>'provider';d date;begin
 if provider not in('email','google') or provider is null or not private.public_registration_open(provider='google') then return jsonb_build_object('error',jsonb_build_object('http_code',403,'message','Registration is closed.'));end if;
 if provider='google' then return '{}'::jsonb;end if;
 begin
 if event->'user'->'user_metadata'->>'birth_date' is null or event->'user'->'user_metadata'->>'birth_date'!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or event->'user'->'user_metadata'->'age_confirmed' is distinct from 'true'::jsonb or event->'user'->'user_metadata'->'terms_accepted' is distinct from 'true'::jsonb or event->'user'->'user_metadata'->'privacy_acknowledged' is distinct from 'true'::jsonb then raise exception using errcode='42501';end if;
 d:=(event->'user'->'user_metadata'->>'birth_date')::date;
 perform private.public_registration_legal(d,(event->'user'->'user_metadata'->>'age_confirmed')::boolean,(event->'user'->'user_metadata'->>'terms_accepted')::boolean,(event->'user'->'user_metadata'->>'privacy_acknowledged')::boolean,event->'user'->'user_metadata'->>'terms_version',event->'user'->'user_metadata'->>'terms_sha256',event->'user'->'user_metadata'->>'privacy_version',event->'user'->'user_metadata'->>'privacy_sha256');
 exception when others then return jsonb_build_object('error',jsonb_build_object('http_code',403,'message','Valid registration information required.'));end;
 return '{}'::jsonb;
end$$;
create or replace function private.handle_new_user() returns trigger language plpgsql security definer set search_path='' as $$
declare provider text:=new.raw_app_meta_data->>'provider';d date;r private.public_registration_policy;begin
 perform private.lifecycle_gate();
 if provider not in('email','google') or provider is null or not private.public_registration_open(provider='google') then raise exception using errcode='42501',message='Registration is closed';end if;
 if provider='google' then
 insert into private.public_registration_records(user_id,provider,state) values(new.id,'google','pending');
 insert into private.public_registration_events(action,user_id) values('google_pending',new.id);return new;
 end if;
 if new.raw_user_meta_data->>'birth_date' is null or new.raw_user_meta_data->>'birth_date'!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or new.raw_user_meta_data->'age_confirmed' is distinct from 'true'::jsonb or new.raw_user_meta_data->'terms_accepted' is distinct from 'true'::jsonb or new.raw_user_meta_data->'privacy_acknowledged' is distinct from 'true'::jsonb then raise exception using errcode='42501';end if;
 d:=(new.raw_user_meta_data->>'birth_date')::date;
 perform private.public_registration_legal(d,(new.raw_user_meta_data->>'age_confirmed')::boolean,(new.raw_user_meta_data->>'terms_accepted')::boolean,(new.raw_user_meta_data->>'privacy_acknowledged')::boolean,new.raw_user_meta_data->>'terms_version',new.raw_user_meta_data->>'terms_sha256',new.raw_user_meta_data->>'privacy_version',new.raw_user_meta_data->>'privacy_sha256');
 select * into strict r from private.public_registration_policy where singleton;
 insert into private.public_registration_records(user_id,provider,state,completed_at,request_id,request_hash,terms_document,privacy_document,terms_sha256,privacy_sha256)
 values(new.id,'email','complete',clock_timestamp(),new.id,private.worker_hash(jsonb_build_array(new.id,d,r.terms_document,r.privacy_document)),r.terms_document,r.privacy_document,r.terms_sha256,r.privacy_sha256);
 insert into public.profiles(id,birth_date) values(new.id,d);
 insert into public.legal_acceptances(user_id,document_id,document_type) values(new.id,r.terms_document,'terms');
 insert into private.public_registration_events(action,user_id) values('completed',new.id);return new;
end$$;
create or replace function private.beta_admit_new(u uuid) returns void language plpgsql security definer set search_path='' as $$begin
 perform private.lifecycle_gate();
 if not coalesce((select clean_initialized from private.beta_environment where singleton),false) then raise exception using errcode='42501';end if;
 if exists(select 1 from private.beta_admissions where user_id=u and scope_id is null) then return;end if;
 if not exists(select 1 from auth.users a join private.beta_account_origins o on o.user_id=a.id cross join private.beta_environment e join private.public_registration_records pr on pr.user_id=a.id
 where a.id=u and o.recorded_at>=e.initialized_at and e.singleton and e.clean_initialized and pr.state='complete' and a.email_confirmed_at is not null and not a.is_anonymous and a.deleted_at is null and (a.banned_until is null or a.banned_until<=clock_timestamp()))
 or exists(select 1 from private.match_participants where user_id=u) or exists(select 1 from private.published_assignments where u in(user_low,user_high))
 or exists(select 1 from private.connections where u in(user_low,user_high)) or exists(select 1 from private.operational_baselines where user_id=u)
 or exists(select 1 from private.matching_shadow_scopes where u=any(fixture_users))
 then raise exception using errcode='42501',message='New completed public account provenance unavailable';end if;
 insert into private.beta_admissions(user_id) values(u);
end$$;
create or replace function private.beta_auth_capture() returns trigger language plpgsql security definer set search_path='' as $$begin
 perform private.lifecycle_gate();
 if not exists(select 1 from private.beta_environment where singleton) or not exists(select 1 from private.operational_boundary where singleton) then raise exception using errcode='42501';end if;
 if tg_op='INSERT' then insert into private.beta_account_origins(user_id) values(new.id);end if;
 if new.email_confirmed_at is not null and coalesce((select clean_initialized from private.beta_environment where singleton),false)
 and exists(select 1 from private.public_registration_records where user_id=new.id and state='complete') then perform private.beta_admit_new(new.id);end if;
 if exists(select 1 from private.public_registration_records where user_id=new.id and state='complete') then perform private.beta_auto_participate(new.id);end if;return null;
end$$;
-- Existing privacy policies/RPCs call this same OID. Pending identities remain unavailable.
create or replace function private.privacy_available(u uuid) returns boolean language sql volatile security definer set search_path='' as $$
 select exists(select 1 from auth.users a join private.public_registration_records r on r.user_id=a.id
 where a.id=u and r.state='complete' and a.deleted_at is null and not a.is_anonymous and a.email_confirmed_at is not null and (a.banned_until is null or a.banned_until<=clock_timestamp()))
 and not exists(select 1 from private.account_deletions where user_id=u)
$$;
create function public.get_public_registration_policy() returns jsonb language sql volatile security definer set search_path='' as $$
 select jsonb_build_object('mode','public_open_beta','enabled',private.public_registration_open(false),'google_enabled',coalesce((select google_enabled from private.public_registration_policy where singleton),false))
$$;
create function public.get_public_registration_status() returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=private.public_registration_actor();r private.public_registration_records;begin
 select * into strict r from private.public_registration_records where user_id=u;
 return jsonb_build_object('state',case when r.state='complete' then 'complete' when r.state='pending' and r.pending_until>clock_timestamp() and private.public_registration_open(true) then 'pending' else 'closed' end,'provider',r.provider,'registration_open',private.public_registration_open(r.provider='google'));
end$$;
create function public.complete_public_registration(p_birth_date date,p_terms_version text,p_terms_sha256 text,p_privacy_version text,p_privacy_sha256 text,p_age_confirmed boolean,p_terms_accepted boolean,p_privacy_acknowledged boolean,p_request_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=private.public_registration_actor();r private.public_registration_records;pol private.public_registration_policy;h text;begin
 select * into strict r from private.public_registration_records where user_id=u for update;
 h:=private.worker_hash(jsonb_build_array(p_birth_date,p_terms_version,p_terms_sha256,p_privacy_version,p_privacy_sha256,p_age_confirmed,p_terms_accepted,p_privacy_acknowledged,p_request_id));
 if r.state='complete' then
 if r.provider<>'google' or r.request_id is distinct from p_request_id or r.request_hash is distinct from h then raise exception using errcode='22023',message='Registration request changed';end if;
 return jsonb_build_object('state','complete','recorded',true);end if;
 if r.state<>'pending' or r.provider<>'google' or r.pending_until<=clock_timestamp() or p_request_id is null or not private.public_registration_open(true)
 or not exists(select 1 from auth.identities i join auth.users a on a.id=i.user_id where i.user_id=u and i.provider='google' and i.identity_data->'email_verified'='true'::jsonb and lower(i.identity_data->>'email')=lower(a.email) and nullif(i.identity_data->>'sub','') is not null)
 then raise exception using errcode='42501',message='A verified Google registration is required';end if;
 perform private.public_registration_legal(p_birth_date,p_age_confirmed,p_terms_accepted,p_privacy_acknowledged,p_terms_version,p_terms_sha256,p_privacy_version,p_privacy_sha256);
 select * into strict pol from private.public_registration_policy where singleton;
 update private.public_registration_records set state='complete',completed_at=clock_timestamp(),request_id=p_request_id,request_hash=h,terms_document=pol.terms_document,privacy_document=pol.privacy_document,terms_sha256=pol.terms_sha256,privacy_sha256=pol.privacy_sha256 where user_id=u;
 insert into public.profiles(id,birth_date) values(u,p_birth_date);
 insert into public.legal_acceptances(user_id,document_id,document_type) values(u,pol.terms_document,'terms');
 perform private.beta_admit_new(u);perform private.beta_auto_participate(u);
 insert into private.public_registration_events(action,user_id) values('completed',u);
 return jsonb_build_object('state','complete','recorded',true);
end$$;
-- Explicit bounded operator cleanup: revoke expired pending identities and journal Auth removal.
-- Does not delete Auth/Storage, forge erasure evidence or activate a worker.
create function private.expire_pending_public_registrations(p_limit integer default 25) returns jsonb language plpgsql security definer set search_path='' as $$
declare r private.public_registration_records;n integer:=0;begin
 perform private.public_registration_owner();if p_limit is null or p_limit not between 1 and 25 then raise exception using errcode='22023';end if;
 for r in select * from private.public_registration_records where state='pending' and pending_until<=clock_timestamp() order by pending_until,user_id for update skip locked limit p_limit loop
 if exists(select 1 from public.profiles where id=r.user_id) or exists(select 1 from private.beta_admissions where user_id=r.user_id)
 or exists(select 1 from private.matching_shadow_scopes where r.user_id=any(fixture_users)) then raise exception using errcode='42501',message='Unexpected pending account resources';end if;
 update private.public_registration_records set state='expired' where user_id=r.user_id;
 delete from auth.sessions where user_id=r.user_id;
 insert into private.account_deletions(user_id,receipt_hash) values(r.user_id,encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex')) on conflict(user_id) do nothing;
 insert into private.public_registration_events(action,user_id) values('expired',r.user_id);n:=n+1;
 end loop;return jsonb_build_object('expired',n,'auth_erasure_complete',false,'operator_followup_required',n>0);
end$$;
-- New helper is deliberately inaccessible to browsers except through the unchanged deletion RPC.
create function private.public_registration_recent_google(u uuid) returns boolean language sql volatile security definer set search_path='' as $$
 select exists(select 1 from private.public_registration_records r join auth.identities i on i.user_id=r.user_id join auth.users a on a.id=r.user_id
 where r.user_id=u and r.state='complete' and i.provider='google' and i.identity_data->'email_verified'='true'::jsonb and lower(i.identity_data->>'email')=lower(a.email))
 and exists(select 1 from jsonb_array_elements(coalesce(auth.jwt()->'amr','[]'::jsonb)) x where x->>'method'='oauth' and (x->>'timestamp')::numeric between extract(epoch from clock_timestamp())-300 and extract(epoch from clock_timestamp())+30)
$$;
do $google_deletion$ declare s text;needle text:='if not recent then raise exception using errcode=''42501'',message=''Recent password authentication required.'';end if;';begin
 select prosrc into strict s from pg_proc where oid='public.request_my_account_deletion(text,text)'::regprocedure;
 if array_length(string_to_array(s,needle),1)<>2 then raise exception 'OPEN64_DELETION_CONTRACT_DRIFT';end if;
 s:=replace(s,needle,'if not recent and not private.public_registration_recent_google(u) then raise exception using errcode=''42501'',message=''Recent authentication required.'';end if;');
 execute 'create or replace function public.request_my_account_deletion(p_confirmation text,p_receipt text) returns jsonb language plpgsql security definer set search_path='''''||' as $definition$'||s||'$definition$';
end $google_deletion$;
revoke all on function private.public_registration_immutable(),private.public_registration_owner(),private.configure_public_registration(boolean,boolean,text,text,text,text,uuid,text),private.public_registration_open(boolean),private.public_registration_legal(date,boolean,boolean,boolean,text,text,text,text),private.public_registration_actor(),private.expire_pending_public_registrations(integer),private.public_registration_recent_google(uuid) from public,anon,authenticated,service_role;
revoke all on function public.get_public_registration_policy(),public.get_public_registration_status(),public.complete_public_registration(date,text,text,text,text,boolean,boolean,boolean,uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_public_registration_policy() to anon,authenticated;
grant execute on function public.get_public_registration_status(),public.complete_public_registration(date,text,text,text,text,boolean,boolean,boolean,uuid) to authenticated;
-- Existing Auth hook remains supabase_auth_admin-only; historical function ACLs preserved.
commit;
