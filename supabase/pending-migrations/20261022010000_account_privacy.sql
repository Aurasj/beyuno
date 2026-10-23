-- Phase 6 additive migration, NOT applied or included in the pinned 51-input startup.
-- Promote only after isolated migration/authorization review and explicit owner approval.
-- Deliberately no backfill, retention deadline, production enablement or evidence deletion.
-- Atomic DDL: default function privileges must never become visible before REVOKE.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local idle_in_transaction_session_timeout='30s';
select pg_advisory_xact_lock(2101,1);
create role account_privacy_backend nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
grant account_privacy_backend to postgres;
grant usage on schema private to account_privacy_backend;

create table private.account_deletions (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null unique references auth.users(id) on delete restrict,
 receipt_hash text not null unique check(receipt_hash ~ '^[a-f0-9]{64}$'),
 state text not null default 'queued' check(state in('queued','retention_review')),
 requested_at timestamptz not null default clock_timestamp(),
 access_closed_at timestamptz not null default clock_timestamp(),
 operational_erasure_at timestamptz,
 check((state='retention_review')=(operational_erasure_at is not null))
);
create table private.account_deletion_objects (
 request_id uuid not null references private.account_deletions on delete restrict,
 object_key text not null check(object_key ~ '^[a-f0-9-]{36}\.jpg$'),
 verified_at timestamptz, primary key(request_id,object_key)
);
alter table private.account_deletions enable row level security;
alter table private.account_deletion_objects enable row level security;
revoke all on private.account_deletions,private.account_deletion_objects from public,anon,authenticated,service_role,account_privacy_backend;

create function private.privacy_available(u uuid) returns boolean
language sql volatile security definer set search_path='' as $$
 select exists(select 1 from auth.users where id=u and deleted_at is null and not is_anonymous
 and email_confirmed_at is not null and (banned_until is null or banned_until<=clock_timestamp()))
 and not exists(select 1 from private.account_deletions where user_id=u)
$$;
-- Same confirmed-account predicates, strengthened to reject deletion tombstones.
create or replace function private.matching_verified_user() returns uuid
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();begin
 perform private.lifecycle_gate();
 if u is null or auth.role() is distinct from 'authenticated' or not private.privacy_available(u) then
 raise exception using errcode='42501',message='A confirmed, available account is required.';end if;return u;
end$$;
create policy privacy_profile_access on public.profiles as restrictive for all to authenticated
 using(private.privacy_available(id)) with check(private.privacy_available(id));
create policy privacy_preferences_access on public.dating_preferences as restrictive for all to authenticated
 using(private.privacy_available(user_id)) with check(private.privacy_available(user_id));
create policy privacy_legal_access on public.legal_acceptances as restrictive for all to authenticated
 using(private.privacy_available(user_id)) with check(private.privacy_available(user_id));

-- Security-definer onboarding/profile RPCs must not bypass pending-deletion RLS.
create function private.privacy_write_fence() returns trigger
language plpgsql security definer set search_path='' as $$
declare u uuid:=coalesce((to_jsonb(new)->>'user_id')::uuid,(to_jsonb(new)->>'id')::uuid,
 (to_jsonb(old)->>'user_id')::uuid,(to_jsonb(old)->>'id')::uuid);begin
 perform private.lifecycle_gate();
 if exists(select 1 from private.account_deletions where user_id=u)
 and (tg_op<>'DELETE' or auth.uid() is not null) then
 raise exception using errcode='42501',message='Account unavailable.';end if;
 if tg_op='DELETE' then return old;end if;return new;
end$$;
create trigger privacy_write_fence before insert or update or delete on public.profiles for each row execute function private.privacy_write_fence();
create trigger privacy_write_fence before insert or update or delete on public.dating_preferences for each row execute function private.privacy_write_fence();
create trigger privacy_write_fence before insert or update or delete on private.profile_interests for each row execute function private.privacy_write_fence();
create trigger privacy_write_fence before insert or update or delete on public.legal_acceptances for each row execute function private.privacy_write_fence();

-- Reject delayed photo writes, including access-metadata updates. DELETE remains
-- available to the existing exact-key Storage deletion API, never to browsers.
create function private.privacy_storage_fence() returns trigger
language plpgsql security definer set search_path='' as $$begin
 if new.bucket_id='private-profile-photos' then
 perform private.lifecycle_gate();
 if exists(select 1 from private.photo_assets a join private.account_deletions d on d.user_id=a.user_id where a.object_key=new.name)
 or exists(select 1 from private.account_deletion_objects where object_key=new.name) then
 raise exception using errcode='42501',message='Account unavailable.';end if;end if;return new;
end$$;
create trigger account_privacy_storage_fence before insert or update on storage.objects for each row execute function private.privacy_storage_fence();
-- A worker or future account-state reconciliation cannot reopen a deletion.
create function private.privacy_state_fence() returns trigger
language plpgsql security definer set search_path='' as $$begin
 if exists(select 1 from private.account_deletions where user_id=old.user_id) and
 (tg_op='DELETE' or new.deleting_at is null) then raise exception using errcode='42501',message='Account unavailable.';end if;
 if tg_op='DELETE' then return old;end if;return new;
end$$;
create trigger account_privacy_state_fence before update or delete on private.matching_account_state for each row execute function private.privacy_state_fence();

create function public.request_my_account_deletion(p_confirmation text,p_receipt text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();sid text:=auth.jwt()->>'session_id';r private.account_deletions;recent boolean;begin
 perform private.lifecycle_gate();
 if u is null or auth.role() is distinct from 'authenticated' or p_confirmation is distinct from 'DELETE'
 or p_receipt is null or p_receipt!~'^[a-f0-9]{64}$' then
 raise exception using errcode='42501',message='Deletion confirmation required.';end if;
 select * into r from private.account_deletions where user_id=u;
 if found then
 if r.receipt_hash<>encode(sha256(convert_to(p_receipt,'UTF8')),'hex') then raise exception using errcode='42501',message='Use the original receipt.';end if;
 return jsonb_build_object('state',r.state);end if;
 if not private.privacy_available(u) then raise exception using errcode='42501',message='Account unavailable.';end if;
 -- A signed, recently issued token can outlive logout. New requests also need
 -- the exact still-present, unexpired Auth session belonging to this actor.
 if sid is null or sid!~'^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then
 raise exception using errcode='42501',message='Active password session required.';end if;
 perform 1 from auth.sessions where id=sid::uuid and user_id=u
 and (not_after is null or not_after>clock_timestamp()) for share;
 if not found then raise exception using errcode='42501',message='Active password session required.';end if;
 -- Password reauthentication must be proven by signed Auth AMR, not a UI flag.
 select exists(select 1 from jsonb_array_elements(coalesce(auth.jwt()->'amr','[]'::jsonb)) a
 where a->>'method'='password' and (a->>'timestamp')::numeric between extract(epoch from clock_timestamp())-300 and extract(epoch from clock_timestamp())+30) into recent;
 if not recent then raise exception using errcode='42501',message='Recent password authentication required.';end if;
 -- Registered synthetic cohorts have immutable teardown contracts. Never erase
 -- those through an ordinary privacy request. Windows isolation is enforced by
 -- the Linux runtime/installation boundary, not by guessing account identities.
 if exists(select 1 from private.matching_shadow_scopes where u=any(fixture_users))
 or exists(select 1 from private.operational_baselines where user_id=u) then
 raise exception using errcode='42501',message='Registered fixture requires its existing owner workflow.';end if;
 if exists(select 1 from private.photo_operations where user_id=u and state in('pending','cleanup','aborting')) then
 raise exception using errcode='PT409',message='Photo operation unresolved. Retry after verification.';end if;
 insert into private.account_deletions(user_id,receipt_hash) values(u,encode(sha256(convert_to(p_receipt,'UTF8')),'hex')) returning * into r;
 insert into private.account_deletion_objects(request_id,object_key) select r.id,object_key from private.photo_assets where user_id=u;
 -- Existing safety lifecycle closes matches/connections and revokes all peer access.
 insert into private.matching_account_state(user_id,deleting_at,safety_excluded) values(u,clock_timestamp(),true)
 on conflict(user_id) do update set deleting_at=excluded.deleting_at,safety_excluded=true;
 update private.matching_participation set enabled=false where user_id=u;
 update private.profile_disclosure_enrollments set revoked_at=clock_timestamp() where user_id=u and revoked_at is null;
 update private.conversation_photo_approvals set approved=false,revision=revision+1 where user_id=u and approved;
 return jsonb_build_object('state',r.state);
end$$;

-- Opaque receipt survives Auth revocation; no UUID, email, keys or evidence returned.
create function public.get_account_deletion_status(p_receipt text) returns jsonb
language plpgsql security definer set search_path='' as $$declare r private.account_deletions;begin
 if p_receipt is null or p_receipt!~'^[a-f0-9]{64}$' then return jsonb_build_object('state','unknown');end if;
 select * into r from private.account_deletions where receipt_hash=encode(sha256(convert_to(p_receipt,'UTF8')),'hex');
 return jsonb_build_object('state',coalesce(r.state,'unknown'),'access_closed',r.id is not null,
 'operational_erasure_verified',r.operational_erasure_at is not null,'erasure_complete',false);
end$$;

create function public.export_my_personal_data() returns jsonb
language plpgsql security definer set search_path='' as $$declare u uuid:=private.matching_verified_user();begin
 perform private.lifecycle_gate();
 if (select count(*)>10000 or coalesce(sum(octet_length(body)),0)>5000000 from private.messages where sender_id=u) then
 raise exception using errcode='54000',message='Assisted access request required for this export size.';end if;
 return jsonb_build_object('format','beyuno-personal-data-v1','generated_at',clock_timestamp(),
 'account',(select jsonb_build_object('id',id,'email',email,'created_at',created_at,'email_confirmed_at',email_confirmed_at) from auth.users where id=u),
 'profile',(select jsonb_build_object('first_name',first_name,'birth_date',birth_date,'gender',gender,'gender_custom',gender_custom,'city',city,'bio',bio,'onboarding_completed_at',onboarding_completed_at,'created_at',created_at,'updated_at',updated_at) from public.profiles where id=u),
 'preferences',(select jsonb_build_object('preferred_genders',preferred_genders,'min_age',min_age,'max_age',max_age,'relationship_intention',relationship_intention,'updated_at',updated_at) from public.dating_preferences where user_id=u),
 'interests',(select jsonb_build_object('selected_ids',selected_ids,'catalog_version',catalog_version,'updated_at',updated_at) from private.profile_interests where user_id=u),
 'participation',(select jsonb_build_object('enabled',enabled,'eligible_from_round_date',eligible_from_round_date,'allow_second_chances',allow_second_chances,'second_chances_disclosure_version',second_chances_disclosure_version,'updated_at',updated_at) from private.matching_participation where user_id=u),
 'legal_acceptances',coalesce((select jsonb_agg(jsonb_build_object('document_id',document_id,'document_type',document_type,'accepted_at',accepted_at)) from public.legal_acceptances where user_id=u),'[]'::jsonb),
 'disclosure',(select jsonb_build_object('accepted_at',accepted_at,'revoked_at',revoked_at,'notice_version',notice_version) from private.profile_disclosure_enrollments where user_id=u),
 'photos',coalesce((select jsonb_agg(jsonb_build_object('slot',g.slot,'position',g.position,'created_at',a.created_at)) from private.photo_gallery_rows(u) g join private.photo_assets a on a.id=g.asset_id),'[]'::jsonb),
 'sent_messages',coalesce((select jsonb_agg(jsonb_build_object('conversation_reference',conversation_id,'body',body,'created_at',created_at) order by created_at,id) from private.messages where sender_id=u),'[]'::jsonb),
 'access_request_required_for',jsonb_build_array('Photo files (available separately through your private gallery)','Received messages and third-party information','Reports, moderation material and security logs require individual rights review','Historical matching snapshots, inferences, recipients and retention information require assisted access'),
 'contact_status','Controller identity and request contact await owner approval; public launch blocked');
end$$;

-- Only the backend can read the durable work ledger; no arbitrary account parameter.
create function private.privacy_job(p_request uuid) returns jsonb
language plpgsql security definer set search_path='' as $$declare r private.account_deletions;begin
 perform private.lifecycle_gate();select * into strict r from private.account_deletions where id=p_request;
 if not exists(select 1 from private.matching_account_state where user_id=r.user_id and deleting_at is not null) then
 raise exception using errcode='42501',message='Deletion boundary missing.';end if;
 return jsonb_build_object('request',r.id,'user',r.user_id,'state',r.state,'objects',coalesce((select jsonb_agg(jsonb_build_object('key',object_key,'verified',verified_at is not null) order by object_key) from private.account_deletion_objects where request_id=r.id),'[]'::jsonb));
end$$;
create function private.privacy_object_verified(p_request uuid,p_key text) returns jsonb
language plpgsql security definer set search_path='' as $$begin
 perform private.privacy_job(p_request);
 update private.account_deletion_objects set verified_at=clock_timestamp() where request_id=p_request and object_key=p_key;
 if not found then raise exception using errcode='42501',message='Unknown deletion object.';end if;
 return jsonb_build_object('verified',true);
end$$;
create function private.privacy_finish_operational(p_request uuid) returns jsonb
language plpgsql security definer set search_path='' as $$declare u uuid;begin
 perform private.privacy_job(p_request);select user_id into strict u from private.account_deletions where id=p_request;
 -- GoTrue v2.197.0 soft deletion clears ordinary tokens but leaves the legacy
 -- reauthentication field. Clear only that residual credential on this already
 -- soft-deleted, durably requested identity; never alter a live Auth account.
 update auth.users set reauthentication_token='',reauthentication_sent_at=null
 where id=u and deleted_at is not null and
 (coalesce(reauthentication_token,'')<>'' or reauthentication_sent_at is not null);
 if exists(select 1 from private.account_deletion_objects where request_id=p_request and verified_at is null)
 or exists(select 1 from private.photo_assets a where a.user_id=u and not exists
 (select 1 from private.account_deletion_objects k where k.request_id=p_request and k.object_key=a.object_key))
 or exists(select 1 from private.photo_operations where user_id=u and state in('pending','cleanup','aborting'))
 or exists(select 1 from storage.objects o join private.account_deletion_objects k on k.object_key=o.name where k.request_id=p_request and o.bucket_id='private-profile-photos')
 or not exists(select 1 from auth.users where id=u and deleted_at is not null and coalesce(encrypted_password,'')=''
 and coalesce(raw_user_meta_data,'{}'::jsonb)='{}'::jsonb and coalesce(raw_app_meta_data,'{}'::jsonb)='{}'::jsonb
 and coalesce(confirmation_token,'')='' and coalesce(recovery_token,'')='' and coalesce(email_change_token_current,'')=''
 and coalesce(email_change_token_new,'')='' and coalesce(phone_change_token,'')='' and coalesce(reauthentication_token,'')='')
 or exists(select 1 from auth.identities where user_id=u and identity_data<>'{}'::jsonb)
 or exists(select 1 from auth.one_time_tokens where user_id=u)
 or exists(select 1 from auth.mfa_factors where user_id=u)
 or exists(select 1 from auth.sessions where user_id=u) or exists(select 1 from auth.refresh_tokens where user_id=u::text) then
 raise exception using errcode='PT409',message='Erasure verification incomplete.';end if;
 delete from private.photo_gallery_items where user_id=u;
 update private.photo_accounts set active_asset=null where user_id=u;
 delete from private.photo_gallery_changes where user_id=u;
 delete from private.photo_assets where user_id=u;
 delete from private.photo_operations where user_id=u;
 delete from private.photo_accounts where user_id=u;
 delete from private.profile_interests where user_id=u;
 delete from public.dating_preferences where user_id=u;
 delete from public.profiles where id=u;
 -- Immutable messages, matching snapshots, consent/audit/moderation evidence are
 -- NOT erased under an invented legal basis. Never report full erasure complete.
 update private.account_deletions set state='retention_review',operational_erasure_at=coalesce(operational_erasure_at,clock_timestamp()) where id=p_request;
 return jsonb_build_object('state','retention_review','erasure_complete',false);
end$$;

revoke all on function private.privacy_available(uuid),private.privacy_write_fence(),private.privacy_storage_fence(),private.privacy_state_fence(),
 private.privacy_job(uuid),private.privacy_object_verified(uuid,text),private.privacy_finish_operational(uuid),
 public.request_my_account_deletion(text,text),public.get_account_deletion_status(text),public.export_my_personal_data()
 from public,anon,authenticated,service_role;
grant execute on function private.privacy_available(uuid) to authenticated;
grant execute on function public.request_my_account_deletion(text,text),public.export_my_personal_data() to authenticated;
grant execute on function public.get_account_deletion_status(text) to anon,authenticated;
grant execute on function private.privacy_job(uuid),private.privacy_object_verified(uuid,text),private.privacy_finish_operational(uuid) to account_privacy_backend;
comment on table private.account_deletions is 'Durable access-closure and erasure ledger. retention_review is NOT completed deletion. Retention policy, redaction, backups and owner-reviewed legal basis remain release blockers.';
-- Expose the new RPC signatures only after this transaction commits. No restart.
notify pgrst,'reload schema';
commit;
