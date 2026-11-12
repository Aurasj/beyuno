-- Candidate 61: policy stays UNAPPROVED. No schedules, Auth/Storage deletion or immutable rewrites.
begin;
set local statement_timeout='5s';set local lock_timeout='2s';
select pg_advisory_xact_lock(2101,1);
do $pre$ begin
 if session_user<>'postgres' or current_user<>'postgres' or current_setting('role')<>'none' or auth.uid() is not null

 or current_database()<>'postgres' or current_setting('server_version_num')::int not between 170000 and 179999
 or (select encode(sha256(convert_to(jsonb_agg(to_jsonb(m) order by version)::text,'UTF8')),'hex') from supabase_migrations.schema_migrations m where version<'20261104133748') is distinct from '8736f198114f15ac1974e7ee95416b49769f10c9f53ffa2d3187073d4a3b98da'
 or not exists(select 1 from supabase_migrations.schema_migrations where version='20261104133748' and cardinality(statements)=1 and encode(sha256(convert_to(statements[1],'UTF8')),'hex')='c58c5673e76c3de33bb7c9f7c4570865dd9087588c0db7b16b0bafa0c9685b0c')
 or not exists(select 1 from supabase_migrations.schema_migrations where version='20261110145543' and cardinality(statements)=1 and encode(sha256(convert_to(statements[1],'UTF8')),'hex')='48235350e47c6b4013fc9f251706e54e1955f6ab2ebcd10a0686e98e7f0bd1dd')
 or exists(select 1 from storage.objects) or (select count(*) from storage.buckets)<>2
 or not exists(select 1 from storage.buckets where id='private-profile-photos' and not public and file_size_limit=5000000 and allowed_mime_types=array['image/jpeg'])
 or not exists(select 1 from storage.buckets where id='private-photo-quarantine' and not public and file_size_limit=2500028 and allowed_mime_types=array['application/octet-stream'])
 or not exists(select 1 from private.notification_config where singleton and not enabled)
 or (select count(*) from supabase_migrations.schema_migrations)<>60
 or not exists(select 1 from supabase_migrations.schema_migrations where version='20261111160403' and cardinality(statements)=1
 and encode(sha256(convert_to(statements[1],'UTF8')),'hex')='0143cc0f3d44c2715673ab04a4bff2fa5bf732e0c3e3f3d22a0e8f9b1de04b57')
 or exists(select 1 from auth.users) or exists(select 1 from private.production_round_permits)
 or not exists(select 1 from private.operational_boundary where singleton and not production_enabled)
 or not exists(select 1 from private.beta_environment where singleton and not clean_initialized)
 then raise exception 'RETENTION61_BASELINE_REJECTED';end if;
end $pre$;
create role privacy_retention_backend nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
grant usage on schema private to privacy_retention_backend;
create table private.retention_policy (
 singleton boolean primary key default true check(singleton),
 version text not null check(version='beta-retention-v1'),
 policy jsonb not null,approved_at timestamptz,approval_id uuid,review_due_at timestamptz,
 check((approved_at is null)=(approval_id is null)),check((approved_at is null)=(review_due_at is null))
);
insert into private.retention_policy(singleton,version,policy) values(true,'beta-retention-v1',
 '{"unconfirmed_account_days":7,"closed_content_days":30,"matching_snapshot_days":30,"report_without_sanction_days":90,"completed_sanction_days":180,"delivered_email_days":30,"diagnostic_days":7,"security_log_days":30,"immutable_evidence":"review_only","auth_deletion":"operator_required","photo_erasure":"unchanged_blocked"}');
create table private.retention_holds (
 category text not null,object_id uuid not null,reason text not null check(reason in('active_safety_case','legal_claim','immutable_provenance','unverified_photo_erasure')),
 evidence_digest text not null check(evidence_digest ~ '^[a-f0-9]{64}$'),created_at timestamptz not null default clock_timestamp(),
 review_due_at timestamptz not null default clock_timestamp()+interval '30 days',cleared_at timestamptz,
 primary key(category,object_id),check(review_due_at>=created_at),check(cleared_at is null or cleared_at>=created_at)
);
create table private.retention_hold_events (
 id bigint generated always as identity primary key,category text not null,object_id uuid not null,
 reason text not null,evidence_digest text not null check(evidence_digest ~ '^[a-f0-9]{64}$'),
 action text not null check(action in('hold','clear')),recorded_at timestamptz not null default clock_timestamp()
);
alter table private.retention_hold_events enable row level security;
revoke all on private.retention_hold_events from public,anon,authenticated,service_role,privacy_retention_backend;
revoke all on sequence private.retention_hold_events_id_seq from public,anon,authenticated,service_role,privacy_retention_backend;
create table private.retention_receipts (
 id bigint generated always as identity primary key,category text not null,object_id uuid not null,due_at timestamptz not null,
 outcome text not null check(outcome in('partial_redaction','blocked_immutable_evidence','blocked_external_auth','blocked_hold','blocked_active_case')),
 payload_digest text check(payload_digest ~ '^[a-f0-9]{64}$'),recorded_at timestamptz not null default clock_timestamp(),
 review_due_at timestamptz,policy_version text not null check(policy_version='beta-retention-v1')
);
create index retention_last_receipt on private.retention_receipts(category,object_id,recorded_at desc);
create index retention_holds_due on private.retention_holds(review_due_at) where cleared_at is null;
alter table private.retention_policy enable row level security;alter table private.retention_holds enable row level security;alter table private.retention_receipts enable row level security;
revoke all on private.retention_policy,private.retention_holds,private.retention_receipts from public,anon,authenticated,service_role,privacy_retention_backend;
revoke all on sequence private.retention_receipts_id_seq from public,anon,authenticated,service_role,privacy_retention_backend;
create function private.retention_receipt_immutable() returns trigger language plpgsql security definer set search_path='' as $$begin
 raise exception using errcode='42501',message='Retention evidence is immutable';end$$;
create trigger retention_hold_immutable before update or delete on private.retention_hold_events for each row execute function private.retention_receipt_immutable();
create trigger retention_receipt_immutable before update or delete on private.retention_receipts for each row execute function private.retention_receipt_immutable();
create function private.retention_owner() returns void language plpgsql security definer set search_path='' as $$begin
 if session_user<>'postgres' or current_setting('role')<>'none' or auth.uid() is not null then raise exception using errcode='42501';end if;
 perform private.lifecycle_gate();
end$$;
create function private.retention_policy_guard() returns trigger language plpgsql security definer set search_path='' as $$begin
 perform private.retention_owner();
 if tg_op<>'UPDATE' or old.approved_at is not null or new.approved_at is null
 or (to_jsonb(new)-array['approved_at','approval_id','review_due_at']) is distinct from (to_jsonb(old)-array['approved_at','approval_id','review_due_at'])
 then raise exception using errcode='42501',message='Policy approval cannot rewrite retention rules';end if;return new;
end$$;
create trigger retention_policy_guard before update or delete on private.retention_policy for each row execute function private.retention_policy_guard();
create function private.approve_retention_policy(p_digest text,p_approval uuid,p_confirmation text) returns void language plpgsql security definer set search_path='' as $$begin
 perform private.retention_owner();
 if p_approval is null or p_confirmation is distinct from 'owner-approved-retention-policy-v1'
 or p_digest is distinct from (select private.worker_hash(policy) from private.retention_policy where singleton)
 then raise exception using errcode='22023',message='Exact separately approved retention policy required';end if;
 update private.retention_policy set approved_at=clock_timestamp(),approval_id=p_approval,review_due_at=clock_timestamp()+interval '3 months' where singleton;
end$$;
create function private.set_retention_hold(p_category text,p_object uuid,p_reason text,p_evidence text,p_clear boolean default false) returns void
language plpgsql security definer set search_path='' as $$begin
 perform private.retention_owner();
 if p_category is null or p_category not in('unconfirmed_account','closed_conversation','matching_snapshot','resolved_report','completed_sanction','delivered_email')
 or p_object is null or p_reason is null or p_reason not in('active_safety_case','legal_claim','immutable_provenance','unverified_photo_erasure')
 or p_evidence is null or p_evidence !~ '^[a-f0-9]{64}$' or p_clear is null then raise exception using errcode='22023';end if;
 if p_clear then
 update private.retention_holds set cleared_at=clock_timestamp(),evidence_digest=p_evidence where category=p_category and object_id=p_object and cleared_at is null;
 else
 insert into private.retention_holds(category,object_id,reason,evidence_digest) values(p_category,p_object,p_reason,p_evidence)
 on conflict(category,object_id) do update set reason=excluded.reason,evidence_digest=excluded.evidence_digest,review_due_at=clock_timestamp()+interval '30 days',cleared_at=null;
 end if;
 insert into private.retention_hold_events(category,object_id,reason,evidence_digest,action) values(p_category,p_object,p_reason,p_evidence,case when p_clear then 'clear' else 'hold' end);
end$$;
create function private.retention_backend_guard() returns void language plpgsql security definer set search_path='' as $$begin
 if auth.uid() is not null then raise exception using errcode='42501';end if;
 if not(session_user='postgres' and current_setting('role')='none') then
 if session_user<>'beyuno_retention_login' or current_setting('role')<>'privacy_retention_backend'
 or not exists(select 1 from pg_roles where rolname=session_user and rolcanlogin and not rolinherit and not rolsuper and not rolcreatedb and not rolcreaterole and not rolreplication and not rolbypassrls)
 or not exists(select 1 from pg_auth_members m join pg_roles r on r.oid=m.roleid where m.member=(select oid from pg_roles where rolname=session_user)
 group by m.member having count(*)=1 and bool_and(r.rolname='privacy_retention_backend' and not m.admin_option and not m.inherit_option and m.set_option))
 or exists(select 1 from pg_auth_members where member=(select oid from pg_roles where rolname='privacy_retention_backend'))
 then raise exception using errcode='42501';end if;end if;
 perform private.lifecycle_gate();
end$$;
create function private.retention_due(p_limit integer default 25) returns table(category text,object_id uuid,due_at timestamptz)
language plpgsql security definer set search_path='' as $$begin
 perform private.retention_backend_guard();if p_limit is null or p_limit not between 1 and 50 then raise exception using errcode='22023';end if;
 return query select d.category,d.object_id,d.due_at from (
 select 'unconfirmed_account'::text as category,a.id as object_id,a.created_at+interval '7 days' as due_at from auth.users a
 where a.email_confirmed_at is null and a.deleted_at is null and not coalesce(a.is_anonymous,true)
 and not exists(select 1 from private.matching_shadow_scopes s where a.id=any(s.fixture_users))
 union all select 'closed_conversation',c.id,c.closed_at+interval '30 days' from private.conversations c where c.state='closed'
 and not exists(select 1 from private.matching_shadow_scopes s where c.user_low=any(s.fixture_users) or c.user_high=any(s.fixture_users))
 union all select 'matching_snapshot',r.id,coalesce((select max(m.resolved_at) from private.daily_matches m where m.round_id=r.id),r.published_at)+interval '30 days'
 from private.matching_rounds r where r.state='completed' and not exists(select 1 from private.matching_shadow_scopes s where s.round_id=r.id)
 and not exists(select 1 from private.daily_matches m join private.conversations c on c.id=m.conversation_id where m.round_id=r.id and (m.state in('prepared','open') or c.state<>'closed'))
 union all select 'resolved_report',r.id,r.resolved_at+interval '90 days' from private.safety_reports r where r.status='resolved' and not exists(select 1 from private.safety_sanctions s where s.report_id=r.id)
 and not exists(select 1 from private.matching_shadow_scopes s where r.reporter_id=any(s.fixture_users) or r.target_id=any(s.fixture_users))
 union all select 'completed_sanction',s.id,greatest(s.expires_at,(select max(a.reviewed_at) from private.safety_appeals a where a.sanction_id=s.id),r.resolved_at)+interval '180 days'
 from private.safety_sanctions s join private.safety_reports r on r.id=s.report_id where s.state in('expired','overturned') and s.expires_at is not null and r.status='resolved'
 and not exists(select 1 from private.matching_shadow_scopes f where s.user_id=any(f.fixture_users))
 union all select 'delivered_email',o.id,o.provider_accepted_at+interval '30 days' from private.safety_email_outbox o join private.safety_notices n on n.id=o.notice_id
 where o.state='delivered' and o.provider_accepted_at is not null and not o.provider_review_required and o.provider_last_uncertain_at is null
 and not exists(select 1 from private.matching_shadow_scopes f where n.user_id=any(f.fixture_users))
 ) d where d.due_at<=clock_timestamp() and not exists(select 1 from private.retention_receipts e where e.category=d.category and e.object_id=d.object_id
 and (e.outcome='partial_redaction' or e.review_due_at>clock_timestamp()))
 order by d.due_at,d.category,d.object_id limit p_limit;
end$$;
-- Only mutable duplicate payloads are redacted. No messages/snapshots/audits/receipts are rewritten.
create function private.run_bounded_retention(p_limit integer default 25) returns jsonb language plpgsql security definer set search_path='' as $$
declare j record;outcome_value text;digest_value text;cid uuid;uid uuid;report_id_value uuid;n integer:=0;redacted integer:=0;held integer:=0;begin
 perform private.retention_backend_guard();
 if not exists(select 1 from private.retention_policy where singleton and approved_at is not null) then raise exception using errcode='42501',message='Retention policy is not approved';end if;
 for j in select * from private.retention_due(p_limit) loop
 outcome_value:=null;digest_value:=null;cid:=null;uid:=null;report_id_value:=null;
 if exists(select 1 from private.retention_holds h where h.category=j.category and h.object_id=j.object_id and h.cleared_at is null) then outcome_value:='blocked_hold';
 elsif j.category='unconfirmed_account' then outcome_value:='blocked_external_auth';
 elsif j.category in('closed_conversation','matching_snapshot') then outcome_value:='blocked_immutable_evidence';
 elsif j.category in('resolved_report','completed_sanction') then
 if j.category='resolved_report' then report_id_value:=j.object_id;
 else select report_id,user_id into report_id_value,uid from private.safety_sanctions where id=j.object_id;end if;
 select conversation_id,target_id into cid,uid from private.safety_reports where id=report_id_value for update;
 if exists(select 1 from private.safety_reports r where (r.conversation_id=cid or r.target_id=uid) and r.status<>'resolved')
 or exists(select 1 from private.safety_sanctions s where s.user_id=uid and s.state='active')
 or exists(select 1 from private.safety_appeals a join private.safety_sanctions s on s.id=a.sanction_id where s.user_id=uid and a.state='pending')
 then outcome_value:='blocked_active_case';
 else
 digest_value:=private.worker_hash(jsonb_build_object('description',(select description from private.safety_reports where id=report_id_value),
 'explanation',(select explanation from private.safety_appeals where sanction_id=j.object_id)));
 update private.safety_reports set description='',revision=revision+1 where id=report_id_value;
 if j.category='completed_sanction' then update private.safety_appeals set explanation='[Redacted after approved retention period]',revision=revision+1 where sanction_id=j.object_id and state<>'pending';end if;
 outcome_value:='partial_redaction';
 end if;
 elsif j.category='delivered_email' then
 -- These rows already contain only identifiers/hash/fences, not email bodies.
 -- Never rewrite migration58's attempt binding or turn a terminal send into a fresh action.
 outcome_value:='blocked_immutable_evidence';
 end if;
 if outcome_value is null then raise exception 'RETENTION61_UNCLASSIFIED';end if;
 insert into private.retention_receipts(category,object_id,due_at,outcome,payload_digest,review_due_at,policy_version)
 values(j.category,j.object_id,j.due_at,outcome_value,digest_value,case when outcome_value like 'blocked_%' then clock_timestamp()+interval '30 days' else null end,'beta-retention-v1');
 n:=n+1;if outcome_value='partial_redaction' then redacted:=redacted+1;else held:=held+1;end if;
 end loop;
 return jsonb_build_object('processed',n,'mutable_payloads_redacted',redacted,'blocked_or_review_required',held,'physical_erasure_proven',false);
end$$;
revoke all on function private.retention_receipt_immutable(),private.retention_owner(),private.retention_policy_guard(),private.retention_backend_guard(),
 private.approve_retention_policy(text,uuid,text),private.set_retention_hold(text,uuid,text,text,boolean),private.retention_due(integer),private.run_bounded_retention(integer)
 from public,anon,authenticated,service_role,privacy_retention_backend;
grant execute on function private.retention_due(integer),private.run_bounded_retention(integer) to privacy_retention_backend;
commit;
