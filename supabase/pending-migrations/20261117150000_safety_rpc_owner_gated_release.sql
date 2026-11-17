-- Candidate only: restore the reviewed member/moderator safety RPC surface.
-- Must remain in pending-migrations until the owner account exists and is the
-- single active, eligible moderator. Never grant these RPCs to anon/public.
do $$
declare active_count integer; eligible_count integer;
begin
 select count(*) into active_count
 from private.safety_moderators
 where active;

 select count(*) into eligible_count
 from private.safety_moderators m
 join auth.users a on a.id=m.user_id
 join private.matching_account_state z on z.user_id=m.user_id
 where m.active
   and a.email_confirmed_at is not null
   and a.deleted_at is null
   and not a.is_anonymous
   and (a.banned_until is null or a.banned_until<=clock_timestamp())
   and z.suspended_at is null
   and z.deleting_at is null
   and not z.safety_excluded
   and not private.safety_restricted(m.user_id);

 if active_count<>1 or eligible_count<>1 then
   raise exception using errcode='42501',
     message='Safety RPC release requires exactly one active, eligible owner moderator.';
 end if;
end
$$;

-- These SECURITY DEFINER routines retain their internal verified-Auth and
-- moderator checks. This restores authenticated-only invocation, not table access.
revoke all on function public.submit_safety_report(uuid,text,text,uuid) from public,anon,service_role;
revoke all on function public.submit_safety_appeal(uuid,text,uuid) from public,anon,service_role;
revoke all on function public.get_moderation_queue(uuid) from public,anon,service_role;
revoke all on function public.get_moderation_context(uuid,text,uuid) from public,anon,service_role;
revoke all on function public.claim_moderation_report(uuid,bigint,uuid) from public,anon,service_role;
revoke all on function public.decide_moderation_report(uuid,bigint,text,text,boolean,uuid) from public,anon,service_role;
revoke all on function public.review_safety_appeal(uuid,bigint,text,text,text,boolean,uuid,boolean) from public,anon,service_role;

grant execute on function public.submit_safety_report(uuid,text,text,uuid) to authenticated;
grant execute on function public.submit_safety_appeal(uuid,text,uuid) to authenticated;
grant execute on function public.get_moderation_queue(uuid) to authenticated;
grant execute on function public.get_moderation_context(uuid,text,uuid) to authenticated;
grant execute on function public.claim_moderation_report(uuid,bigint,uuid) to authenticated;
grant execute on function public.decide_moderation_report(uuid,bigint,text,text,boolean,uuid) to authenticated;
grant execute on function public.review_safety_appeal(uuid,bigint,text,text,text,boolean,uuid,boolean) to authenticated;
