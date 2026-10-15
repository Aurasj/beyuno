-- Phase 3.1.4A. Local, forward-only private photo state. No legacy backfill.
select pg_advisory_xact_lock(2101,1);
create role photo_storage_backend nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
grant usage on schema private to photo_storage_backend;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('private-profile-photos','private-profile-photos',false,5000000,array['image/jpeg']);
-- Restrictive policies also protect this bucket against future broad permissive policies.
create policy private_photo_no_browser_objects on storage.objects as restrictive for all to anon,authenticated
 using(bucket_id<>'private-profile-photos') with check(bucket_id<>'private-profile-photos');
create policy private_photo_no_browser_bucket on storage.buckets as restrictive for all to anon,authenticated
 using(id<>'private-profile-photos') with check(id<>'private-profile-photos');

create table private.photo_accounts (
 user_id uuid primary key references auth.users(id) on delete restrict,
 revision bigint not null default 0 check(revision>=0),active_asset uuid
);
create table private.photo_operations (
 user_id uuid not null references private.photo_accounts(user_id) on delete restrict,
 request_id uuid not null,request_hash text not null check(request_hash ~ '^[a-f0-9]{64}$'),
 action text not null check(action in('put','remove')),expected_revision bigint not null check(expected_revision>=0),
 state text not null check(state in('pending','cleanup','committed','aborting','failed')),
 result jsonb,created_at timestamptz not null default clock_timestamp(),finished_at timestamptz,
 primary key(user_id,request_id),check((state in('cleanup','committed'))=(result is not null))
);
create unique index photo_one_pending_owner on private.photo_operations(user_id) where state in('pending','cleanup','aborting');
create table private.photo_assets (
 id uuid primary key default gen_random_uuid(),user_id uuid not null,
 request_id uuid not null,object_key text not null unique default gen_random_uuid()::text||'.jpg'
 check(object_key ~ '^[a-f0-9-]{36}\.jpg$'),
 content_hash text not null check(content_hash ~ '^[a-f0-9]{64}$'),byte_size integer not null check(byte_size between 1 and 5000000),
 state text not null check(state in('staged','active','retired','deleted')),
 cleanup_request uuid,created_at timestamptz not null default clock_timestamp(),
 unique(user_id,id),unique(user_id,request_id),
 foreign key(user_id,request_id) references private.photo_operations(user_id,request_id) on delete restrict,
 foreign key(user_id,cleanup_request) references private.photo_operations(user_id,request_id) on delete restrict
);
create unique index photo_one_active_owner on private.photo_assets(user_id) where state='active';
alter table private.photo_accounts add constraint photo_active_owner foreign key(user_id,active_asset) references private.photo_assets(user_id,id) on delete restrict;
create index photo_cleanup_queue on private.photo_assets(user_id,cleanup_request) where state='retired';
alter table private.photo_accounts enable row level security;
alter table private.photo_operations enable row level security;
alter table private.photo_assets enable row level security;
revoke all on private.photo_accounts,private.photo_operations,private.photo_assets from public,anon,authenticated,service_role,matching_shadow_worker,photo_storage_backend;

create function private.photo_authorize(u uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 perform private.lifecycle_gate();
 if u is null or not private.disclosure_profile_eligible(u) then raise exception using errcode='42501',message='Photo unavailable.';end if;
end$$;
create function private.photo_status(u uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare r jsonb;begin
 perform private.photo_authorize(u);
 select jsonb_build_object('revision',revision,'has_photo',active_asset is not null,
 'cleanup_pending',exists(select 1 from private.photo_operations o where o.user_id=u and state in('pending','cleanup','aborting'))) into r
 from private.photo_accounts where user_id=u;
 return coalesce(r,jsonb_build_object('revision',0,'has_photo',false,'cleanup_pending',false));
end$$;
create function private.photo_read(u uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare r jsonb;begin
 perform private.photo_authorize(u);
 select jsonb_build_object('asset',a.id,'key',a.object_key,'hash',a.content_hash,'bytes',a.byte_size,'revision',p.revision) into r
 from private.photo_accounts p join private.photo_assets a on a.id=p.active_asset and a.user_id=p.user_id
 where p.user_id=u and a.state='active';return r;
end$$;
create function private.photo_prepare(u uuid,rid uuid,h text,act text,rev bigint,ch text,sz integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare o private.photo_operations;a private.photo_assets;p private.photo_accounts;begin
 perform private.photo_authorize(u);
 if rid is null or h is null or h!~'^[a-f0-9]{64}$' or act is null or act not in('put','remove') or rev is null or rev<0
 or (act='put' and (ch is null or ch!~'^[a-f0-9]{64}$' or sz is null or sz not between 1 and 5000000)) then
 raise exception using errcode='22023',message='Invalid photo request.';end if;
 select * into o from private.photo_operations where user_id=u and request_id=rid;
 if found then
  if o.request_hash<>h or o.action<>act or o.expected_revision<>rev then raise exception using errcode='PT409',message='Photo request conflict.';end if;
  return jsonb_build_object('state',o.state,'result',o.result);
 end if;
 insert into private.photo_accounts(user_id) values(u) on conflict do nothing;
 select * into p from private.photo_accounts where user_id=u for update;
 if p.revision<>rev or exists(select 1 from private.photo_operations where user_id=u and state in('pending','cleanup','aborting')) then
 raise exception using errcode='PT409',message='Reload photo before saving.';end if;
 insert into private.photo_operations(user_id,request_id,request_hash,action,expected_revision,state) values(u,rid,h,act,rev,'pending');
 if act='put' then
  insert into private.photo_assets(user_id,request_id,content_hash,byte_size,state) values(u,rid,ch,sz,'staged') returning * into a;
 end if;
 return jsonb_build_object('state','new','asset',a.id,'key',a.object_key);
end$$;
create function private.photo_apply(u uuid,rid uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare o private.photo_operations;a private.photo_assets;p private.photo_accounts;receipt jsonb;begin
 perform private.photo_authorize(u);
 select * into p from private.photo_accounts where user_id=u for update;
 select * into o from private.photo_operations where user_id=u and request_id=rid for update;
 if o.state in('cleanup','committed') then return jsonb_build_object('state',o.state,'result',o.result);end if;
 if o.state is distinct from 'pending' or p.revision<>o.expected_revision then raise exception using errcode='PT409',message='Photo request conflict.';end if;
 if o.action='put' then select * into strict a from private.photo_assets where user_id=u and request_id=rid and state='staged';end if;
 -- Old object becomes inaccessible atomically with activation, before physical deletion.
 update private.photo_assets set state='retired',cleanup_request=rid where id=p.active_asset and user_id=u;
 if o.action='put' then update private.photo_assets set state='active' where id=a.id;end if;
 update private.photo_accounts set revision=revision+1,active_asset=a.id where user_id=u;
 receipt:=jsonb_build_object('revision',p.revision+1,'has_photo',o.action='put','cleanup_pending',false);
 update private.photo_operations set state='cleanup',result=receipt where user_id=u and request_id=rid;
 return jsonb_build_object('state','cleanup','result',receipt);
end$$;
create function private.photo_abort(u uuid,rid uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare o private.photo_operations;begin
 -- Recovery does not require a currently eligible account, but remains backend-only.
 perform private.lifecycle_gate();
 select * into o from private.photo_operations where user_id=u and request_id=rid for update;
 if o.state in('pending','aborting') then
  update private.photo_operations set state='aborting' where user_id=u and request_id=rid;
  update private.photo_assets set state='retired',cleanup_request=rid where user_id=u and request_id=rid and state='staged';
  return jsonb_build_object('state','aborting');
 end if;
 return jsonb_build_object('state',o.state,'result',o.result);
end$$;
create function private.photo_debt(u uuid,rid uuid) returns jsonb language sql security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('asset',id,'key',object_key) order by id),'[]') from private.photo_assets
 where user_id=u and cleanup_request=rid and state='retired'
$$;
create function private.photo_deleted(u uuid,rid uuid,aid uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 perform private.lifecycle_gate();
 update private.photo_assets set state='deleted' where user_id=u and id=aid and cleanup_request=rid and state='retired';
end$$;
create function private.photo_finish(u uuid,rid uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare o private.photo_operations;begin
 perform private.lifecycle_gate();
 select * into o from private.photo_operations where user_id=u and request_id=rid for update;
 if exists(select 1 from private.photo_assets where user_id=u and cleanup_request=rid and state='retired') then
 raise exception using errcode='PT409',message='Photo cleanup pending.';end if;
 if o.state in('cleanup','aborting') then
  update private.photo_operations set state=case when o.state='cleanup' then 'committed' else 'failed' end,finished_at=clock_timestamp() where user_id=u and request_id=rid returning * into o;
 end if;
 return jsonb_build_object('state',o.state,'result',o.result);
end$$;
create function private.photo_recovery_list() returns jsonb language sql security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('user',user_id,'request',request_id) order by created_at),'[]') from private.photo_operations where state in('pending','cleanup','aborting')
$$;

revoke all on function private.photo_authorize(uuid),private.photo_status(uuid),private.photo_read(uuid),
 private.photo_prepare(uuid,uuid,text,text,bigint,text,integer),private.photo_apply(uuid,uuid),private.photo_abort(uuid,uuid),
 private.photo_debt(uuid,uuid),private.photo_deleted(uuid,uuid,uuid),private.photo_finish(uuid,uuid),private.photo_recovery_list()
 from public,anon,authenticated,service_role,matching_shadow_worker;
grant execute on function private.photo_status(uuid),private.photo_read(uuid),private.photo_prepare(uuid,uuid,text,text,bigint,text,integer),
 private.photo_apply(uuid,uuid),private.photo_abort(uuid,uuid),private.photo_debt(uuid,uuid),private.photo_deleted(uuid,uuid,uuid),
 private.photo_finish(uuid,uuid),private.photo_recovery_list() to photo_storage_backend;
comment on table private.photo_operations is 'Backend-only durable idempotency and cleanup journal. No automatic retention/erasure policy approved. Pending assets are never owner-visible. Receipts do not replay mutations.';
