-- Application revision/grant conflicts are HTTP 409, not database serialization failures.
-- Forward-only correction: all authorization, comparisons, locks and receipts unchanged.
select pg_advisory_xact_lock(2101,1);
create or replace function public.set_my_profile_interests(p_ids text[],p_expected_revision bigint) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=private.matching_verified_user(); prior private.profile_interests; canonical text[];
begin
 perform private.lifecycle_gate();
 if not private.profile_interests_valid(p_ids) or p_expected_revision is null or p_expected_revision<0 then
  raise exception using errcode='22023',message='Choose up to eight unique catalog interests.';
 end if;
 select coalesce(array_agg(id order by id),'{}'::text[]) into canonical from unnest(p_ids) id;
 select * into prior from private.profile_interests where user_id=u for update;
 if coalesce(prior.revision,0)<>p_expected_revision then
  if prior.revision=p_expected_revision+1 and prior.selected_ids=canonical then return public.get_my_profile_interests();end if;
  raise exception using errcode='PT409',message='Interests changed. Reload before saving.';
 end if;
 if prior.selected_ids is distinct from canonical then
  insert into private.profile_interests(user_id,selected_ids,revision) values(u,canonical,1)
  on conflict(user_id) do update set selected_ids=excluded.selected_ids;
 end if;
 return public.get_my_profile_interests();
end$$;
create or replace function public.enroll_profile_disclosure(p_notice_version text,p_notice_token uuid,p_expected_revision bigint,p_request_id uuid,p_confirm boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=private.matching_verified_user();n private.disclosure_notice_sessions;prior private.profile_disclosure_enrollments;
 receipt private.disclosure_enrollment_receipts;h text;outcome jsonb;
begin
 perform private.lifecycle_gate();
 if p_notice_version is distinct from private.disclosure_notice_version() or p_confirm is distinct from true
 or p_notice_token is null or p_request_id is null or p_expected_revision is null or p_expected_revision<0 then
  raise exception using errcode='22023',message='Review the current notice and affirm your choice.';
 end if;
 h:=private.worker_hash(jsonb_build_array(p_notice_version,p_notice_token,p_expected_revision,p_confirm));
 select * into receipt from private.disclosure_enrollment_receipts where user_id=u and request_id=p_request_id;
 if found then
  if receipt.request_hash<>h then raise exception using errcode='22023',message='Request ID conflict.';end if;
  return receipt.outcome; -- Original receipt NEVER performs a second enrollment.
 end if;
 select * into prior from private.profile_disclosure_enrollments where user_id=u for update;
 select * into n from private.disclosure_notice_sessions where id=p_notice_token for update;
 if coalesce(prior.revision,0)<>p_expected_revision or n.user_id is distinct from u or n.used_at is not null
 or n.enrollment_revision<>p_expected_revision or n.expires_at<=clock_timestamp() or private.profile_disclosure_active(u) then
  raise exception using errcode='PT409',message='Enrollment changed. Review the current notice again.';
 end if;
 if prior.user_id is null then
  insert into private.profile_disclosure_enrollments(user_id,policy_version,fixture_round,accepted_at,revision,origin,notice_version,preview_digest,notice_session_id)
  values(u,'automatic-profile-disclosure-v1',null,clock_timestamp(),1,'informed_self',p_notice_version,n.preview_digest,n.id);
 else
  update private.profile_disclosure_enrollments set fixture_round=null,accepted_at=clock_timestamp(),revoked_at=null,origin='informed_self',
  notice_version=p_notice_version,preview_digest=n.preview_digest,notice_session_id=n.id where user_id=u;
 end if;
 update private.disclosure_notice_sessions set used_at=clock_timestamp() where id=n.id;
 outcome:=public.get_my_profile_disclosure_enrollment();
 insert into private.disclosure_enrollment_receipts(user_id,request_id,request_hash,outcome) values(u,p_request_id,h,outcome);
 return outcome;
end$$;
