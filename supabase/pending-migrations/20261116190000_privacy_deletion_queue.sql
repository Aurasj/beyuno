-- Bounded, fenced privacy deletion queue. Operational processing ends at
-- retention_review; this migration never represents retained evidence as erased.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
select pg_advisory_xact_lock(2101,1);

create table private.account_deletion_queue (
 request_id uuid primary key references private.account_deletions(id) on delete restrict,
 state text not null default 'ready' check(state in('ready','leased','retry','retention_review','needs_review')),
 attempts integer not null default 0 check(attempts between 0 and 8),
 available_at timestamptz not null default clock_timestamp(),
 lease_id uuid,
 lease_until timestamptz,
 fence bigint not null default 0 check(fence>=0),
 last_stage text check(last_stage is null or last_stage in(
  'request_validation','job_lookup','auth_soft_delete','storage_remove',
  'physical_absence','object_verification','finish_operational')),
 last_failure text check(last_failure is null or last_failure in(
  'dependency_unavailable','operation_unconfirmed','evidence_unconfirmed','database_unconfirmed')),
 updated_at timestamptz not null default clock_timestamp(),
 check((state='leased')=(lease_id is not null and lease_until is not null))
);
create index account_deletion_queue_due_idx on private.account_deletion_queue(available_at,request_id)
 where state in('ready','retry','leased');
create table private.account_deletion_queue_events (
 id bigint generated always as identity primary key,
 request_id uuid not null references private.account_deletion_queue(request_id) on delete restrict,
 attempt integer not null check(attempt between 1 and 8),
 stage text not null check(stage in('request_validation','job_lookup','auth_soft_delete','storage_remove','physical_absence','object_verification','finish_operational')),
 outcome text not null check(outcome in('retry_scheduled','needs_review','retention_review')),
 failure text check(failure is null or failure in('dependency_unavailable','operation_unconfirmed','evidence_unconfirmed','database_unconfirmed')),
 created_at timestamptz not null default clock_timestamp()
);
alter table private.account_deletion_queue enable row level security;
alter table private.account_deletion_queue_events enable row level security;
revoke all on private.account_deletion_queue,private.account_deletion_queue_events from public,anon,authenticated,service_role,account_privacy_backend;
revoke all on sequence private.account_deletion_queue_events_id_seq from public,anon,authenticated,service_role,account_privacy_backend;

create function private.privacy_enqueue_deletion() returns trigger
language plpgsql security definer set search_path='' as $$begin
 insert into private.account_deletion_queue(request_id) values(new.id) on conflict(request_id) do nothing;
 return new;
end$$;
create trigger account_deletion_enqueue after insert on private.account_deletions
 for each row execute function private.privacy_enqueue_deletion();
insert into private.account_deletion_queue(request_id)
 select id from private.account_deletions where state='queued' on conflict(request_id) do nothing;
insert into private.account_deletion_queue(request_id,state)
 select id,'retention_review' from private.account_deletions where state='retention_review' on conflict(request_id) do nothing;

create function private.privacy_queue_actor() returns void
language plpgsql security definer set search_path='' as $$begin
 if session_user<>'beyuno_privacy_login' or current_setting('role')<>'account_privacy_backend' then
  raise exception using errcode='42501',message='Privacy worker role required.';
 end if;
end$$;
create function private.privacy_claim_next() returns jsonb
language plpgsql security definer set search_path='' as $$
declare q private.account_deletion_queue;cid uuid:=gen_random_uuid();begin
 perform private.privacy_queue_actor();
 update private.account_deletion_queue set state='needs_review',lease_id=null,lease_until=null,
  last_stage=coalesce(last_stage,'job_lookup'),last_failure=coalesce(last_failure,'operation_unconfirmed'),updated_at=clock_timestamp()
 where state='leased' and lease_until<=clock_timestamp() and attempts>=8;
 select * into q from private.account_deletion_queue
 where ((state in('ready','retry') and available_at<=clock_timestamp()) or (state='leased' and lease_until<=clock_timestamp()))
 and attempts<8 order by available_at,request_id for update skip locked limit 1;
 if not found then return null;end if;
 update private.account_deletion_queue set state='leased',attempts=attempts+1,lease_id=cid,
  lease_until=clock_timestamp()+interval '90 seconds',fence=fence+1,updated_at=clock_timestamp()
 where request_id=q.request_id returning * into q;
 return jsonb_build_object('request',q.request_id,'claim',q.lease_id,'fence',q.fence,'attempt',q.attempts,'lease_until',q.lease_until);
end$$;
create function private.privacy_queue_assert(p_request uuid,p_claim uuid,p_fence bigint) returns void
language plpgsql security definer set search_path='' as $$begin
 perform private.privacy_queue_actor();
 if not exists(select 1 from private.account_deletion_queue where request_id=p_request and state='leased'
  and lease_id=p_claim and fence=p_fence and lease_until>clock_timestamp()) then
  raise exception using errcode='PT409',message='Deletion worker lease lost.';
 end if;
end$$;
create function private.privacy_queue_renew(p_request uuid,p_claim uuid,p_fence bigint) returns boolean
language plpgsql security definer set search_path='' as $$begin
 perform private.privacy_queue_actor();
 update private.account_deletion_queue set lease_until=clock_timestamp()+interval '90 seconds',updated_at=clock_timestamp()
 where request_id=p_request and state='leased' and lease_id=p_claim and fence=p_fence and lease_until>clock_timestamp();
 return found;
end$$;
create function private.privacy_queue_job(p_request uuid,p_claim uuid,p_fence bigint) returns jsonb
language plpgsql security definer set search_path='' as $$begin
 perform private.privacy_queue_assert(p_request,p_claim,p_fence);
 return private.privacy_job(p_request);
end$$;
create function private.privacy_queue_object_verified(p_request uuid,p_key text,p_claim uuid,p_fence bigint) returns jsonb
language plpgsql security definer set search_path='' as $$begin
 perform private.privacy_queue_assert(p_request,p_claim,p_fence);
 return private.privacy_object_verified(p_request,p_key);
end$$;
create function private.privacy_queue_finish_operational(p_request uuid,p_claim uuid,p_fence bigint) returns jsonb
language plpgsql security definer set search_path='' as $$begin
 perform private.privacy_queue_assert(p_request,p_claim,p_fence);
 return private.privacy_finish_operational(p_request);
end$$;
create function private.privacy_queue_complete(p_request uuid,p_claim uuid,p_fence bigint) returns jsonb
language plpgsql security definer set search_path='' as $$declare q private.account_deletion_queue;begin
 perform private.privacy_queue_assert(p_request,p_claim,p_fence);
 if not exists(select 1 from private.account_deletions where id=p_request and state='retention_review' and operational_erasure_at is not null) then
  raise exception using errcode='PT409',message='Retention review disposition required.';
 end if;
 update private.account_deletion_queue set state='retention_review',lease_id=null,lease_until=null,
  last_stage='finish_operational',last_failure=null,updated_at=clock_timestamp()
 where request_id=p_request and lease_id=p_claim and fence=p_fence returning * into q;
 insert into private.account_deletion_queue_events(request_id,attempt,stage,outcome)
 values(p_request,q.attempts,'finish_operational','retention_review');
 return jsonb_build_object('state','retention_review','erasure_complete',false,'queue_disposition','awaiting_retention_review');
end$$;
create function private.privacy_queue_fail(p_request uuid,p_claim uuid,p_fence bigint,p_stage text,p_failure text) returns jsonb
language plpgsql security definer set search_path='' as $$declare q private.account_deletion_queue;delay_seconds integer;begin
 perform private.privacy_queue_actor();
 if p_stage not in('request_validation','job_lookup','auth_soft_delete','storage_remove','physical_absence','object_verification','finish_operational')
  or p_failure not in('dependency_unavailable','operation_unconfirmed','evidence_unconfirmed','database_unconfirmed') then
  raise exception using errcode='22023',message='Fixed failure code required.';
 end if;
 update private.account_deletion_queue set state=case when attempts>=8 then 'needs_review' else 'retry' end,
  available_at=case when attempts>=8 then available_at else clock_timestamp()+make_interval(secs=>least(21600,30*(2^greatest(0,attempts-1))::integer)) end,
  lease_id=null,lease_until=null,last_stage=p_stage,last_failure=p_failure,updated_at=clock_timestamp()
 where request_id=p_request and state='leased' and lease_id=p_claim and fence=p_fence and lease_until>clock_timestamp()
 returning * into q;
 if not found then raise exception using errcode='PT409',message='Deletion worker lease lost.';end if;
 insert into private.account_deletion_queue_events(request_id,attempt,stage,outcome,failure)
 values(p_request,q.attempts,p_stage,case when q.state='needs_review' then 'needs_review' else 'retry_scheduled' end,p_failure);
 return jsonb_build_object('state',q.state,'attempt',q.attempts,'retry_at',q.available_at,'queue_disposition',case when q.state='needs_review' then 'manual_review_required' else 'retry_scheduled' end);
end$$;
create function private.privacy_queue_status() returns jsonb
language plpgsql stable security definer set search_path='' as $$begin
 perform private.privacy_queue_actor();
 return (select jsonb_build_object(
  'ready',count(*) filter(where state='ready'),
  'leased',count(*) filter(where state='leased'),
  'retry',count(*) filter(where state='retry'),
  'retention_review',count(*) filter(where state='retention_review'),
  'needs_review',count(*) filter(where state='needs_review'),
  'oldest_due_at',min(available_at) filter(where state in('ready','retry'))
 ) from private.account_deletion_queue);
end$$;

-- The privacy LOGIN can no longer bypass the lease-fenced queue path.
revoke all on function private.privacy_job(uuid),private.privacy_object_verified(uuid,text),private.privacy_finish_operational(uuid) from account_privacy_backend;
revoke all on function private.privacy_enqueue_deletion(),private.privacy_queue_actor(),private.privacy_queue_assert(uuid,uuid,bigint) from public,anon,authenticated,service_role,account_privacy_backend;
revoke all on function private.privacy_claim_next(),private.privacy_queue_renew(uuid,uuid,bigint),
 private.privacy_queue_job(uuid,uuid,bigint),private.privacy_queue_object_verified(uuid,text,uuid,bigint),
 private.privacy_queue_finish_operational(uuid,uuid,bigint),private.privacy_queue_complete(uuid,uuid,bigint),
 private.privacy_queue_fail(uuid,uuid,bigint,text,text),private.privacy_queue_status()
 from public,anon,authenticated,service_role,account_privacy_backend;
grant execute on function private.privacy_claim_next(),private.privacy_queue_renew(uuid,uuid,bigint),
 private.privacy_queue_job(uuid,uuid,bigint),private.privacy_queue_object_verified(uuid,text,uuid,bigint),
 private.privacy_queue_finish_operational(uuid,uuid,bigint),private.privacy_queue_complete(uuid,uuid,bigint),
 private.privacy_queue_fail(uuid,uuid,bigint,text,text),private.privacy_queue_status() to account_privacy_backend;
comment on table private.account_deletion_queue is 'Fenced bounded operational queue. retention_review and needs_review are explicit unresolved dispositions, never completed erasure.';
notify pgrst,'reload schema';
commit;
