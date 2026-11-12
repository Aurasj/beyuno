-- Candidate migration 56. Preparation only; no activation or installation authorization.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
select pg_advisory_xact_lock(2101,1);
do $$begin
 if current_user<>'postgres' or session_user<>'postgres' or current_setting('role')<>'none'
 or (select coalesce(jsonb_agg(jsonb_build_array(version,name,
 case when version in ('20261022010000','20261022020000','20261022030000','20261022040000') and array_ndims(statements)=1
 and array_lower(statements,1)=1 and cardinality(statements)=1
 then encode(sha256(convert_to(statements[1],'UTF8')),'hex') else null end)
 order by version),'[]'::jsonb) from supabase_migrations.schema_migrations) is distinct from '[
  [
    "20261008182248",
    "create_profiles",
    null
  ],
  [
    "20261008202715",
    "secure_signup",
    null
  ],
  [
    "20261011160000",
    "create_dating_preferences",
    null
  ],
  [
    "20261012180000",
    "matching_foundations",
    null
  ],
  [
    "20261012200000",
    "matching_safety_provisioning",
    null
  ],
  [
    "20261012210000",
    "matching_eligibility_snapshots",
    null
  ],
  [
    "20261012220000",
    "matching_lifecycle",
    null
  ],
  [
    "20261012230000",
    "matching_shadow_worker",
    null
  ],
  [
    "20261012231000",
    "matching_worker_local_role",
    null
  ],
  [
    "20261012232000",
    "matching_worker_diagnostics",
    null
  ],
  [
    "20261012233000",
    "matching_worker_canonical_pairs",
    null
  ],
  [
    "20261012234000",
    "matching_worker_interval_validation",
    null
  ],
  [
    "20261013100000",
    "matching_shadow_precomputation",
    null
  ],
  [
    "20261013101000",
    "matching_precomputation_dirty_fix",
    null
  ],
  [
    "20261013102000",
    "matching_precomputation_integrity",
    null
  ],
  [
    "20261013103000",
    "matching_precomputation_diagnostics",
    null
  ],
  [
    "20261013210000",
    "matching_synthetic_publication",
    null
  ],
  [
    "20261013211000",
    "matching_synthetic_publication_signal_fix",
    null
  ],
  [
    "20261013212000",
    "matching_synthetic_publication_generated_fix",
    null
  ],
  [
    "20261013213000",
    "matching_synthetic_publication_replay",
    null
  ],
  [
    "20261014001000",
    "matching_synthetic_publication_provenance_hardening",
    null
  ],
  [
    "20261014002000",
    "matching_synthetic_publication_source_admission",
    null
  ],
  [
    "20261014010000",
    "matching_daily_fixed_expiration",
    null
  ],
  [
    "20261014020000",
    "messaging_foundations",
    null
  ],
  [
    "20261014030000",
    "messaging_reverse_pagination",
    null
  ],
  [
    "20261015010000",
    "conversation_reveal_progress",
    null
  ],
  [
    "20261015020000",
    "conversation_profile_disclosure",
    null
  ],
  [
    "20261015030000",
    "profile_interests",
    null
  ],
  [
    "20261015040000",
    "informed_disclosure_enrollment",
    null
  ],
  [
    "20261015041000",
    "profile_discovery_conflicts",
    null
  ],
  [
    "20261015050000",
    "private_profile_photos",
    null
  ],
  [
    "20261015051000",
    "private_photo_storage_fencing",
    null
  ],
  [
    "20261015060000",
    "private_photo_gallery",
    null
  ],
  [
    "20261015070000",
    "bilateral_photo_reveal",
    null
  ],
  [
    "20261015080000",
    "connection_ui_contract",
    null
  ],
  [
    "20261015090000",
    "photo_approval_observation_fence",
    null
  ],
  [
    "20261016010000",
    "operational_release_authority",
    null
  ],
  [
    "20261016011000",
    "operational_fairness_publication",
    null
  ],
  [
    "20261019010000",
    "matching_beta_eligibility",
    null
  ],
  [
    "20261019020000",
    "matching_automation_preparation",
    null
  ],
  [
    "20261019030000",
    "matching_automation_recovery_hardening",
    null
  ],
  [
    "20261019040000",
    "matching_readiness_status",
    null
  ],
  [
    "20261019050000",
    "matching_canonical_round_admission",
    null
  ],
  [
    "20261019060000",
    "matching_release_replay_gate",
    null
  ],
  [
    "20261019070000",
    "matching_beta_baseline_activation",
    null
  ],
  [
    "20261019080000",
    "matching_control_fail_closed",
    null
  ],
  [
    "20261019090000",
    "matching_registered_shadow_scope",
    null
  ],
  [
    "20261020010000",
    "safety_reporting_moderation",
    null
  ],
  [
    "20261020011000",
    "safety_appeal_alias",
    null
  ],
  [
    "20261020012000",
    "safety_controls_and_history",
    null
  ],
  [
    "20261020013000",
    "safety_staff_operations",
    null
  ],
  [
    "20261022010000",
    "account_privacy",
    "0f649c0411dbffe457b973e7c3dfa2d1172e8588fe924b3402b89eae4bb81c56"
  ],
  [
    "20261022020000",
    "disclosure_photo_notice",
    "3b1c79d2d780affe911e3d901b56ee282323e4508c264bd30a520e58cc13c31c"
  ],
  [
    "20261022030000",
    "chat_realtime_notifications",
    "4a3de5c08dfe0ddcb5ff7130d7f7ba0b0609965518a24d1ab2b9f80063eaa3ce"
  ],
  [
    "20261022040000",
    "web_push_notifications",
    "1e26fe74e6cfb0ad9e05beeb35a03b41ac60100165abfd4fa9749536c177624a"
  ]
]'::jsonb
 or not exists(select 1 from supabase_migrations.schema_migrations where version='20261022040000' and name='web_push_notifications')
 or to_regprocedure('private.privacy_job(uuid)') is null
 or to_regprocedure('private.photo_gallery_prepare(uuid,uuid,text,text,bigint,text,integer,jsonb)') is null
 or not exists(select 1 from private.operational_boundary where singleton and not production_enabled)
 then raise exception using errcode='42501',message='Ingress prerequisites unavailable.';end if;
end$$;

create role photo_ingress_cleanup nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
grant usage on schema private to photo_ingress_cleanup;
create role photo_ingress_backend nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
grant usage on schema private to photo_ingress_backend,photo_ingress_cleanup;
grant photo_ingress_backend,photo_ingress_cleanup to postgres;
-- No table grants, LOGIN membership or executable public/backend RPC is added.

create table private.photo_ingress_uploads (
 id uuid primary key,user_id uuid not null references auth.users(id) on delete restrict,
 session_id uuid not null, -- retained provenance, not cascading credential data
 total_bytes integer not null check(total_bytes between 1 and 5000000),
 original_hash text not null check(original_hash~'^[a-f0-9]{64}$'),
 chunk_hashes text[] not null check(array_position(chunk_hashes,null) is null
   and cardinality(chunk_hashes) between 1 and 2 and array_to_string(chunk_hashes,',')~'^[a-f0-9]{64}(,[a-f0-9]{64})?$'),
 expected_revision bigint not null check(expected_revision>=0),
 action text not null check(action in('add','replace')),slot integer not null check(slot between 1 and 3),
 created_at timestamptz not null default clock_timestamp(),expires_at timestamptz not null,
 state text not null check(state in('uploading','processing','committed','cancelled','failed','uncertain','expired')),
 fence bigint not null default 0 check(fence>=0),processing_until timestamptz,
 cleanup_until timestamptz,cleanup_token uuid,next_cleanup_at timestamptz not null default clock_timestamp(),
 cleanup_attempts integer not null default 0 check(cleanup_attempts between 0 and 20),
 request_count integer not null default 0 check(request_count between 0 and 30),
 wrapped_key text,photo_request_hash text check(photo_request_hash~'^[a-f0-9]{64}$'),result jsonb,
 cleanup text not null default 'not_required' check(cleanup in('not_required','pending','acknowledged_absent','uncertain')),
 physical_erasure_verified boolean not null default false check(not physical_erasure_verified),
 check(expires_at=created_at+interval '10 minutes'),
 check(cardinality(chunk_hashes)=case when total_bytes<=2500000 then 1 else 2 end),
 check(state not in('uploading','processing') or wrapped_key is not null),
 check((state='committed')=(result is not null))
);
create unique index photo_ingress_one_live_owner on private.photo_ingress_uploads(user_id)
 where state in('uploading','processing','uncertain') or cleanup='uncertain';
create index photo_ingress_expiry on private.photo_ingress_uploads(expires_at,id);
create index photo_ingress_owner_history on private.photo_ingress_uploads(user_id,created_at);
create table private.photo_ingress_chunks (
 upload_id uuid not null references private.photo_ingress_uploads(id) on delete restrict,
 chunk_index integer not null check(chunk_index in(0,1)),
 object_key text not null unique check(object_key~'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}\.bin$'),
 original_bytes integer not null check(original_bytes between 1 and 2500000),
 ciphertext_bytes integer check(ciphertext_bytes=original_bytes+28),
 ciphertext_hash text check(ciphertext_hash~'^[a-f0-9]{64}$'),
 state text not null check(state in('empty','writing','received','uncertain')),
 primary key(upload_id,chunk_index),
 check(state='empty' or (ciphertext_bytes is not null and ciphertext_hash is not null))
);
create table private.photo_ingress_erasure_debt (
 request_id uuid not null references private.account_deletions(id) on delete restrict,
 upload_id uuid not null references private.photo_ingress_uploads(id) on delete restrict,
 object_key text not null references private.photo_ingress_chunks(object_key) on delete restrict,
 created_at timestamptz not null default clock_timestamp(),
 primary key(request_id,object_key)
);
alter table private.photo_ingress_uploads enable row level security;
alter table private.photo_ingress_chunks enable row level security;
alter table private.photo_ingress_erasure_debt enable row level security;
revoke all on private.photo_ingress_uploads,private.photo_ingress_chunks,private.photo_ingress_erasure_debt
 from public,anon,authenticated,service_role,photo_storage_backend,account_privacy_backend,photo_ingress_backend,photo_ingress_cleanup;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('private-photo-quarantine','private-photo-quarantine',false,2500028,array['application/octet-stream']);
create policy quarantine_no_browser_objects on storage.objects as restrictive for all to anon,authenticated
 using(bucket_id<>'private-photo-quarantine') with check(bucket_id<>'private-photo-quarantine');
create policy quarantine_no_browser_bucket on storage.buckets as restrictive for all to anon,authenticated
 using(id<>'private-photo-quarantine') with check(id<>'private-photo-quarantine');

create function private.photo_ingress_storage_fence() returns trigger
language plpgsql security definer set search_path='' as $$
declare j private.photo_ingress_uploads;c private.photo_ingress_chunks;begin
 if tg_op='UPDATE' and old.bucket_id='private-photo-quarantine'
 and (new.bucket_id<>old.bucket_id or new.name<>old.name) then raise exception using errcode='42501',message='Quarantine move rejected.';end if;
 if new.bucket_id<>'private-photo-quarantine' then return new;end if;
 if tg_op='UPDATE' and (to_jsonb(new)-array['last_accessed_at','updated_at'])=(to_jsonb(old)-array['last_accessed_at','updated_at']) then return new;end if;
 perform private.lifecycle_gate();
 select u.* into j from private.photo_ingress_uploads u join private.photo_ingress_chunks k on k.upload_id=u.id
 where k.object_key=new.name for update of u;
 select * into c from private.photo_ingress_chunks where object_key=new.name for update;
 if j.id is null or c.upload_id is null or j.state<>'uploading' or c.state<>'writing'
 or j.expires_at<=clock_timestamp() or not private.privacy_available(j.user_id)
 or not exists(select 1 from auth.sessions where id=j.session_id and user_id=j.user_id
   and (not_after is null or not_after>clock_timestamp()))
 or new.metadata->>'mimetype' is distinct from 'application/octet-stream'
 or (new.metadata->>'size')::bigint is distinct from c.ciphertext_bytes then
 raise exception using errcode='42501',message='Quarantine write unavailable.';end if;
 perform private.photo_authorize(j.user_id);
 return new;
end$$;
create trigger photo_ingress_storage_fence before insert or update on storage.objects
 for each row execute function private.photo_ingress_storage_fence();

create function private.photo_ingress_account_delete() returns trigger
language plpgsql security definer set search_path='' as $$begin
 perform private.lifecycle_gate();
 -- Durable intent exists before every provider PUT, including lost acknowledgments.
 insert into private.photo_ingress_erasure_debt(request_id,upload_id,object_key)
 select new.id,u.id,c.object_key from private.photo_ingress_uploads u
 join private.photo_ingress_chunks c on c.upload_id=u.id where u.user_id=new.user_id and c.state<>'empty'
 on conflict do nothing;
 update private.photo_ingress_uploads set state=case when state='committed' then state else 'cancelled' end,
   fence=fence+1,wrapped_key=null,cleanup=case when cleanup='acknowledged_absent' then cleanup else 'pending' end
 where user_id=new.user_id;
 return new;
end$$;
create trigger photo_ingress_account_delete after insert on private.account_deletions
 for each row execute function private.photo_ingress_account_delete();

create function private.photo_ingress_retention_fence() returns trigger
language plpgsql security definer set search_path='' as $$begin
 if new.state='retention_review' and exists(select 1 from private.photo_ingress_erasure_debt where request_id=new.id) then
 raise exception using errcode='PT409',message='Quarantine erasure evidence pending.';end if;
 return new;
end$$;
create trigger photo_ingress_retention_fence before update on private.account_deletions
 for each row execute function private.photo_ingress_retention_fence();

-- Preserve existing request ownership and source ACL; expose only one additional
-- boolean so every worker can refuse quarantine-bearing requests before Auth writes.
create or replace function private.privacy_job(p_request uuid) returns jsonb
language plpgsql security definer set search_path='' as $$declare r private.account_deletions;begin
 perform private.lifecycle_gate();select * into strict r from private.account_deletions where id=p_request;
 if not exists(select 1 from private.matching_account_state where user_id=r.user_id and deleting_at is not null) then
 raise exception using errcode='42501',message='Deletion boundary missing.';end if;
 return jsonb_build_object('request',r.id,'user',r.user_id,'state',r.state,
 'quarantine_debt',exists(select 1 from private.photo_ingress_erasure_debt where request_id=r.id),
 'objects',coalesce((select jsonb_agg(jsonb_build_object('key',object_key,'verified',verified_at is not null) order by object_key)
 from private.account_deletion_objects where request_id=r.id),'[]'::jsonb));
end$$;
revoke all on function private.photo_ingress_storage_fence(),private.photo_ingress_account_delete(),private.photo_ingress_retention_fence()
 from public,anon,authenticated,service_role,photo_storage_backend,account_privacy_backend,photo_ingress_backend,photo_ingress_cleanup;

create function private.photo_ingress_eligible(u uuid,s uuid) returns boolean
language sql volatile security definer set search_path='' as $$
 select u is not null and s is not null and private.privacy_available(u) and private.disclosure_profile_eligible(u)
 and exists(select 1 from auth.sessions where id=s and user_id=u and (not_after is null or not_after>clock_timestamp()))
$$;
create function private.photo_ingress_json(k uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',u.id,'user',u.user_id,'session',u.session_id,'total',u.total_bytes,
 'hash',u.original_hash,'hashes',u.chunk_hashes,'revision',u.expected_revision,'action',u.action,'slot',u.slot,
 'created',floor(extract(epoch from u.created_at)*1000),'expires',floor(extract(epoch from u.expires_at)*1000),
 'state',u.state,'fence',u.fence,'cleanup',u.cleanup,'wrapped',u.wrapped_key,'photoHash',u.photo_request_hash,
 'result',u.result,'chunks',(select jsonb_agg(jsonb_build_object('key',c.object_key,'state',c.state,
 'cipherHash',c.ciphertext_hash,'bytes',c.ciphertext_bytes) order by c.chunk_index)
 from private.photo_ingress_chunks c where c.upload_id=u.id)) from private.photo_ingress_uploads u where u.id=k
$$;
-- All HTTP actor operations enter here through a dedicated server role. No JWT
-- claims, browser-selected user ids, arbitrary SQL or direct table grants.
create function private.photo_ingress_command(op text,u uuid,s uuid,k uuid,p jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare j private.photo_ingress_uploads;c private.photo_ingress_chunks;t timestamptz:=clock_timestamp();
 n integer;v bigint;h text;name text;a jsonb;r jsonb;prior private.photo_operations;
begin
 perform private.lifecycle_gate();
 if not private.photo_ingress_eligible(u,s) then raise exception using errcode='42501',message='INGRESS_SESSION_REJECTED';end if;
 if op='time' then return to_jsonb(floor(extract(epoch from clock_timestamp())*1000));end if;
 select * into j from private.photo_ingress_uploads where id=k for update;
 if op='reserve' then
  if j.id is not null then
   if j.user_id<>u or j.session_id<>s or j.total_bytes<>(p->>'total')::integer or j.original_hash<>p->>'hash'
    or to_jsonb(j.chunk_hashes) is distinct from p->'hashes' or j.expected_revision<>(p->>'revision')::bigint
    or j.action<>p->>'action' or j.slot<>(p->>'slot')::integer then
    raise exception using errcode='PT409',message='INGRESS_CONFLICT';end if;
   return private.photo_ingress_json(k);
  end if;
  if p->>'user' is distinct from u::text or p->>'session' is distinct from s::text or p->>'id' is distinct from k::text
   or jsonb_typeof(p->'hashes') is distinct from 'array' or jsonb_typeof(p->'chunks') is distinct from 'array'
   or jsonb_array_length(p->'hashes') not between 1 and 2 or jsonb_array_length(p->'chunks')<>jsonb_array_length(p->'hashes')
   or length(p->>'wrapped')<>80 or p->>'wrapped'!~'^[A-Za-z0-9+/]{80}$'
   or (p->>'created')::numeric<>trunc((p->>'created')::numeric)
   or (p->>'created')::bigint>floor(extract(epoch from t)*1000)
   or (p->>'created')::bigint<floor(extract(epoch from t)*1000)-5000
   or (p->>'expires')::bigint<>(p->>'created')::bigint+600000 then
    raise exception using errcode='22023',message='INGRESS_INPUT_REJECTED';end if;
  if coalesce((select revision from private.photo_accounts where user_id=u),0)<>(p->>'revision')::bigint
   or exists(select 1 from private.photo_operations where user_id=u and state in('pending','cleanup','aborting')) then
   raise exception using errcode='PT409',message='INGRESS_CONFLICT';end if;
  if exists(select 1 from private.photo_ingress_uploads where user_id=u and (state in('uploading','processing','uncertain') or cleanup='uncertain')) then
   raise exception using errcode='PT409',message='INGRESS_BUSY';end if;
  if (select count(*) from private.photo_ingress_uploads where user_id=u and created_at>t-interval '1 hour')>=10 then
   raise exception using errcode='PT429',message='INGRESS_RATE_LIMIT';end if;
  insert into private.photo_ingress_uploads(id,user_id,session_id,total_bytes,original_hash,chunk_hashes,expected_revision,action,slot,
   created_at,expires_at,state,wrapped_key)
   values(k,u,s,(p->>'total')::integer,p->>'hash',array(select jsonb_array_elements_text(p->'hashes')),
   (p->>'revision')::bigint,p->>'action',(p->>'slot')::integer,
   to_timestamp((p->>'created')::numeric/1000),to_timestamp((p->>'expires')::numeric/1000),'uploading',p->>'wrapped');
  for n in 0..jsonb_array_length(p->'hashes')-1 loop
   insert into private.photo_ingress_chunks(upload_id,chunk_index,object_key,original_bytes,state)
    values(k,n,p->'chunks'->n->>'key',least(2500000,(p->>'total')::integer-n*2500000),'empty');
  end loop;
  return private.photo_ingress_json(k);
 end if;
 if j.id is null or j.user_id<>u or j.session_id<>s then raise exception using errcode='42501',message='INGRESS_SCOPE_REJECTED';end if;
 if op='read' then return private.photo_ingress_json(k);end if;
 if j.expires_at<=t then raise exception using errcode='PT409',message='INGRESS_EXPIRED';end if;
 select * into prior from private.photo_operations where user_id=u and request_id=k;
 v:=coalesce((select revision from private.photo_accounts where user_id=u),0);
 if v<>j.expected_revision and not coalesce(prior.state in('cleanup','committed') and prior.request_hash=j.photo_request_hash
  and (prior.result->>'revision')::bigint=v,false) then raise exception using errcode='PT409',message='INGRESS_CONFLICT';end if;
 if op in('consume','begin','received','claim') then
  if j.state<>'uploading' then raise exception using errcode='PT409',message='INGRESS_CONFLICT';end if;
  if op='consume' then
   if j.request_count>=30 then raise exception using errcode='PT429',message='INGRESS_RATE_LIMIT';end if;
   update private.photo_ingress_uploads set request_count=request_count+1 where id=k;
  elsif op in('begin','received') then
   select * into c from private.photo_ingress_chunks where upload_id=k and chunk_index=(p->>'index')::integer for update;
   if c.upload_id is null or p->>'hash' is null or p->>'hash'!~'^[a-f0-9]{64}$' then raise exception using errcode='22023',message='INGRESS_INPUT_REJECTED';end if;
   if op='begin' then
    if c.state<>'empty' or (p->>'bytes')::integer is distinct from c.original_bytes+28 then raise exception using errcode='PT409',message='INGRESS_CONFLICT';end if;
    update private.photo_ingress_chunks set state='writing',ciphertext_hash=p->>'hash',ciphertext_bytes=(p->>'bytes')::integer where upload_id=k and chunk_index=c.chunk_index;
    update private.photo_ingress_uploads set cleanup='pending' where id=k;
   else
    if c.state not in('writing','received','uncertain') or c.ciphertext_hash is distinct from p->>'hash' then raise exception using errcode='PT409',message='INGRESS_CONFLICT';end if;
    update private.photo_ingress_chunks set state='received' where upload_id=k and chunk_index=c.chunk_index;
   end if;
  else
   if exists(select 1 from private.photo_ingress_chunks where upload_id=k and state<>'received') then raise exception using errcode='PT409',message='INGRESS_CONFLICT';end if;
   update private.photo_ingress_uploads set state='processing',fence=fence+1,processing_until=least(expires_at,t+interval '30 seconds') where id=k;
  end if;
  return private.photo_ingress_json(k);
 end if;
 if j.state<>'processing' or j.fence is distinct from (p->>'fence')::bigint or j.processing_until<=t then
  raise exception using errcode='PT409',message='INGRESS_CONFLICT';end if;
 if op='assert' then return 'true'::jsonb;
 elsif op='intent' then
  h:=p->>'hash';if h is null or h!~'^[a-f0-9]{64}$' or (j.photo_request_hash is not null and j.photo_request_hash<>h) then raise exception using errcode='PT409',message='INGRESS_CONFLICT';end if;
  update private.photo_ingress_uploads set photo_request_hash=h where id=k;return 'true'::jsonb;
 elsif op='photo' then
  name:=p->>'name';a:=p->'args';
  if j.photo_request_hash is null or jsonb_typeof(a) is distinct from 'array' or a->>0 is distinct from u::text or a->>1 is distinct from k::text then
   raise exception using errcode='42501',message='INGRESS_SCOPE_REJECTED';end if;
  if name='photo_gallery_prepare' and jsonb_array_length(a)=8 then
   if a->>2 is distinct from j.photo_request_hash or a->>3 is distinct from j.action or (a->>4)::bigint is distinct from j.expected_revision
    or (a->>7)::jsonb is distinct from jsonb_build_object('slot',j.slot) then raise exception using errcode='42501',message='INGRESS_SCOPE_REJECTED';end if;
   r:=private.photo_gallery_prepare(u,k,a->>2,a->>3,(a->>4)::bigint,a->>5,(a->>6)::integer,(a->>7)::jsonb);
  elsif name='photo_apply' and jsonb_array_length(a)=2 then r:=private.photo_apply(u,k);
  elsif name='photo_debt' and jsonb_array_length(a)=2 then r:=private.photo_debt(u,k);
  elsif name='photo_finish' and jsonb_array_length(a)=2 then r:=private.photo_finish(u,k);
  elsif name='photo_abort' and jsonb_array_length(a)=2 then r:=private.photo_abort(u,k);
  elsif name='photo_deleted' and jsonb_array_length(a)=3 then perform private.photo_deleted(u,k,(a->>2)::uuid);r:='null'::jsonb;
  else raise exception using errcode='42501',message='INGRESS_SCOPE_REJECTED';end if;
  return r;
 elsif op='storage' then
  -- Scope every processed-image provider dispatch to the exact journal-owned asset.
  if not exists(select 1 from private.photo_assets x where x.user_id=u and x.object_key=p->>'key'
   and ((p->>'action' in('put','get') and x.request_id=k and x.state in('staged','active'))
    or (p->>'action'='remove' and x.cleanup_request=k and x.state='retired'))) then
    raise exception using errcode='42501',message='INGRESS_SCOPE_REJECTED';end if;
  return 'true'::jsonb;
 elsif op='committed' then
  if prior.state is distinct from 'committed' or prior.request_hash is distinct from j.photo_request_hash or prior.result is distinct from p->'result' then
   raise exception using errcode='PT409',message='INGRESS_CONFLICT';end if;
  update private.photo_ingress_uploads set state='committed',result=prior.result,wrapped_key=null where id=k;
  return private.photo_ingress_json(k);
 end if;
 raise exception using errcode='22023',message='INGRESS_INPUT_REJECTED';
end$$;

-- Trusted maintenance only: terminal exact-key cleanup, bounded due selection and
-- read-only resolution of existing gallery receipts. Never replay gallery writes.
create function private.photo_ingress_maintenance(op text,k uuid,p jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare j private.photo_ingress_uploads;t timestamptz:=clock_timestamp();r jsonb;prior private.photo_operations;v text;begin
 perform private.lifecycle_gate();
 if op='summary' then
  return jsonb_build_object('uploads',(select count(*) from private.photo_ingress_uploads),
   'uncertain',(select count(*) from private.photo_ingress_uploads where state='uncertain' or cleanup='uncertain'),
   'operator_review',(select count(*) from private.photo_ingress_uploads where cleanup_attempts>=20 and cleanup<>'acknowledged_absent'),
   'deletion_debt',(select count(*) from private.photo_ingress_erasure_debt),'physical_erasure_verified',false);
 elsif op='inspect' then
  select * into strict j from private.photo_ingress_uploads where id=k;
  return jsonb_build_object('state',j.state,'cleanup',j.cleanup,'attempts',j.cleanup_attempts,
   'expired',j.expires_at<=t,'lease_active',coalesce(j.processing_until>t,false),'physical_erasure_verified',false);
 end if;
 if op='due' then
  if (p->>'limit')::integer is null or (p->>'limit')::integer not between 1 and 20 then raise exception using errcode='22023',message='INGRESS_BATCH_REJECTED';end if;
  with due as(select id from private.photo_ingress_uploads x where x.cleanup_attempts<20
   and x.next_cleanup_at<=t and (x.cleanup_until is null or x.cleanup_until<=t)
   and ((x.state in('uploading','processing') and (x.expires_at<=t or x.processing_until<=t or not private.photo_ingress_eligible(x.user_id,x.session_id)))
    or (x.state not in('uploading','processing') and x.cleanup in('pending','uncertain')))
   order by x.next_cleanup_at,x.id limit (p->>'limit')::integer for update skip locked),
  marked as(update private.photo_ingress_uploads x set next_cleanup_at=t+interval '1 minute' from due where x.id=due.id returning x.id,x.state)
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'state',state)),'[]'::jsonb) into r from marked;return r;
 end if;
 select * into strict j from private.photo_ingress_uploads where id=k for update;
 if op='chunk_uncertain' then
  update private.photo_ingress_chunks set state='uncertain' where upload_id=k and chunk_index=(p->>'index')::integer and state='writing';
  update private.photo_ingress_uploads set cleanup='uncertain' where id=k;return 'true'::jsonb;
 elsif op='terminate' then
  v:=p->>'state';if v is null or v not in('cancelled','expired','failed','uncertain') then raise exception using errcode='22023',message='INGRESS_INPUT_REJECTED';end if;
  select * into prior from private.photo_operations where user_id=j.user_id and request_id=k;
  if prior.state='committed' and prior.request_hash=j.photo_request_hash and prior.result is not null then
   update private.photo_ingress_uploads set state='committed',result=prior.result where id=k;
  elsif j.state not in('committed','uncertain') then
   update private.photo_ingress_uploads set state=case when j.photo_request_hash is not null then 'uncertain' else v end where id=k;
  end if;
  update private.photo_ingress_uploads set fence=fence+1,wrapped_key=null,cleanup='pending',next_cleanup_at=t where id=k;
  return private.photo_ingress_json(k);
 elsif op='cleanup_claim' then
  if j.state in('uploading','processing') or j.cleanup_attempts>=20 or j.cleanup_until>t then return 'null'::jsonb;end if;
  update private.photo_ingress_uploads set cleanup_token=gen_random_uuid(),cleanup_until=t+interval '20 seconds',cleanup_attempts=cleanup_attempts+1 where id=k;
  return private.photo_ingress_json(k)||jsonb_build_object('cleanupToken',(select cleanup_token from private.photo_ingress_uploads where id=k));
 elsif op='cleanup_result' then
  if j.state in('uploading','processing') or j.cleanup_token is null or j.cleanup_until is null
    or j.cleanup_token is distinct from (p->>'token')::uuid or j.cleanup_until<=t
    or p->>'value' is null or p->>'value' not in('acknowledged_absent','uncertain') then raise exception using errcode='PT409',message='INGRESS_CONFLICT';end if;
  v:=p->>'value';
  if exists(select 1 from private.photo_ingress_chunks where upload_id=k and state in('writing','uncertain')) then v:='uncertain';end if;
  update private.photo_ingress_uploads set cleanup=v,cleanup_token=null,cleanup_until=null,
   next_cleanup_at=t+make_interval(secs=>least(3600,30*power(2,least(j.cleanup_attempts,7)))::integer) where id=k;
  return 'true'::jsonb;
 end if;
 raise exception using errcode='22023',message='INGRESS_INPUT_REJECTED';
end$$;

create function private.photo_ingress_processed_fence() returns trigger
language plpgsql security definer set search_path='' as $$
declare j private.photo_ingress_uploads;begin
 if new.bucket_id<>'private-profile-photos' then return new;end if;
 if tg_op='UPDATE' and (to_jsonb(new)-array['last_accessed_at','updated_at'])=(to_jsonb(old)-array['last_accessed_at','updated_at']) then return new;end if;
 perform private.lifecycle_gate();
 select u.* into j from private.photo_ingress_uploads u join private.photo_assets x on x.request_id=u.id and x.user_id=u.user_id
 where x.object_key=new.name for update of u;
 if j.id is not null and (j.state<>'processing' or j.expires_at<=clock_timestamp() or j.processing_until<=clock_timestamp()
  or not private.photo_ingress_eligible(j.user_id,j.session_id)) then raise exception using errcode='42501',message='Ingress processed write unavailable.';end if;
 return new;
end$$;
create trigger photo_ingress_processed_fence before insert or update on storage.objects
 for each row execute function private.photo_ingress_processed_fence();

revoke all on function private.photo_ingress_eligible(uuid,uuid),private.photo_ingress_json(uuid),
 private.photo_ingress_command(text,uuid,uuid,uuid,jsonb),private.photo_ingress_maintenance(text,uuid,jsonb),private.photo_ingress_processed_fence()
 from public,anon,authenticated,service_role,photo_storage_backend,account_privacy_backend,photo_ingress_backend,photo_ingress_cleanup;
grant execute on function private.photo_ingress_command(text,uuid,uuid,uuid,jsonb),private.photo_ingress_maintenance(text,uuid,jsonb) to photo_ingress_backend;
grant execute on function private.photo_ingress_maintenance(text,uuid,jsonb) to photo_ingress_cleanup;
notify pgrst,'reload schema';
commit;

