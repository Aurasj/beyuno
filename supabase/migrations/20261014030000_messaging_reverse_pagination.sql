-- Phase 3.0.2: bounded history reads only. Original 3-argument RPC unchanged.
select pg_advisory_xact_lock(2101,1);
create function public.list_messages(p_conversation uuid,p_cursor uuid,p_limit integer,p_direction text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=private.matching_verified_user();m private.daily_matches;before_sequence bigint;
 items jsonb;next_id uuid;has_more boolean;begin
 if p_direction='newer' then return public.list_messages(p_conversation,p_cursor,p_limit);end if;
 perform private.lifecycle_gate();m:=private.messaging_authorize(p_conversation,u);
 if p_direction is distinct from 'older' or p_limit is null or p_limit<1 or p_limit>100 then
  raise exception using errcode='22023',message='Invalid message page.';
 end if;
 if p_cursor is not null then
  select sequence into before_sequence from private.messages where id=p_cursor and conversation_id=p_conversation;
  if before_sequence is null then raise exception using errcode='22023',message='Invalid message cursor.';end if;
 end if;
 perform private.messaging_admission_time(m);
 select count(*)>p_limit into has_more from
 (select 1 from private.messages where conversation_id=p_conversation and (before_sequence is null or sequence<before_sequence) order by sequence desc limit p_limit+1) page;
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'body',body,'created_at',created_at,'sender',case when sender_id=u then 'self' else 'other' end) order by sequence),'[]'),
 (array_agg(id order by sequence))[1] into items,next_id from
 (select * from private.messages where conversation_id=p_conversation and (before_sequence is null or sequence<before_sequence) order by sequence desc limit p_limit) page;
 return jsonb_build_object('messages',items,'next_cursor',case when has_more then next_id else null end);
end$$;
revoke all on function public.list_messages(uuid,uuid,integer,text) from public,anon,authenticated,service_role,matching_shadow_worker;
grant execute on function public.list_messages(uuid,uuid,integer,text) to authenticated;
