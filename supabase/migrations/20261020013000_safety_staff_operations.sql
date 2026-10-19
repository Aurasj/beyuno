-- Trusted owner offboarding and abandoned-case recovery. No browser elevation.
select pg_advisory_xact_lock(2101,1);
-- Auth restrictions may commit while a request waits: verify AFTER admission.
create or replace function private.safety_actor() returns uuid language plpgsql security definer set search_path='' as $$begin
 perform private.lifecycle_gate();return private.matching_verified_user();
end$$;
do $grant_check$ declare source text;anchor text:=$old$and not is_anonymous)$old$;begin
 select pg_get_functiondef('private.safety_grant_moderator(uuid,boolean)'::regprocedure) into source;
 if position(anchor in source)=0 then raise exception using errcode='22023',message='Unexpected staff grant contract';end if;
 execute replace(source,anchor,$new$and not is_anonymous and (banned_until is null or banned_until<=clock_timestamp()))$new$);
end $grant_check$;
-- A resolved report is not a permanent warrant to read future message pages.
-- Further context requires an actual pending appeal, with another audited read.
do $context$ declare source text;old_check text:=$check$r.assigned_to is distinct from u and not exists$check$;begin
 select pg_get_functiondef('public.get_moderation_context(uuid,text,uuid)'::regprocedure) into source;
 if position(old_check in source)=0 then raise exception using errcode='22023',message='Unexpected context contract';end if;
 execute replace(source,old_check,$new$(r.status<>'review' or r.assigned_to is distinct from u) and not exists$new$);
end $context$;
alter table private.safety_audit drop constraint safety_audit_action_check;
alter table private.safety_audit add constraint safety_audit_action_check check(action in('report','claim','context','decision','appeal','appeal_decision','reconsider','expiry','moderator_grant','moderator_revoke','reassign'));
create function private.safety_revoke_moderator(u uuid,reason text) returns void language plpgsql security definer set search_path='' as $$begin
 perform private.beta_owner();perform private.lifecycle_gate();reason:=private.safety_text(reason,20);
 if not exists(select 1 from private.safety_moderators where user_id=u) then raise exception using errcode='42501';end if;
 update private.safety_moderators set active=false where user_id=u and active;
 if found then insert into private.safety_audit(subject_id,action,note) values(u,'moderator_revoke',reason);end if;
end$$;
create function private.safety_reassign_report(rid uuid,u uuid,expected bigint,reason text) returns void language plpgsql security definer set search_path='' as $$
declare r private.safety_reports;begin
 perform private.beta_owner();perform private.lifecycle_gate();reason:=private.safety_text(reason,20);
 select * into r from private.safety_reports where id=rid for update;
 if r.id is null or r.status='resolved' or r.revision is distinct from expected then raise exception using errcode='40001';end if;
 if u in(r.reporter_id,r.target_id) or not exists(select 1 from private.safety_moderators m join auth.users a on a.id=m.user_id join private.matching_account_state z on z.user_id=m.user_id
 where m.user_id=u and m.active and not private.safety_restricted(u) and a.email_confirmed_at is not null and a.deleted_at is null and not a.is_anonymous
 and (a.banned_until is null or a.banned_until<=clock_timestamp()) and z.suspended_at is null and z.deleting_at is null and not z.safety_excluded) then raise exception using errcode='42501';end if;
 update private.safety_reports set assigned_to=u,status='review',revision=revision+1 where id=rid;
 insert into private.safety_audit(subject_id,report_id,action,note) values(u,rid,'reassign',reason);
end$$;
revoke all on function private.safety_revoke_moderator(uuid,text),private.safety_reassign_report(uuid,uuid,bigint,text)
 from public,anon,authenticated,service_role,matching_shadow_worker,matching_contract_worker,photo_storage_backend,safety_email_backend;
