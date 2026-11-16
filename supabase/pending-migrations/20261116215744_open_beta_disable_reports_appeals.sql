revoke execute on function public.submit_safety_report(uuid,text,text,uuid) from public,anon,authenticated;
revoke execute on function public.submit_safety_appeal(uuid,text,uuid) from public,anon,authenticated;
revoke execute on function public.get_moderation_queue(uuid) from public,anon,authenticated;
revoke execute on function public.get_moderation_context(uuid,text,uuid) from public,anon,authenticated;
revoke execute on function public.claim_moderation_report(uuid,bigint,uuid) from public,anon,authenticated;
revoke execute on function public.decide_moderation_report(uuid,bigint,text,text,boolean,uuid) from public,anon,authenticated;
revoke execute on function public.review_safety_appeal(uuid,bigint,text,text,text,boolean,uuid,boolean) from public,anon,authenticated;