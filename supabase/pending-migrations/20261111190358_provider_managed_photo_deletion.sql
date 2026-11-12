-- Forward-only provider-managed evidence. Not physical erasure; disabled on install.
begin;
set local statement_timeout='5s';set local lock_timeout='2s';
select pg_advisory_xact_lock(2101,1);
do $pre$ begin
 if current_database()<>'postgres' or session_user<>'postgres' or current_user<>'postgres' or current_setting('role')<>'none' or auth.uid() is not null
 or (select count(*) from supabase_migrations.schema_migrations)<>62
 or exists(select 1 from auth.users) or exists(select 1 from storage.objects)
 or exists(select 1 from private.photo_assets) or exists(select 1 from private.photo_ingress_uploads)
 or exists(select 1 from private.account_deletions)
 then raise exception 'PMD63_EMPTY_DISABLED_PREFIX_REQUIRED';end if;
end $pre$;
create table private.managed_photo_policy (
 singleton boolean primary key default true check(singleton),
 policy_id text not null check(policy_id='supabase-provider-managed-photo-deletion-v1'),
 terms jsonb not null,approved_at timestamptz,review_until timestamptz,approval_id uuid,evidence_digest text,
 check((approved_at is null and review_until is null and approval_id is null and evidence_digest is null)
 or (approved_at is not null and review_until>approved_at and approval_id is not null and evidence_digest~'^[a-f0-9]{64}$'))
);
insert into private.managed_photo_policy(singleton,policy_id,terms) values(true,'supabase-provider-managed-photo-deletion-v1',
 '{"version":1,"evidence":"authenticated_exact_delete_and_namespace_absence","physical_erasure_verified":false,"account_erasure_complete":false,"provider_internal_copies":"applicable_reviewed_arrangements_no_independent_media_proof","partial_uploads":"provider_managed_no_invented_deadline","exceptional_retention_restore":"review_holds_and_reapply_deletions","evidence_retention":"restricted_rights_request_evidence_review_with_retention_policy_and_holds"}');
create table private.managed_photo_writes (
 bucket text not null check(bucket in('private-profile-photos','private-photo-quarantine')),object_key text not null,
 user_id uuid not null references auth.users(id) on delete restrict,kind text not null check(kind in('processed','retired','quarantine')),
 intended_at timestamptz not null default clock_timestamp(),primary key(bucket,object_key),
 check((bucket='private-profile-photos' and object_key~'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}\.jpg$' and kind<>'quarantine')
 or(bucket='private-photo-quarantine' and object_key~'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}\.bin$' and kind='quarantine'))
);
create index managed_photo_writes_user on private.managed_photo_writes(user_id);
create table private.managed_photo_jobs (
 request_id uuid primary key references private.account_deletions(id) on delete restrict,
 user_id uuid not null references auth.users(id) on delete restrict,policy_id text not null,
 inventory_digest text not null,total integer not null check(total between 0 and 10000),
 claim uuid,fence bigint not null default 0 check(fence>=0),lease_until timestamptz,
 recovery_required boolean not null default false,pending_code text,
 application_deleted_at timestamptz,managed_operational_erasure_at timestamptz,
 physical_erasure_verified boolean not null default false check(not physical_erasure_verified),
 account_erasure_complete boolean not null default false check(not account_erasure_complete)
);
create table private.managed_photo_inventory (
 request_id uuid not null references private.managed_photo_jobs on delete restrict,bucket text not null,object_key text not null,
 kind text not null,primary key(request_id,bucket,object_key),
 foreign key(bucket,object_key) references private.managed_photo_writes(bucket,object_key) on delete restrict
);
create table private.managed_photo_claims (
 claim uuid primary key,request_id uuid not null references private.managed_photo_jobs on delete restrict,
 fence bigint not null,lease_until timestamptz not null,inventory_digest text not null,unique(request_id,fence)
);
create table private.managed_photo_authorities (
 credential_digest text primary key check(credential_digest~'^[a-f0-9]{64}$'),scope_evidence text not null check(scope_evidence~'^[a-f0-9]{64}$'),
 controls jsonb not null,approved_at timestamptz not null default clock_timestamp(),review_until timestamptz not null,
 approval_id uuid not null,check(review_until>approved_at)
);
create table private.managed_photo_authority_receipts (
 claim uuid primary key references private.managed_photo_claims on delete restrict,
 credential_digest text not null references private.managed_photo_authorities on delete restrict,
 scope_evidence text not null,controls_digest text not null,observed_at timestamptz not null default clock_timestamp()
);
create table private.managed_photo_receipts (
 request_id uuid not null,bucket text not null,object_key text not null,
 claim uuid not null references private.managed_photo_authority_receipts on delete restrict,fence bigint not null,policy_id text not null,
 api_ack_at timestamptz not null default clock_timestamp(),namespace_absent_at timestamptz not null default clock_timestamp(),
 physical_erasure_verified boolean not null default false check(not physical_erasure_verified),
 primary key(request_id,bucket,object_key),foreign key(request_id,bucket,object_key) references private.managed_photo_inventory on delete restrict
);
create table private.managed_photo_reconciliations (
 id uuid primary key,request_id uuid not null references private.managed_photo_jobs on delete restrict,
 fence bigint not null,evidence_digest text not null check(evidence_digest~'^[a-f0-9]{64}$'),recorded_at timestamptz not null default clock_timestamp()
);
-- Deferred checks reject late COMMIT even when a caller ignores its AbortSignal.
create table private.managed_photo_reviews (
 approval_id uuid primary key,kind text not null check(kind in('policy','authority')),subject text not null,
 evidence_digest text not null check(evidence_digest~'^[a-f0-9]{64}$'),details jsonb not null,
 reviewed_at timestamptz not null default clock_timestamp(),review_until timestamptz not null,check(review_until>reviewed_at)
);
create function private.managed_photo_commit_lease() returns trigger language plpgsql security definer set search_path='' as $$begin
 if new.claim is not null and not exists(select 1 from private.managed_photo_claims c join private.managed_photo_jobs j on j.request_id=c.request_id where c.claim=new.claim and j.claim=c.claim and j.fence=c.fence and j.lease_until>clock_timestamp() and c.lease_until>clock_timestamp()) then raise exception 'PMD_COMMIT_LEASE_EXPIRED';end if;
 return new;
end$$;
create constraint trigger managed_photo_commit_lease after insert or update on private.managed_photo_jobs deferrable initially deferred for each row execute function private.managed_photo_commit_lease();
create constraint trigger managed_photo_commit_lease after insert on private.managed_photo_receipts deferrable initially deferred for each row execute function private.managed_photo_commit_lease();
create constraint trigger managed_photo_commit_lease after insert on private.managed_photo_authority_receipts deferrable initially deferred for each row execute function private.managed_photo_commit_lease();
create function private.managed_photo_owner() returns void language plpgsql security definer set search_path='' as $$begin
 if session_user<>'postgres' or current_setting('role')<>'none' or auth.uid() is not null then raise exception 'PMD_OWNER_REQUIRED';end if;
 perform private.lifecycle_gate();
end$$;
create function private.managed_photo_worker() returns void language plpgsql security definer set search_path='' as $$begin
 if auth.uid() is not null or not((session_user='postgres' and current_setting('role')='none')
 or(session_user='beyuno_privacy_login' and current_setting('role')='account_privacy_backend'
 and exists(select 1 from pg_roles where rolname=session_user and rolcanlogin and not rolinherit and not rolsuper and not rolcreatedb and not rolcreaterole and not rolreplication and not rolbypassrls)
 and (select count(*)=1 and bool_and(cap.rolname='account_privacy_backend' and not m.admin_option and not m.inherit_option and m.set_option) from pg_auth_members m join pg_roles cap on cap.oid=m.roleid where m.member=(select oid from pg_roles where rolname=session_user)))) then raise exception 'PMD_WORKER_REQUIRED';end if;
 perform private.lifecycle_gate();
end$$;
create function private.managed_photo_immutable() returns trigger language plpgsql security definer set search_path='' as $$begin
 raise exception 'PMD_EVIDENCE_IMMUTABLE';end$$;
create function private.managed_photo_capture_write() returns trigger language plpgsql security definer set search_path='' as $$
declare u uuid;b text;k text;v text;begin
 perform private.lifecycle_gate();
 if tg_table_name='photo_assets' then
 u:=new.user_id;b:='private-profile-photos';k:=new.object_key;v:=case when new.state='retired' then 'retired' else 'processed' end;
 if tg_op='UPDATE' and (old.user_id,old.object_key) is distinct from (new.user_id,new.object_key) then raise exception 'PMD_WRITE_IDENTITY_IMMUTABLE';end if;
 else
 select user_id into strict u from private.photo_ingress_uploads where id=new.upload_id;
 b:='private-photo-quarantine';k:=new.object_key;v:='quarantine';
 if tg_op='UPDATE' and (old.upload_id,old.object_key) is distinct from (new.upload_id,new.object_key) then raise exception 'PMD_WRITE_IDENTITY_IMMUTABLE';end if;
 end if;
 if tg_op='INSERT' then
 if exists(select 1 from private.account_deletions where user_id=u) then raise exception 'PMD_WRITES_REVOKED';end if;
 insert into private.managed_photo_writes(bucket,object_key,user_id,kind) values(b,k,u,v);
 elsif not exists(select 1 from private.managed_photo_writes where bucket=b and object_key=k and user_id=u) then raise exception 'PMD_INTENT_MISSING';end if;
 return new;
end$$;
create trigger managed_photo_capture before insert or update on private.photo_assets for each row execute function private.managed_photo_capture_write();
create trigger managed_photo_capture before insert or update on private.photo_ingress_chunks for each row execute function private.managed_photo_capture_write();
create function private.managed_photo_storage_fence() returns trigger language plpgsql security definer set search_path='' as $$begin
 if new.bucket_id in('private-profile-photos','private-photo-quarantine') then
 perform private.lifecycle_gate();
 if exists(select 1 from private.managed_photo_writes w join private.account_deletions d on d.user_id=w.user_id where w.bucket=new.bucket_id and w.object_key=new.name)
 or exists(select 1 from private.managed_photo_inventory where bucket=new.bucket_id and object_key=new.name) then raise exception 'PMD_WRITES_REVOKED';end if;
 end if;return new;
end$$;
create trigger managed_photo_storage_fence before insert or update on storage.objects for each row execute function private.managed_photo_storage_fence();
create function private.managed_photo_capture_request() returns trigger language plpgsql security definer set search_path='' as $$
declare n integer;d text;begin
 perform private.lifecycle_gate();
 select count(*),encode(sha256(convert_to(coalesce(jsonb_agg(jsonb_build_array(bucket,object_key,kind) order by bucket,object_key),'[]'::jsonb)::text,'UTF8')),'hex') into n,d from private.managed_photo_writes where user_id=new.user_id;
 if n>10000 then raise exception 'PMD_ASSISTED_SCOPE_REQUIRED';end if;
 insert into private.managed_photo_jobs(request_id,user_id,policy_id,inventory_digest,total,recovery_required)
 values(new.id,new.user_id,'supabase-provider-managed-photo-deletion-v1',d,n,
 exists(select 1 from private.photo_ingress_uploads where user_id=new.user_id and state in('processing','uncertain'))
 or exists(select 1 from private.photo_ingress_chunks c join private.photo_ingress_uploads u on u.id=c.upload_id where u.user_id=new.user_id and c.state in('writing','uncertain')));
 insert into private.managed_photo_inventory select new.id,bucket,object_key,kind from private.managed_photo_writes where user_id=new.user_id;
 return new;
end$$;
-- Runs before photo_ingress_account_delete cancels source state, preserving uncertainty.
create trigger aaa_managed_photo_capture after insert on private.account_deletions for each row execute function private.managed_photo_capture_request();
create function private.managed_photo_policy_guard() returns trigger language plpgsql security definer set search_path='' as $$begin
 if tg_op='DELETE' or (new.singleton,new.policy_id,new.terms) is distinct from (old.singleton,old.policy_id,old.terms)
 or not exists(select 1 from private.managed_photo_reviews where approval_id=new.approval_id and kind='policy' and subject=new.policy_id and evidence_digest=new.evidence_digest and details=new.terms and reviewed_at=new.approved_at and review_until=new.review_until) then raise exception 'PMD_POLICY_IMMUTABLE';end if;
 return new;
end$$;
create trigger immutable_managed_photo_policy before update or delete on private.managed_photo_policy for each row execute function private.managed_photo_policy_guard();
create function private.managed_photo_authority_guard() returns trigger language plpgsql security definer set search_path='' as $$begin
 if tg_op='DELETE' or old.credential_digest<>new.credential_digest
 or not exists(select 1 from private.managed_photo_reviews where approval_id=new.approval_id and kind='authority' and subject=new.credential_digest and evidence_digest=new.scope_evidence and details=jsonb_build_object('controls',new.controls,'scope_evidence',new.scope_evidence) and reviewed_at=new.approved_at and review_until=new.review_until) then raise exception 'PMD_AUTHORITY_IMMUTABLE';end if;
 return new;
end$$;
create trigger immutable_managed_photo_authority before update or delete on private.managed_photo_authorities for each row execute function private.managed_photo_authority_guard();
create function private.approve_managed_photo_policy(digest text,until_at timestamptz,approval uuid,evidence text,confirmation text) returns void
language plpgsql security definer set search_path='' as $$declare t timestamptz;begin
 perform private.managed_photo_owner();
 if confirmation is distinct from 'owner-approved-provider-managed-photo-policy-v1' or approval is null or evidence is null or evidence!~'^[a-f0-9]{64}$'
 or until_at is null or until_at<=clock_timestamp() or until_at>clock_timestamp()+interval '30 days'
 or digest is distinct from (select encode(sha256(convert_to(terms::text,'UTF8')),'hex') from private.managed_photo_policy where singleton) then raise exception 'PMD_POLICY_APPROVAL_REJECTED';end if;
 insert into private.managed_photo_reviews(approval_id,kind,subject,evidence_digest,details,review_until) select approval,'policy',policy_id,evidence,terms,until_at from private.managed_photo_policy where singleton returning reviewed_at into t;
 update private.managed_photo_policy set approved_at=t,review_until=until_at,approval_id=approval,evidence_digest=evidence where singleton;
end$$;
create function private.register_managed_photo_authority(credential text,evidence text,controls jsonb,until_at timestamptz,approval uuid) returns void
language plpgsql security definer set search_path='' as $$declare o jsonb;t timestamptz;begin
 perform private.managed_photo_owner();
 if credential is null or credential!~'^[a-f0-9]{64}$' or evidence is null or evidence!~'^[a-f0-9]{64}$' or approval is null
 or until_at is null or until_at<=clock_timestamp() or until_at>clock_timestamp()+interval '30 days' or jsonb_typeof(controls) is distinct from 'array' or jsonb_array_length(controls)<>2 then raise exception 'PMD_AUTHORITY_REJECTED';end if;
 for o in select value from jsonb_array_elements(controls) loop
 if (select array_agg(k order by k) from jsonb_object_keys(o) k)<>array['bucket','hash','key'] or o->>'hash' is null or o->>'hash'!~'^[a-f0-9]{64}$'
 or o->>'key' is null or not ((o->>'bucket'='private-profile-photos' and o->>'key'~'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}\.jpg$') or (o->>'bucket'='private-photo-quarantine' and o->>'key'~'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}\.bin$'))
 or not exists(select 1 from storage.objects where bucket_id=o->>'bucket' and name=o->>'key')
 or exists(select 1 from private.managed_photo_inventory where bucket=o->>'bucket' and object_key=o->>'key')
 then raise exception 'PMD_POSITIVE_CONTROL_REQUIRED';end if;
 end loop;
 if (select count(distinct value->>'bucket') from jsonb_array_elements(controls))<>2 or exists(select 1 from jsonb_array_elements(controls) ctrl where ctrl->>'bucket' not in('private-profile-photos','private-photo-quarantine')) then raise exception 'PMD_CONTROL_SCOPE';end if;
 insert into private.managed_photo_reviews(approval_id,kind,subject,evidence_digest,details,review_until) values(approval,'authority',credential,evidence,jsonb_build_object('controls',controls,'scope_evidence',evidence),until_at) returning reviewed_at into t;
 insert into private.managed_photo_authorities values(credential,evidence,controls,t,until_at,approval) on conflict(credential_digest) do update set scope_evidence=excluded.scope_evidence,controls=excluded.controls,approved_at=excluded.approved_at,review_until=excluded.review_until,approval_id=excluded.approval_id;
end$$;
create function private.managed_photo_snapshot(rid uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare j private.managed_photo_jobs;p private.managed_photo_policy;a integer;w integer;c integer;covered boolean;begin
 select * into strict j from private.managed_photo_jobs where request_id=rid;
 select * into strict p from private.managed_photo_policy where singleton;
 select count(*) into a from private.photo_ingress_uploads where user_id=j.user_id and ((state='processing') or processing_until>clock_timestamp() or cleanup_until>clock_timestamp());
 select count(*) into w from private.photo_ingress_chunks c join private.photo_ingress_uploads u on u.id=c.upload_id where u.user_id=j.user_id and c.state in('writing','uncertain');
 w:=w+(select count(*) from private.photo_ingress_uploads where user_id=j.user_id and state='uncertain')+(select count(*) from private.photo_operations where user_id=j.user_id and state in('pending','cleanup','aborting'));
 select count(*) into c from private.managed_photo_inventory i where i.request_id=rid and not exists(select 1 from private.managed_photo_receipts x where (x.request_id,x.bucket,x.object_key)=(i.request_id,i.bucket,i.object_key));
 covered:=not exists(select 1 from private.photo_assets x where x.user_id=j.user_id and not exists(select 1 from private.managed_photo_inventory i where i.request_id=rid and i.bucket='private-profile-photos' and i.object_key=x.object_key))
 and not exists(select 1 from private.photo_ingress_chunks x join private.photo_ingress_uploads u on u.id=x.upload_id where u.user_id=j.user_id and not exists(select 1 from private.managed_photo_inventory i where i.request_id=rid and i.bucket='private-photo-quarantine' and i.object_key=x.object_key))
 and not exists(select 1 from storage.objects o where (o.owner_id=j.user_id::text or o.owner=j.user_id) and o.bucket_id in('private-profile-photos','private-photo-quarantine') and not exists(select 1 from private.managed_photo_inventory i where i.request_id=rid and i.bucket=o.bucket_id and i.object_key=o.name))
 and j.total=(select count(*) from private.managed_photo_inventory where request_id=rid)
 and j.total=(select count(*) from private.managed_photo_writes where user_id=j.user_id)
 and j.inventory_digest=(select encode(sha256(convert_to(coalesce(jsonb_agg(jsonb_build_array(bucket,object_key,kind) order by bucket,object_key),'[]'::jsonb)::text,'UTF8')),'hex') from private.managed_photo_inventory where request_id=rid);
 return jsonb_build_object('request',rid,'user',j.user_id,'policy',j.policy_id,'policyEnabled',p.approved_at is not null,'providerReviewCurrent',coalesce(p.review_until>clock_timestamp(),false),
 'claim',j.claim,'fence',j.fence,'leaseUntil',floor(extract(epoch from j.lease_until)*1000)::bigint,'inventoryDigest',j.inventory_digest,'total',j.total,
 'receipted',j.total-c,'objects',coalesce((select jsonb_agg(jsonb_build_object('bucket',q.bucket,'key',q.object_key,'kind',q.kind) order by q.bucket,q.object_key) from
 (select i.* from private.managed_photo_inventory i where request_id=rid and not exists(select 1 from private.managed_photo_receipts x where (x.request_id,x.bucket,x.object_key)=(i.request_id,i.bucket,i.object_key)) order by bucket,object_key limit 25) q),'[]'::jsonb),
 'inventoryComplete',covered,'inventoryUnique',true,'accessRevoked',exists(select 1 from private.account_deletions d join private.matching_account_state s on s.user_id=d.user_id where d.id=rid and s.deleting_at is not null),
 'newWritesBlocked',(select count(*)=3 from pg_trigger where not tgisinternal and tgenabled='O' and ((tgrelid='storage.objects'::regclass and tgname='managed_photo_storage_fence' and tgfoid='private.managed_photo_storage_fence()'::regprocedure) or (tgrelid in('private.photo_assets'::regclass,'private.photo_ingress_chunks'::regclass) and tgname='managed_photo_capture' and tgfoid='private.managed_photo_capture_write()'::regprocedure))) and (select count(*)=3 from pg_trigger where tgname='managed_photo_commit_lease' and tgrelid in('private.managed_photo_jobs'::regclass,'private.managed_photo_receipts'::regclass,'private.managed_photo_authority_receipts'::regclass) and tgenabled='O' and tgdeferrable and tginitdeferred and tgfoid='private.managed_photo_commit_lease()'::regprocedure),'lateWritesSettled',not j.recovery_required and a=0 and w=0,'activeProcessing',a,'uncertainWrites',w,'cleanupDebt',c,'recoveryRequired',j.recovery_required);
end$$;
create function private.managed_photo_command(op text,rid uuid,cid uuid,f bigint,p jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare j private.managed_photo_jobs;s jsonb;ar private.managed_photo_authorities;existing private.managed_photo_receipts;begin
 perform private.managed_photo_worker();
 if p is null or jsonb_typeof(p)<>'object' then raise exception 'PMD_INPUT_REQUIRED';end if;
 if op in('current','finish','auth_ready') and p<>'{}'::jsonb then raise exception 'PMD_INPUT_REJECTED';end if;
 if op='record' and ((select array_agg(k order by k) from jsonb_object_keys(p) k) is distinct from array['evidence','object'] or (select array_agg(k order by k) from jsonb_object_keys(p->'object') k) is distinct from array['bucket','key','kind']) then raise exception 'PMD_INPUT_REJECTED';end if;
 select * into strict j from private.managed_photo_jobs where request_id=rid for update;
 if not exists(select 1 from private.managed_photo_policy where singleton and approved_at is not null and review_until>clock_timestamp()) then raise exception 'PMD_POLICY_NOT_CURRENT';end if;
 if op='claim' then
 if cid is not null or f is not null or p is distinct from '{"limit":25}'::jsonb or j.claim is not null or j.recovery_required then raise exception 'PMD_RECONCILIATION_REQUIRED';end if;
 update private.managed_photo_jobs set claim=gen_random_uuid(),fence=fence+1,lease_until=clock_timestamp()+interval '25 seconds',pending_code=null where request_id=rid returning * into j;
 insert into private.managed_photo_claims values(j.claim,rid,j.fence,j.lease_until,j.inventory_digest);
 else
 if j.claim is distinct from cid or j.fence is distinct from f or j.lease_until is null or j.lease_until<=clock_timestamp() or j.recovery_required then raise exception 'PMD_STALE_CLAIM';end if;
 end if;
 s:=private.managed_photo_snapshot(rid);
 if not(s->>'newWritesBlocked')::boolean or not(s->>'lateWritesSettled')::boolean or not (s->>'inventoryComplete')::boolean or not(s->>'accessRevoked')::boolean or (s->>'activeProcessing')::integer<>0 or (s->>'uncertainWrites')::integer<>0 or (s->>'recoveryRequired')::boolean then raise exception 'PMD_SCOPE_NOT_READY';end if;
 if op in('claim','current') then return s;end if;
 if op='authority_config' then
 select * into strict ar from private.managed_photo_authorities where credential_digest=p->>'credential_digest' and review_until>clock_timestamp();
 if exists(select 1 from jsonb_array_elements(ar.controls) ctrl where not exists(select 1 from storage.objects so where so.bucket_id=ctrl->>'bucket' and so.name=ctrl->>'key') or exists(select 1 from private.managed_photo_inventory mi where mi.bucket=ctrl->>'bucket' and mi.object_key=ctrl->>'key')) then raise exception 'PMD_CONTROL_NOT_CURRENT';end if;
 return jsonb_build_object('credential_digest',ar.credential_digest,'scope_evidence',ar.scope_evidence,'controls',ar.controls);
 elsif op='authority_record' then
 select * into strict ar from private.managed_photo_authorities where credential_digest=p->>'credential_digest' and review_until>clock_timestamp();
 if exists(select 1 from jsonb_array_elements(ar.controls) ctrl where not exists(select 1 from storage.objects so where so.bucket_id=ctrl->>'bucket' and so.name=ctrl->>'key') or exists(select 1 from private.managed_photo_inventory mi where mi.bucket=ctrl->>'bucket' and mi.object_key=ctrl->>'key')) then raise exception 'PMD_CONTROL_NOT_CURRENT';end if;
 if p->'controls' is distinct from ar.controls or p->>'scope_evidence' is distinct from ar.scope_evidence then raise exception 'PMD_AUTHORITY_MISMATCH';end if;
 insert into private.managed_photo_authority_receipts values(cid,ar.credential_digest,ar.scope_evidence,encode(sha256(convert_to(ar.controls::text,'UTF8')),'hex'),clock_timestamp()) on conflict do nothing;
 if not exists(select 1 from private.managed_photo_authority_receipts where claim=cid and credential_digest=ar.credential_digest and scope_evidence=ar.scope_evidence and controls_digest=encode(sha256(convert_to(ar.controls::text,'UTF8')),'hex')) then raise exception 'PMD_AUTHORITY_MISMATCH';end if;
 return jsonb_build_object('recorded',true);
 end if;
 if op='pending' then
 if p->>'code' is null or p->>'code' not in('PMD_DELETE_UNCONFIRMED','PMD_ABSENCE_UNCONFIRMED','PMD_OPERATION_UNCONFIRMED') then raise exception 'PMD_PENDING_CODE';end if;
 update private.managed_photo_jobs set recovery_required=true,pending_code=p->>'code' where request_id=rid;
 return jsonb_build_object('pending',true);
 end if;
 if not exists(select 1 from private.managed_photo_authority_receipts x join private.managed_photo_authorities a on a.credential_digest=x.credential_digest where x.claim=cid and a.review_until>clock_timestamp() and x.scope_evidence=a.scope_evidence and x.controls_digest=encode(sha256(convert_to(a.controls::text,'UTF8')),'hex')) then raise exception 'PMD_AUTHORITY_REQUIRED';end if;
 if op='record' then
 if p->'evidence' is distinct from '{"provider_acknowledged":true,"namespace_absent":true,"semantics":"typed_authenticated_object_absence","policy_id":"supabase-provider-managed-photo-deletion-v1","authority_verified":true,"positive_control_passed":true,"physical_erasure_verified":false}'::jsonb
 or not exists(select 1 from private.managed_photo_inventory where request_id=rid and bucket=p->'object'->>'bucket' and object_key=p->'object'->>'key' and kind=p->'object'->>'kind')
 or exists(select 1 from storage.objects where bucket_id=p->'object'->>'bucket' and name=p->'object'->>'key') then raise exception 'PMD_RECEIPT_REJECTED';end if;
 select * into existing from private.managed_photo_receipts where request_id=rid and bucket=p->'object'->>'bucket' and object_key=p->'object'->>'key' for update;
 if found then
 if existing.claim<>cid or existing.fence<>f then raise exception 'PMD_RECEIPT_GENERATION';end if;
 else insert into private.managed_photo_receipts(request_id,bucket,object_key,claim,fence,policy_id) values(rid,p->'object'->>'bucket',p->'object'->>'key',cid,f,j.policy_id);end if;
 return jsonb_build_object('recorded',true);
 elsif op in('finish','auth_ready') then
 if exists(select 1 from private.managed_photo_inventory i left join private.managed_photo_receipts r on (r.request_id,r.bucket,r.object_key)=(i.request_id,i.bucket,i.object_key) left join private.managed_photo_claims cl on cl.claim=r.claim left join private.managed_photo_authority_receipts receipt_auth on receipt_auth.claim=r.claim where i.request_id=rid and (r.claim is null or cl.request_id is distinct from rid or cl.fence is distinct from r.fence or cl.inventory_digest is distinct from j.inventory_digest or r.policy_id is distinct from j.policy_id or receipt_auth.claim is null or r.api_ack_at>cl.lease_until or r.namespace_absent_at>cl.lease_until or receipt_auth.observed_at>r.api_ack_at or r.physical_erasure_verified)) then raise exception 'PMD_COMPLETE_RECEIPTS_REQUIRED';end if;
 if (s->>'receipted')::integer<>j.total or exists(select 1 from storage.objects o join private.managed_photo_inventory i on i.bucket=o.bucket_id and i.object_key=o.name where i.request_id=rid)
 or exists(select 1 from private.photo_ingress_uploads where user_id=j.user_id and cleanup_until>clock_timestamp()) then raise exception 'PMD_COMPLETION_NOT_READY';end if;
 -- Scoped application cleanup acknowledgment only; historical physical-debt rows survive.
 update private.photo_ingress_uploads set cleanup='acknowledged_absent',cleanup_token=null,cleanup_until=null where user_id=j.user_id;
 update private.managed_photo_jobs set application_deleted_at=coalesce(application_deleted_at,clock_timestamp()) where request_id=rid;
 if op='auth_ready' then return jsonb_build_object('user',j.user_id,'application_photo_deletion_complete',true);end if;
 return jsonb_build_object('state','application_photos_deleted','policy_id',j.policy_id,'total',j.total,'receipted',j.total,'physical_erasure_verified',false,'account_erasure_complete',false);
 end if;
 raise exception 'PMD_OPERATION_REJECTED';
end$$;
create function private.reconcile_managed_photo_job(rid uuid,approval uuid,evidence text,confirmation text) returns void
language plpgsql security definer set search_path='' as $$declare j private.managed_photo_jobs;s jsonb;begin
 perform private.managed_photo_owner();select * into strict j from private.managed_photo_jobs where request_id=rid for update;
 if approval is null or evidence is null or evidence!~'^[a-f0-9]{64}$' or confirmation is distinct from 'owner-reviewed-settled-managed-photo-writes'
 or j.lease_until>clock_timestamp() then raise exception 'PMD_RECONCILIATION_REJECTED';end if;
 s:=private.managed_photo_snapshot(rid);
 if (s->>'activeProcessing')::integer<>0 or (s->>'uncertainWrites')::integer<>0 or not(s->>'inventoryComplete')::boolean
 or exists(select 1 from private.photo_ingress_uploads where user_id=j.user_id and cleanup<>'acknowledged_absent' and j.recovery_required)
 then raise exception 'PMD_EXISTING_INGRESS_RECOVERY_REQUIRED';end if;
 insert into private.managed_photo_reconciliations values(approval,rid,j.fence,evidence,clock_timestamp());
 update private.managed_photo_jobs set claim=null,lease_until=null,recovery_required=false,pending_code=null where request_id=rid;
end$$;
do $patch$ declare source text;begin
 select prosrc into source from pg_proc where oid='public.request_my_account_deletion(text,text)'::regprocedure;
 if encode(sha256(convert_to(source,'UTF8')),'hex')<>'95a7192ac8683656926e53fe94060e34453b998856ae276306448fbe4b11799e' or not exists(select 1 from pg_proc where oid='public.request_my_account_deletion(text,text)'::regprocedure and prosecdef and pg_get_userbyid(proowner)='postgres' and proconfig=array['search_path=""']) then raise exception 'PMD63_REQUEST_SOURCE_DRIFT';end if;
 execute $definition$create or replace function public.request_my_account_deletion(p_confirmation text,p_receipt text) returns jsonb language plpgsql security definer set search_path='' as $body$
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
 or exists(select 1 from private.operational_baselines where user_id=u and (scope_id is not null or origin<>'verified_clean_beta_account')) then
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
end$body$$definition$;
end $patch$;
create function private.managed_photo_finish_account(rid uuid,cid uuid,f bigint) returns jsonb language plpgsql security definer set search_path='' as $$declare u uuid;begin
 perform private.managed_photo_command('auth_ready',rid,cid,f,'{}'::jsonb);select user_id into strict u from private.account_deletions where id=rid;
 -- GoTrue v2.197.0 soft deletion clears ordinary tokens but leaves the legacy
 -- reauthentication field. Clear only that residual credential on this already
 -- soft-deleted, durably requested identity; never alter a live Auth account.
 update auth.users set reauthentication_token='',reauthentication_sent_at=null
 where id=u and deleted_at is not null and
 (coalesce(reauthentication_token,'')<>'' or reauthentication_sent_at is not null);
 if not exists(select 1 from private.managed_photo_jobs where request_id=rid and application_deleted_at is not null)
 or exists(select 1 from private.photo_assets a where a.user_id=u and not exists
 (select 1 from private.account_deletion_objects k where k.request_id=rid and k.object_key=a.object_key))
 or exists(select 1 from private.photo_operations where user_id=u and state in('pending','cleanup','aborting'))
 or exists(select 1 from storage.objects o join private.account_deletion_objects k on k.object_key=o.name where k.request_id=rid and o.bucket_id='private-profile-photos')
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
 perform private.managed_photo_command('auth_ready',rid,cid,f,'{}'::jsonb);
 update private.managed_photo_jobs set managed_operational_erasure_at=coalesce(managed_operational_erasure_at,clock_timestamp()) where request_id=rid;
 return jsonb_build_object('state','retention_review','managed_operational_processing_complete',true,'application_photo_deletion_complete',true,'physical_erasure_verified',false,'account_erasure_complete',false,'erasure_complete',false);
end$$;
do $status$ begin if not exists(select 1 from pg_proc where oid='public.get_account_deletion_status(text)'::regprocedure and prosecdef and pg_get_userbyid(proowner)='postgres' and proconfig=array['search_path=""'] and encode(sha256(convert_to(prosrc,'UTF8')),'hex')='4c50069b8e33b1dfd06a29c474d80efffd0453e9e2f9cb600c72a1f5ec7a397c') then raise exception 'PMD63_STATUS_SOURCE_DRIFT';end if;end $status$;
create or replace function public.get_account_deletion_status(p_receipt text) returns jsonb language plpgsql security definer set search_path='' as $$declare r private.account_deletions;begin
 if p_receipt is null or p_receipt!~'^[a-f0-9]{64}$' then return jsonb_build_object('state','unknown');end if;
 select * into r from private.account_deletions where receipt_hash=encode(sha256(convert_to(p_receipt,'UTF8')),'hex');
 return jsonb_build_object('state',coalesce(r.state,'unknown'),'access_closed',r.id is not null,
 'operational_erasure_verified',r.operational_erasure_at is not null,'erasure_complete',false,'application_photo_deletion_complete',exists(select 1 from private.managed_photo_jobs where request_id=r.id and application_deleted_at is not null),'managed_operational_processing_complete',exists(select 1 from private.managed_photo_jobs where request_id=r.id and managed_operational_erasure_at is not null),'physical_erasure_verified',false);
end$$;
do $security$ declare t text;fn regprocedure;r record;begin
 foreach t in array array['managed_photo_policy','managed_photo_writes','managed_photo_jobs','managed_photo_inventory','managed_photo_claims','managed_photo_authorities','managed_photo_authority_receipts','managed_photo_receipts','managed_photo_reconciliations','managed_photo_reviews'] loop
 execute format('alter table private.%I enable row level security',t);
 execute format('revoke all on private.%I from public',t);
 for r in select rolname from pg_roles where rolname<>'postgres' loop execute format('revoke all on private.%I from %I',t,r.rolname);end loop;
 if t not in('managed_photo_policy','managed_photo_jobs','managed_photo_authorities') then execute format('create trigger immutable_managed_photo_evidence before update or delete on private.%I for each row execute function private.managed_photo_immutable()',t);end if;
 end loop;
 for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and (p.proname like 'managed_photo_%' or p.proname in('approve_managed_photo_policy','register_managed_photo_authority','reconcile_managed_photo_job')) loop
 execute format('revoke all on function %s from public',fn);
 for r in select rolname from pg_roles where rolname<>'postgres' loop execute format('revoke all on function %s from %I',fn,r.rolname);end loop;
 end loop;
end $security$;
grant execute on function private.managed_photo_command(text,uuid,uuid,bigint,jsonb),private.managed_photo_finish_account(uuid,uuid,bigint) to account_privacy_backend;
notify pgrst,'reload schema';
commit;
