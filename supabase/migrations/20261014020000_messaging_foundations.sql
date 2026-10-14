-- Phase 3.0.1. Forward-only, registered synthetic conversations only.
-- Does not change publication, deadlines, safety, votes or existing accounts.
select pg_advisory_xact_lock(2101,1);

create function private.messaging_text_valid(value text) returns boolean
language sql immutable set search_path='' as $$
 select value is not null and char_length(value) between 1 and 4000 and octet_length(value)<=16000
 and value !~ U&'^[\0009-\000D\0020\0085\00A0\1680\2000-\200F\2028\2029\202F\205F\2060\3000\FEFF]*$'
 and value !~ U&'[\0001-\0008\000B\000C\000E-\001F\007F-\009F]'
$$;

create table private.conversation_message_counters (
 conversation_id uuid primary key references private.conversations(id) on delete restrict,
 last_sequence bigint not null default 0 check(last_sequence>=0)
);
create table private.messages (
 id uuid primary key default gen_random_uuid(),
 conversation_id uuid not null references private.conversations(id) on delete restrict,
 sender_id uuid not null references auth.users(id) on delete restrict,
 sequence bigint not null check(sequence>0),
 body text not null check(private.messaging_text_valid(body)),
 created_at timestamptz not null,
 client_request_id uuid not null,
 unique(conversation_id,sequence),
 unique(conversation_id,sender_id,client_request_id)
);
alter table private.messages enable row level security;
alter table private.conversation_message_counters enable row level security;
revoke all on private.messages,private.conversation_message_counters from public,anon,authenticated,service_role,matching_shadow_worker;

create function private.messaging_record_guard() returns trigger
language plpgsql security definer set search_path='' as $$begin
 if tg_op<>'INSERT' then
  raise exception using errcode='42501',message='Messages are immutable.';
 end if;
 if not exists(select 1 from private.conversations c where c.id=new.conversation_id and new.sender_id in(c.user_low,c.user_high)) then
  raise exception using errcode='23514',message='Invalid message membership.';
 end if;
 return new;
end$$;
create trigger messaging_record_guard before insert or update or delete on private.messages
for each row execute function private.messaging_record_guard();

-- lifecycle_authorize retains the old privileged lifecycle fixture fallback.
-- Messaging deliberately requires the managed whole-round release and registry.
create function private.messaging_authorize(cid uuid,u uuid) returns private.daily_matches
language plpgsql security definer set search_path='' as $$
declare m private.daily_matches;begin
 m:=private.lifecycle_authorize(cid,u);
 if not exists(select 1 from private.synthetic_publications p join private.matching_shadow_scopes s on s.round_id=p.round_id
  where p.round_id=m.round_id and p.release_id=m.release_id and p.state='activated'
  and m.user_low=any(s.fixture_users) and m.user_high=any(s.fixture_users)) then
  raise exception using errcode='42501',message='Relationship unavailable.';
 end if;
 perform private.synthetic_publication_provenance(m.round_id);
 return m;
end$$;

-- Sample again AFTER subordinate locks. All mandatory mutations serialize on
-- the same exclusive gate. A admitted < E may commit > E; finalization waits.
create function private.messaging_admission_time(m private.daily_matches) returns timestamptz
language plpgsql security definer set search_path='' as $$
declare t timestamptz;begin
 t:=private.lifecycle_effective_now(m.id);
 if t<m.published_at or not private.lifecycle_pair_safe(m.user_low,m.user_high)
 or exists(select 1 from private.conversations c where c.id=m.conversation_id and
  (c.state<>'active' or (c.kind='temporary' and (m.state<>'open' or t>=m.expires_at)))) then
  raise exception using errcode='42501',message='Relationship unavailable.';
 end if;
 return t;
end$$;

create function public.send_message(p_conversation uuid,p_body text,p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=private.matching_verified_user();m private.daily_matches;existing private.messages;
 seq bigint;t timestamptz;result private.messages;begin
 perform private.lifecycle_gate();m:=private.messaging_authorize(p_conversation,u);
 if p_request_id is null or not private.messaging_text_valid(p_body) then
  raise exception using errcode='22023',message='Invalid message or request.';
 end if;
 select * into existing from private.messages where conversation_id=p_conversation and sender_id=u and client_request_id=p_request_id for update;
 if existing.id is not null then
  t:=private.messaging_admission_time(m);
  if existing.body is distinct from p_body then
   raise exception using errcode='22023',message='Request conflicts with an earlier message.';
  end if;
  return jsonb_build_object('id',existing.id,'created_at',existing.created_at,'sender','self');
 end if;
 insert into private.conversation_message_counters(conversation_id) values(p_conversation) on conflict do nothing;
 select last_sequence into seq from private.conversation_message_counters where conversation_id=p_conversation for update;
 t:=private.messaging_admission_time(m);
 update private.conversation_message_counters set last_sequence=seq+1 where conversation_id=p_conversation;
 insert into private.messages(conversation_id,sender_id,sequence,body,created_at,client_request_id)
 values(p_conversation,u,seq+1,p_body,t,p_request_id) returning * into result;
 return jsonb_build_object('id',result.id,'created_at',result.created_at,'sender','self');
end$$;

create function public.list_messages(p_conversation uuid,p_cursor uuid default null,p_limit integer default 50) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=private.matching_verified_user();m private.daily_matches;after_sequence bigint:=0;
 items jsonb;next_id uuid;has_more boolean;begin
 perform private.lifecycle_gate();m:=private.messaging_authorize(p_conversation,u);
 if p_limit is null or p_limit<1 or p_limit>100 then raise exception using errcode='22023',message='Invalid message page.';end if;
 if p_cursor is not null then
  select sequence into after_sequence from private.messages where id=p_cursor and conversation_id=p_conversation;
  if after_sequence is null then raise exception using errcode='22023',message='Invalid message cursor.';end if;
 end if;
 perform private.messaging_admission_time(m);
 select count(*)>p_limit into has_more from
 (select 1 from private.messages where conversation_id=p_conversation and sequence>after_sequence order by sequence limit p_limit+1) page;
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'body',body,'created_at',created_at,'sender',case when sender_id=u then 'self' else 'other' end) order by sequence),'[]'),
 (array_agg(id order by sequence desc))[1] into items,next_id from
 (select * from private.messages where conversation_id=p_conversation and sequence>after_sequence order by sequence limit p_limit) page;
 return jsonb_build_object('messages',items,'next_cursor',case when has_more then next_id else null end);
end$$;

-- Exact registered test teardown, NEVER an administrative or browser API.
-- Trigger suspension is transaction-local DDL under ACCESS EXCLUSIVE table lock,
-- restored before commit (also restored automatically on rollback).
create function private.messaging_cleanup_fixture(rid uuid) returns void
language plpgsql security definer set search_path='' as $$
declare users uuid[];begin
 if session_user<>'postgres' or current_setting('role',true)<>'none' then
  raise exception using errcode='42501',message='Trusted local fixture owner required.';
 end if;
 perform private.lifecycle_gate();
 select fixture_users into users from private.matching_shadow_scopes where round_id=rid for update;
 if users is null then raise exception using errcode='42501',message='Registered fixture required.';end if;
 -- Older regression fixtures have no messages and need no publication registry.
 if not exists(select 1 from private.conversation_message_counters x join private.conversations c on c.id=x.conversation_id where c.user_low=any(users) or c.user_high=any(users))
 and not exists(select 1 from private.messages x join private.conversations c on c.id=x.conversation_id where c.user_low=any(users) or c.user_high=any(users)) then return;end if;
 perform private.synthetic_publication_provenance(rid);
 if exists(select 1 from private.conversations c where (c.user_low=any(users) or c.user_high=any(users)) and not(c.user_low=any(users) and c.user_high=any(users))) then
  raise exception using errcode='42501',message='Mixed fixture scope denied.';
 end if;
 alter table private.messages disable trigger messaging_record_guard;
 delete from private.messages x using private.conversations c where x.conversation_id=c.id and c.user_low=any(users) and c.user_high=any(users);
 alter table private.messages enable trigger messaging_record_guard;
 delete from private.conversation_message_counters x using private.conversations c where x.conversation_id=c.id and c.user_low=any(users) and c.user_high=any(users);
end$$;

revoke all on function private.messaging_text_valid(text),private.messaging_record_guard(),
 private.messaging_authorize(uuid,uuid),private.messaging_admission_time(private.daily_matches),
 private.messaging_cleanup_fixture(uuid) from public,anon,authenticated,service_role,matching_shadow_worker;
revoke all on function public.send_message(uuid,text,uuid),public.list_messages(uuid,uuid,integer)
 from public,anon,authenticated,service_role,matching_shadow_worker;
grant execute on function public.send_message(uuid,text,uuid),public.list_messages(uuid,uuid,integer) to authenticated;
