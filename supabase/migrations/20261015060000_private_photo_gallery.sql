-- Phase 3.1.4A.1. Forward-only, owner-only gallery. No account backfill.
select pg_advisory_xact_lock(2101,1);
create table private.photo_gallery_items (
 user_id uuid not null references private.photo_accounts(user_id) on delete restrict,
 slot smallint not null check(slot between 1 and 3),position smallint not null check(position between 1 and 3),
 asset_id uuid not null unique,
 primary key(user_id,slot),unique(user_id,position) deferrable initially deferred,
 foreign key(user_id,asset_id) references private.photo_assets(user_id,id) on delete restrict
);
create table private.photo_gallery_changes (
 user_id uuid not null,request_id uuid not null,
 action text not null check(action in('add','replace','remove','primary','reorder')),
 details jsonb not null check(jsonb_typeof(details)='object'),
 primary key(user_id,request_id),
 foreign key(user_id,request_id) references private.photo_operations(user_id,request_id) on delete restrict
);
alter table private.photo_gallery_items enable row level security;
alter table private.photo_gallery_changes enable row level security;
revoke all on private.photo_gallery_items,private.photo_gallery_changes from public,anon,authenticated,service_role,matching_shadow_worker,photo_storage_backend;

-- Legacy single assets remain byte/row-identical and are projected as slot 1.
-- Materialization happens only in the owner's subsequent admitted mutation.
create function private.photo_gallery_rows(u uuid) returns table(slot smallint,"position" smallint,asset_id uuid)
language sql stable security definer set search_path='' as $$
 select g.slot,g.position,g.asset_id from private.photo_gallery_items g where g.user_id=u
 union all select 1::smallint,1::smallint,p.active_asset from private.photo_accounts p
 where p.user_id=u and p.active_asset is not null and not exists(select 1 from private.photo_gallery_items where user_id=u)
$$;
create function private.photo_gallery_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare u uuid:=case when tg_op='DELETE' then old.user_id else new.user_id end;
 n integer;act integer;primary_id uuid;positions smallint[];begin
 perform private.lifecycle_gate();
 if tg_op='UPDATE' and new.user_id<>old.user_id then raise exception using errcode='23514',message='Photo owner is immutable.';end if;
 select active_asset into primary_id from private.photo_accounts where user_id=u;
 select count(*),array_agg(position order by position) into n,positions from private.photo_gallery_items where user_id=u;
 select count(*) into act from private.photo_assets where user_id=u and state='active';
 if n=0 then
  if not ((act=0 and primary_id is null) or (act=1 and exists(select 1 from private.photo_assets where user_id=u and id=primary_id and state='active'))) then
   raise exception using errcode='23514',message='Invalid private gallery.';end if;
 else
  if n<>act or n>3 or primary_id is null or not exists(select 1 from private.photo_gallery_items where user_id=u and asset_id=primary_id)
   or exists(select 1 from private.photo_gallery_items g join private.photo_assets a on a.id=g.asset_id where g.user_id=u and a.state<>'active')
   or positions<>array(select generate_series(1,n)::smallint) then
   raise exception using errcode='23514',message='Invalid private gallery.';end if;
 end if;
 return null;
end$$;
create trigger photo_gallery_gate before insert or update or delete on private.photo_gallery_items for each statement execute function private.matching_write_gate();
create trigger photo_assets_gate before insert or update or delete on private.photo_assets for each statement execute function private.matching_write_gate();
create trigger photo_accounts_gate before insert or update or delete on private.photo_accounts for each statement execute function private.matching_write_gate();
create constraint trigger photo_gallery_consistent after insert or update or delete on private.photo_gallery_items deferrable initially deferred for each row execute function private.photo_gallery_guard();
create constraint trigger photo_assets_gallery_consistent after insert or update or delete on private.photo_assets deferrable initially deferred for each row execute function private.photo_gallery_guard();
create constraint trigger photo_accounts_gallery_consistent after insert or update or delete on private.photo_accounts deferrable initially deferred for each row execute function private.photo_gallery_guard();
drop index private.photo_one_active_owner;

create function private.photo_gallery_status(u uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare r jsonb;begin
 perform private.photo_authorize(u);
 select jsonb_build_object('revision',coalesce((select revision from private.photo_accounts where user_id=u),0),
 'cleanup_pending',exists(select 1 from private.photo_operations where user_id=u and state in('pending','cleanup','aborting')),
 'photos',coalesce((select jsonb_agg(jsonb_build_object('slot',g.slot,'position',g.position,'primary',g.asset_id=p.active_asset) order by g.position)
 from private.photo_gallery_rows(u) g join private.photo_accounts p on p.user_id=u),'[]'::jsonb)) into r;
 return r;
end$$;
create function private.photo_gallery_read(u uuid,s integer) returns jsonb language plpgsql security definer set search_path='' as $$
declare r jsonb;begin
 perform private.photo_authorize(u);
 if s is null or s not between 1 and 3 then raise exception using errcode='22023',message='Invalid photo slot.';end if;
 select jsonb_build_object('asset',a.id,'key',a.object_key,'hash',a.content_hash,'bytes',a.byte_size,'revision',p.revision) into r
 from private.photo_gallery_rows(u) g join private.photo_assets a on a.user_id=u and a.id=g.asset_id and a.state='active'
 join private.photo_accounts p on p.user_id=u where g.slot=s;return r;
end$$;
create function private.photo_gallery_prepare(u uuid,rid uuid,h text,act text,rev bigint,ch text,sz integer,d jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare prior private.photo_gallery_changes;r jsonb;s integer;ordering integer[];begin
 perform private.photo_authorize(u);
 if act is null or act not in('add','replace','remove','primary','reorder') or d is null or jsonb_typeof(d)<>'object' then
  raise exception using errcode='22023',message='Invalid gallery request.';end if;
 select * into prior from private.photo_gallery_changes where user_id=u and request_id=rid;
 if found then
  if prior.action<>act or prior.details<>d then raise exception using errcode='PT409',message='Gallery request conflict.';end if;
  return private.photo_prepare(u,rid,h,case when act in('add','replace') then 'put' else 'remove' end,rev,ch,sz);
 end if;
 if exists(select 1 from private.photo_operations where user_id=u and request_id=rid) then
  raise exception using errcode='PT409',message='Gallery request conflict.';end if;
 if act='reorder' then
  if d-array['order']<>'{}' or jsonb_typeof(d->'order') is distinct from 'array' or jsonb_array_length(d->'order')>3 then
   raise exception using errcode='22023',message='Invalid gallery order.';end if;
  if exists(select 1 from jsonb_array_elements(d->'order') x where jsonb_typeof(x)<>'number' or x::text!~'^[1-3]$') then
   raise exception using errcode='22023',message='Invalid gallery order.';end if;
  select coalesce(array_agg(x::text::integer),'{}') into ordering from jsonb_array_elements(d->'order') x;
  if cardinality(ordering)<>(select count(distinct v) from unnest(ordering) v)
   or (select coalesce(array_agg(v order by v),'{}') from unnest(ordering) v)<>(select coalesce(array_agg(slot::integer order by slot),'{}') from private.photo_gallery_rows(u)) then
   raise exception using errcode='PT409',message='Reload gallery before ordering.';end if;
 else
  if d-array['slot']<>'{}' or jsonb_typeof(d->'slot') is distinct from 'number' or d->>'slot'!~'^[1-3]$' then
   raise exception using errcode='22023',message='Invalid photo slot.';end if;
  s:=(d->>'slot')::integer;
  if (act='add' and ((select count(*) from private.photo_gallery_rows(u))>=3 or exists(select 1 from private.photo_gallery_rows(u) where slot=s)))
   or (act<>'add' and not exists(select 1 from private.photo_gallery_rows(u) where slot=s)) then
   raise exception using errcode='PT409',message='Reload gallery before editing.';end if;
 end if;
 r:=private.photo_prepare(u,rid,h,case when act in('add','replace') then 'put' else 'remove' end,rev,ch,sz);
 insert into private.photo_gallery_changes values(u,rid,act,d);
 return r;
end$$;

create or replace function private.photo_apply(u uuid,rid uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare o private.photo_operations;a private.photo_assets;p private.photo_accounts;c private.photo_gallery_changes;
 act text;s integer;old_asset uuid;primary_id uuid;receipt jsonb;ordering integer[];begin
 perform private.photo_authorize(u);
 select * into p from private.photo_accounts where user_id=u for update;
 select * into o from private.photo_operations where user_id=u and request_id=rid for update;
 if o.state in('cleanup','committed') then return jsonb_build_object('state',o.state,'result',o.result);end if;
 if o.state is distinct from 'pending' or p.revision<>o.expected_revision then raise exception using errcode='PT409',message='Photo request conflict.';end if;
 if not exists(select 1 from private.photo_gallery_items where user_id=u) and p.active_asset is not null then
  insert into private.photo_gallery_items values(u,1,1,p.active_asset);
 end if;
 select * into c from private.photo_gallery_changes where user_id=u and request_id=rid;
 if found then act:=c.action;s:=(c.details->>'slot')::integer;
 else
  -- Preserve single-photo routes: operate on the current primary only. Historical
  -- committed receipts above are returned byte-for-byte, with no replay.
  select slot into s from private.photo_gallery_items where user_id=u and asset_id=p.active_asset;
  s:=coalesce(s,1);act:=case when o.action='remove' then 'remove' when p.active_asset is null then 'add' else 'replace' end;
 end if;
 primary_id:=p.active_asset;
 if act in('add','replace') then
  select * into strict a from private.photo_assets where user_id=u and request_id=rid and state='staged';
  if not exists(select 1 from storage.objects where bucket_id='private-profile-photos' and name=a.object_key and metadata->>'mimetype'='image/jpeg' and (metadata->>'size')::bigint=a.byte_size) then
   raise exception using errcode='PT409',message='Photo storage unconfirmed.';end if;
 end if;
 select asset_id into old_asset from private.photo_gallery_items where user_id=u and slot=s;
 if act='add' then
  if old_asset is not null or (select count(*) from private.photo_gallery_items where user_id=u)>=3 then raise exception using errcode='PT409',message='Gallery is full.';end if;
  insert into private.photo_gallery_items values(u,s,(select count(*)+1 from private.photo_gallery_items where user_id=u),a.id);
  primary_id:=coalesce(primary_id,a.id);
 elsif act='replace' then
  if old_asset is null then raise exception using errcode='PT409',message='Photo unavailable.';end if;
  update private.photo_gallery_items set asset_id=a.id where user_id=u and slot=s;
  if primary_id=old_asset then primary_id:=a.id;end if;
 elsif act='remove' then
  delete from private.photo_gallery_items where user_id=u and slot=s;
  if primary_id=old_asset then select asset_id into primary_id from private.photo_gallery_items where user_id=u order by position,slot limit 1;end if;
  update private.photo_gallery_items g set position=x.pos from (select slot,row_number() over(order by position,slot)::smallint pos from private.photo_gallery_items where user_id=u) x where g.user_id=u and g.slot=x.slot;
 elsif act='primary' then
  if old_asset is null then raise exception using errcode='PT409',message='Photo unavailable.';end if;primary_id:=old_asset;
 elsif act='reorder' then
  select array_agg(x::text::integer) into ordering from jsonb_array_elements(c.details->'order') x;
  update private.photo_gallery_items set position=array_position(ordering,slot::integer) where user_id=u;
 end if;
 if act in('replace','remove') then update private.photo_assets set state='retired',cleanup_request=rid where user_id=u and id=old_asset;end if;
 if act in('add','replace') then update private.photo_assets set state='active' where id=a.id;end if;
 update private.photo_accounts set revision=revision+1,active_asset=primary_id where user_id=u;
 if c.request_id is not null then receipt:=private.photo_gallery_status(u)||jsonb_build_object('cleanup_pending',false);
 else receipt:=jsonb_build_object('revision',p.revision+1,'has_photo',primary_id is not null,'cleanup_pending',false);end if;
 update private.photo_operations set state='cleanup',result=receipt where user_id=u and request_id=rid;
 return jsonb_build_object('state','cleanup','result',receipt);
end$$;
revoke all on function private.photo_gallery_rows(uuid),private.photo_gallery_guard(),private.photo_gallery_status(uuid),private.photo_gallery_read(uuid,integer),private.photo_gallery_prepare(uuid,uuid,text,text,bigint,text,integer,jsonb)
 from public,anon,authenticated,service_role,matching_shadow_worker,photo_storage_backend;
grant execute on function private.photo_gallery_status(uuid),private.photo_gallery_read(uuid,integer),private.photo_gallery_prepare(uuid,uuid,text,text,bigint,text,integer,jsonb) to photo_storage_backend;
