-- Phase 3.1.1. Derived progress only; no personal-field mapping or disclosure.
select pg_advisory_xact_lock(2101,1);

create function public.get_conversation_reveal_progress(p_conversation uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 u uuid:=private.matching_verified_user(); m private.daily_matches;
 own_count bigint; peer_count bigint; total_count bigint;
 unlocked integer:=0; i integer; required_total integer; required_each integer;
 milestones jsonb:='[]'::jsonb; next_progress jsonb:=null;
begin
 perform private.lifecycle_gate();
 m:=private.messaging_authorize(p_conversation,u);
 -- Policy v1: each distinct immutable persisted message satisfying the existing
 -- text contract counts once. The PK prevents duplicate rows; nonce replay does
 -- not insert. No body deduplication, length scoring, browser counters or clocks.
 select count(*) filter(where sender_id=u),count(*) filter(where sender_id<>u)
 into own_count,peer_count
 from private.messages
 where conversation_id=m.conversation_id and sender_id in(m.user_low,m.user_high)
 and private.messaging_text_valid(body);
 -- Clock sample AFTER authorization locks and aggregation. The gate serializes
 -- messages, finalization, Block and safety mutations with this snapshot.
 perform private.messaging_admission_time(m);
 total_count:=own_count+peer_count;
 for i in 1..4 loop
  required_total:=i*5; required_each:=i*2;
  if total_count>=required_total and own_count>=required_each and peer_count>=required_each then unlocked:=i;end if;
  milestones:=milestones||jsonb_build_array(jsonb_build_object(
   'level',i,'total_required',required_total,'each_required',required_each,
   'unlocked',total_count>=required_total and own_count>=required_each and peer_count>=required_each));
 end loop;
 if unlocked<4 then
  next_progress:=jsonb_build_object('level',unlocked+1,
   'total_remaining',greatest(0,(unlocked+1)*5-total_count),
   'self_remaining',greatest(0,(unlocked+1)*2-own_count),
   'other_remaining',greatest(0,(unlocked+1)*2-peer_count));
 end if;
 return jsonb_build_object('policy_version','persisted-valid-message-v1','authorized',true,
  'qualifying_messages',jsonb_build_object('total',total_count,'self',own_count,'other',peer_count),
  'unlocked_level',unlocked,'next_level',next_progress,'milestones',milestones);
end$$;

-- Deliberately deny ALL personal disclosure, even at level 4. Future field
-- mappings/consent require an approved forward migration and fresh authorization.
create function public.get_conversation_disclosure(p_conversation uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare progress jsonb;begin
 progress:=public.get_conversation_reveal_progress(p_conversation);
 return jsonb_build_object('authorized',true,'unlocked_level',progress->'unlocked_level',
  'disclosure_enabled',false,'fields','{}'::jsonb,'photo_access',false);
end$$;

revoke all on function public.get_conversation_reveal_progress(uuid),public.get_conversation_disclosure(uuid)
 from public,anon,authenticated,service_role,matching_shadow_worker;
grant execute on function public.get_conversation_reveal_progress(uuid),public.get_conversation_disclosure(uuid) to authenticated;
