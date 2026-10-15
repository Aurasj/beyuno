-- Forward-only correction: delayed approval must not approve unobserved new assets.
select pg_advisory_xact_lock(2101,1);
-- This feature has not been owner-accepted or used by existing accounts.
-- Never silently change the replay contract for pre-existing approval evidence.
do $$begin
 if exists(select 1 from private.conversation_photo_approvals) or exists(select 1 from private.photo_approval_receipts) then
  raise exception using errcode='42501',message='Existing photo approval evidence requires a reviewed upgrade.';
 end if;
end$$;
create or replace function public.get_conversation_photo_approval(p_conversation uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=private.matching_verified_user();result jsonb;begin
 result:=private.photo_reveal_state(p_conversation,u);
 return result||jsonb_build_object('version',private.photo_approval_version(p_conversation,u));
end$$;
create function public.set_conversation_photo_approval(p_conversation uuid,p_approve boolean,p_expected_revision bigint,p_request_id uuid,p_version text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=private.matching_verified_user();m private.daily_matches;a private.conversation_photo_approvals;
 r private.photo_approval_receipts;h text;result jsonb;t timestamptz;begin
 perform private.lifecycle_gate();
 if p_conversation is null or p_approve is null or p_expected_revision is null or p_expected_revision<0 or p_request_id is null
 or p_version is null or p_version !~ '^[a-f0-9]{64}$' then
  raise exception using errcode='22023',message='Invalid approval request.';end if;
 h:=private.worker_hash(jsonb_build_array(p_conversation,p_approve,p_expected_revision,p_version));
 select * into r from private.photo_approval_receipts where user_id=u and request_id=p_request_id;
 if found then
  if r.request_hash<>h then raise exception using errcode='22023',message='Request conflict.';end if;
  return r.outcome; -- Historical acknowledgment, never a current authorization.
 end if;
 m:=private.messaging_authorize(p_conversation,u);
 select * into a from private.conversation_photo_approvals where conversation_id=p_conversation and user_id=u for update;
 if coalesce(a.revision,0)<>p_expected_revision then raise exception using errcode='PT409',message='Approval changed.';end if;
 -- Withdrawal always narrows access, even if the gallery changed meanwhile.
 if p_approve and (p_version is distinct from private.photo_approval_version(p_conversation,u)) then
  raise exception using errcode='PT409',message='Photo sharing changed. Review before approving.';end if;
 if p_approve and not private.photo_reveal_eligible(p_conversation,u) then raise exception using errcode='42501',message='Relationship unavailable.';end if;
 t:=private.messaging_admission_time(m);
 insert into private.conversation_photo_approvals values(p_conversation,u,coalesce(a.revision,0)+1,p_approve,private.photo_approval_version(p_conversation,u),t)
 on conflict(conversation_id,user_id) do update set revision=excluded.revision,approved=excluded.approved,version_digest=excluded.version_digest,accepted_at=excluded.accepted_at;
 result:=jsonb_build_object('revision',coalesce(a.revision,0)+1,'approved',p_approve);
 insert into private.photo_approval_receipts values(u,p_request_id,h,result);
 return result;
end$$;
-- The unfenced overload remains historical code, inaccessible to ALL API roles.
revoke all on function public.set_conversation_photo_approval(uuid,boolean,bigint,uuid) from public,anon,authenticated,service_role,matching_shadow_worker,photo_storage_backend;
revoke all on function public.set_conversation_photo_approval(uuid,boolean,bigint,uuid,text) from public,anon,authenticated,service_role,matching_shadow_worker,photo_storage_backend;
grant execute on function public.set_conversation_photo_approval(uuid,boolean,bigint,uuid,text) to authenticated;
