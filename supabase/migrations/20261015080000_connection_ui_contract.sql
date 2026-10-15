-- Phase 3.2. Conversation-scoped adapters; NO alternate decision state machine.
select pg_advisory_xact_lock(2101,1);
create function public.get_conversation_decision(p_conversation uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=private.matching_verified_user();m private.daily_matches;c private.conversations;v jsonb;begin
 perform private.lifecycle_gate();m:=private.messaging_authorize(p_conversation,u);
 select * into c from private.conversations where id=p_conversation;
 if c.kind='connection' then return jsonb_build_object('kind','connection','choice',null,'revision',0);end if;
 v:=public.get_my_match_vote(m.id);
 perform private.messaging_admission_time(m);
 return jsonb_build_object('kind','temporary','choice',v->'choice','revision',v->'revision');
end$$;
create function public.set_conversation_decision(p_conversation uuid,p_choice text,p_expected_revision bigint,p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=private.matching_verified_user();mid uuid;begin
 perform private.lifecycle_gate();
 -- Immutable membership lookup preserves own durable receipt retry AFTER closure.
 -- Fresh admission/deadline/revision checks remain in the existing vote RPC.
 select m.id into mid from private.daily_matches m join private.conversations c on c.id=m.conversation_id
 where c.id=p_conversation and u in(c.user_low,c.user_high);
 if mid is null then raise exception using errcode='42501',message='Relationship unavailable.';end if;
 if not exists(select 1 from private.lifecycle_receipts where actor_id=u and operation='vote' and request_id=p_request_id) then
  perform private.messaging_authorize(p_conversation,u);
 end if;
 return public.set_match_vote(mid,p_choice,p_expected_revision,p_request_id);
end$$;
create function public.end_conversation_connection(p_conversation uuid,p_confirm boolean,p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=private.matching_verified_user();cn uuid;begin
 perform private.lifecycle_gate();
 select n.id into cn from private.connections n join private.conversations c on c.id=n.conversation_id
 where c.id=p_conversation and u in(c.user_low,c.user_high);
 if cn is null then raise exception using errcode='42501',message='Relationship unavailable.';end if;
 if not exists(select 1 from private.lifecycle_receipts where actor_id=u and operation='end_connection' and request_id=p_request_id) then
  perform private.messaging_authorize(p_conversation,u);
 end if;
 return public.end_connection(cn,p_confirm,p_request_id);
end$$;
create function public.list_my_connections(p_cursor uuid default null,p_limit integer default 20) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=private.matching_verified_user();c private.connections;m private.daily_matches;
 items jsonb:='[]';last_id uuid;more boolean:=false;begin
 perform private.lifecycle_gate();
 if p_limit is null or p_limit<1 or p_limit>50 then raise exception using errcode='22023',message='Invalid page.';end if;
 -- Only opaque conversation navigation IDs. No identity/profile/vote projection.
 for c in select * from private.connections where state='active' and u in(user_low,user_high)
 and (p_cursor is null or conversation_id>p_cursor) order by conversation_id loop
  begin m:=private.messaging_authorize(c.conversation_id,u);
   perform private.messaging_admission_time(m);
  exception when insufficient_privilege then continue;end;
  if jsonb_array_length(items)=p_limit then more:=true;exit;end if;
  items:=items||jsonb_build_array(jsonb_build_object('conversation_id',c.conversation_id));last_id:=c.conversation_id;
 end loop;
 return jsonb_build_object('conversations',items,'next_cursor',case when more then last_id end);
end$$;
revoke all on function public.get_conversation_decision(uuid),public.set_conversation_decision(uuid,text,bigint,uuid),
 public.end_conversation_connection(uuid,boolean,uuid),public.list_my_connections(uuid,integer)
 from public,anon,authenticated,service_role,matching_shadow_worker,photo_storage_backend;
grant execute on function public.get_conversation_decision(uuid),public.set_conversation_decision(uuid,text,bigint,uuid),
 public.end_conversation_connection(uuid,boolean,uuid),public.list_my_connections(uuid,integer) to authenticated;
