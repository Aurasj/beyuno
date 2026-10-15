-- Forward correction: local postgres is not a superuser; allow ONLY its trusted
-- backend connection to SET ROLE. No login/client role gains membership.
select pg_advisory_xact_lock(2101,1);
grant photo_storage_backend to postgres;

-- Fence delayed Storage metadata commits after an uncertain upload was aborted.
-- API writes and lifecycle changes serialize at the existing admission gate.
create function private.photo_storage_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.bucket_id='private-profile-photos' or (tg_op='UPDATE' and old.bucket_id='private-profile-photos') then
  perform private.lifecycle_gate();
  if tg_op='UPDATE' and (new.bucket_id<>old.bucket_id or new.name<>old.name) then
   raise exception using errcode='42501',message='Photo storage unavailable.';
  end if;
  if tg_op='UPDATE' and (to_jsonb(new)-array['last_accessed_at','updated_at'])=(to_jsonb(old)-array['last_accessed_at','updated_at']) then return new;end if;
  if not exists(select 1 from private.photo_assets a join private.photo_operations o using(user_id,request_id)
   where a.object_key=new.name and a.state='staged' and o.state='pending') then
   raise exception using errcode='42501',message='Photo storage unavailable.';
  end if;
 end if;
 return new;
end$$;
revoke all on function private.photo_storage_guard() from public,anon,authenticated,service_role,matching_shadow_worker,photo_storage_backend;
create trigger private_photo_storage_fence before insert or update on storage.objects for each row execute function private.photo_storage_guard();

create or replace function private.photo_apply(u uuid,rid uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare o private.photo_operations;a private.photo_assets;p private.photo_accounts;receipt jsonb;begin
 perform private.photo_authorize(u);
 select * into p from private.photo_accounts where user_id=u for update;
 select * into o from private.photo_operations where user_id=u and request_id=rid for update;
 if o.state in('cleanup','committed') then return jsonb_build_object('state',o.state,'result',o.result);end if;
 if o.state is distinct from 'pending' or p.revision<>o.expected_revision then raise exception using errcode='PT409',message='Photo request conflict.';end if;
 if o.action='put' then
  select * into strict a from private.photo_assets where user_id=u and request_id=rid and state='staged';
  if not exists(select 1 from storage.objects where bucket_id='private-profile-photos' and name=a.object_key
   and metadata->>'mimetype'='image/jpeg' and (metadata->>'size')::bigint=a.byte_size) then
   raise exception using errcode='PT409',message='Photo storage unconfirmed.';
  end if;
 end if;
 update private.photo_assets set state='retired',cleanup_request=rid where id=p.active_asset and user_id=u;
 if o.action='put' then update private.photo_assets set state='active' where id=a.id;end if;
 update private.photo_accounts set revision=revision+1,active_asset=a.id where user_id=u;
 receipt:=jsonb_build_object('revision',p.revision+1,'has_photo',o.action='put','cleanup_pending',false);
 update private.photo_operations set state='cleanup',result=receipt where user_id=u and request_id=rid;
 return jsonb_build_object('state','cleanup','result',receipt);
end$$;
