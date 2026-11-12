-- Candidate 58. Forward-only; no activation, credentials, schedules or email send.
begin;
set local statement_timeout='5s';
set local lock_timeout='2s';
do $pre$ begin
 if current_database()<>'postgres' or current_user<>'postgres' or session_user<>'postgres'
 or current_setting('role')<>'none' or current_setting('server_version_num')::int not between 170000 and 179999
 or (select count(*) from supabase_migrations.schema_migrations)<>57
 or not exists(select 1 from supabase_migrations.schema_migrations where version='20261104133748'
  and name='restricted_push_execution' and cardinality(statements)=1
  and encode(sha256(convert_to(statements[1],'UTF8')),'hex')='c58c5673e76c3de33bb7c9f7c4570865dd9087588c0db7b16b0bafa0c9685b0c')
 or not exists(select 1 from pg_roles where rolname='safety_email_backend' and not rolcanlogin and not rolinherit and not rolsuper and not rolbypassrls)
 then raise exception 'EMAIL58_BASELINE_REJECTED';end if;
 -- Never reinterpret an old attempted/uncertain send as a fresh provider action.
 if exists(select 1 from private.safety_email_outbox where attempts>0 and state<>'delivered')
 then raise exception 'EMAIL58_HISTORICAL_ATTEMPT_REVIEW_REQUIRED';end if;
end $pre$;

alter table private.safety_email_outbox
 add column provider_started_at timestamptz,
 add column provider_payload_hash text check(provider_payload_hash ~ '^[a-f0-9]{64}$'),
 add column provider_accepted_at timestamptz,
 add column provider_last_uncertain_at timestamptz,
 add column provider_review_required boolean not null default false,
 add constraint safety_email_attempt_binding check(
  (provider_started_at is null)=(provider_payload_hash is null)
  and (provider_accepted_at is null or provider_started_at is not null)
  and (provider_last_uncertain_at is null or provider_started_at is not null));

create or replace function private.safety_email_claim() returns jsonb
language plpgsql security definer set search_path='' as $$
declare j record;result jsonb:='[]';token uuid;begin
 perform private.lifecycle_gate();
 if current_setting('role')<>'safety_email_backend' and not(session_user='postgres' and current_setting('role')='none') then raise exception using errcode='42501';end if;
 update private.safety_email_outbox set provider_review_required=true
 where not provider_review_required and provider_started_at is not null and provider_accepted_at is null
 and provider_started_at+interval '23 hours'<=private.safety_now()
 and (state='pending' or state='leased' and lease_until<=private.safety_now());
 update private.safety_email_outbox set state='failed' where state='leased' and attempts>=5 and lease_until<=private.safety_now();
 for j in select o.id,a.email from private.safety_email_outbox o
 join private.safety_notices n on n.id=o.notice_id join auth.users a on a.id=n.user_id
 where not o.provider_review_required and o.attempts<5
 and (o.state='pending' or o.state='leased' and o.lease_until<=private.safety_now())
 and a.deleted_at is null and a.email_confirmed_at is not null
 order by o.id limit 1 for update of o loop
  token:=gen_random_uuid();
  update private.safety_email_outbox set state='leased',lease_token=token,
   lease_until=private.safety_now()+interval '2 minutes',attempts=attempts+1 where id=j.id;
  result:=result||jsonb_build_array(jsonb_build_object('id',j.id,'token',token,'to',j.email,'template','account_update','path','/app/safety'));
 end loop;return result;
end$$;

create function private.safety_email_attempt(p_job uuid,p_token uuid,p_hash text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare j private.safety_email_outbox;at timestamptz:=private.safety_now();begin
 perform private.lifecycle_gate();
 if current_setting('role')<>'safety_email_backend' and not(session_user='postgres' and current_setting('role')='none') then raise exception using errcode='42501';end if;
 if p_hash is null or p_hash !~ '^[a-f0-9]{64}$' then raise exception using errcode='22023';end if;
 select * into j from private.safety_email_outbox where id=p_job for update;
 if not found or p_token is null or j.lease_token is distinct from p_token or j.state<>'leased' or j.lease_until<=at then raise exception using errcode='40001';end if;
 if not exists(select 1 from private.safety_notices n join auth.users a on a.id=n.user_id
  where n.id=j.notice_id and a.deleted_at is null and a.email_confirmed_at is not null)
 then raise exception using errcode='42501';end if;
 if j.provider_review_required then return jsonb_build_object('status','operator_review');end if;
 if j.provider_payload_hash is not null and j.provider_payload_hash<>p_hash
 or j.provider_started_at is null and j.attempts<>1 then
  update private.safety_email_outbox set provider_review_required=true where id=p_job;
  return jsonb_build_object('status','operator_review');
 end if;
 if j.provider_accepted_at is not null then return jsonb_build_object('status','already_accepted');end if;
 if j.provider_started_at is not null and (at<j.provider_started_at or at>=j.provider_started_at+interval '23 hours') then
  update private.safety_email_outbox set provider_review_required=true where id=p_job;
  return jsonb_build_object('status','operator_review');
 end if;
 if j.provider_started_at is null then
  update private.safety_email_outbox set provider_started_at=at,provider_payload_hash=p_hash where id=p_job;
 end if;
 return jsonb_build_object('status','dispatch','idempotency_key',p_job);
end$$;

create function private.safety_email_attempt_result(p_job uuid,p_token uuid,p_hash text,p_accepted boolean) returns void
language plpgsql security definer set search_path='' as $$
declare j private.safety_email_outbox;begin
 perform private.lifecycle_gate();
 if current_setting('role')<>'safety_email_backend' and not(session_user='postgres' and current_setting('role')='none') then raise exception using errcode='42501';end if;
 select * into j from private.safety_email_outbox where id=p_job for update;
 if not found or p_token is null or p_accepted is null or p_hash is null
 or j.lease_token is distinct from p_token or j.state<>'leased' or j.lease_until<=private.safety_now()
 or j.provider_payload_hash is distinct from p_hash or j.provider_started_at is null
 then raise exception using errcode='40001';end if;
 if j.provider_accepted_at is not null then return;end if;
 if p_accepted then
  update private.safety_email_outbox set provider_accepted_at=private.safety_now() where id=p_job;
 else
  update private.safety_email_outbox set provider_last_uncertain_at=private.safety_now() where id=p_job;
 end if;
end$$;

revoke all on function private.safety_email_attempt(uuid,uuid,text),private.safety_email_attempt_result(uuid,uuid,text,boolean) from public,anon,authenticated,service_role;
grant execute on function private.safety_email_attempt(uuid,uuid,text),private.safety_email_attempt_result(uuid,uuid,text,boolean) to safety_email_backend;
-- Existing table RLS/ACL, claim/finish signatures, retention and deletion ownership
-- remain unchanged. No extra queue, stored email content or activation is added.
commit;
