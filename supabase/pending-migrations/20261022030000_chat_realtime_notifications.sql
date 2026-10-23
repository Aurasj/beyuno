-- Pending only. No message-table grants, row backfill, publication activation or
-- matching/disclosure/photo policy changes. Realtime v2.143.4 tenant prerequisites
-- must be verified before separately authorized installation.
begin;
set local lock_timeout='5s';
set local statement_timeout='15s';
select pg_advisory_xact_lock(2101,1);
do $prerequisites$ begin
 if current_user<>'postgres' or session_user<>'postgres' or current_setting('role')<>'none'
 or to_regprocedure('realtime.send(jsonb,text,text,boolean)') is null
 or to_regprocedure('private.privacy_available(uuid)') is null
 or private.disclosure_notice_version()<>'profile-disclosure-notice-v2'
 or not coalesce((select relrowsecurity from pg_class where oid=to_regclass('realtime.messages')),false)
 or not has_table_privilege('authenticated','realtime.messages','SELECT')
 or not has_function_privilege('postgres','realtime.send(jsonb,text,text,boolean)','EXECUTE')
 or not has_table_privilege('postgres','realtime.messages','INSERT') then
  raise exception using errcode='42501',message='Chat notification prerequisites not verified.';
 end if;
end $prerequisites$;

-- Read-only counterpart of messaging_authorize + messaging_admission_time.
-- Never invokes lifecycle_authorize/admit: those acquire locks and can activate
-- a scheduled round. No RLS evaluation can activate or modify a relationship.
create function private.chat_notification_eligible(cid uuid,u uuid,sid uuid) returns boolean
language plpgsql volatile security definer set search_path='' as $$
declare c private.conversations;m private.daily_matches;t timestamptz;begin
 if not exists(select 1 from auth.sessions s where s.id=sid and s.user_id=u
  and (s.not_after is null or s.not_after>clock_timestamp())) or not private.privacy_available(u) then return false;end if;
 select * into c from private.conversations where id=cid;
 select * into m from private.daily_matches where conversation_id=cid;
 if c.id is null or m.id is null or u not in(c.user_low,c.user_high) or c.state<>'active'
 or m.release_id is null or m.published_at is null or not private.lifecycle_pair_safe(c.user_low,c.user_high)
 or not private.privacy_available(c.user_low) or not private.privacy_available(c.user_high) then return false;end if;
 t:=private.lifecycle_effective_now(m.id);
 if t is null or t<m.published_at or (c.kind='temporary' and (m.state<>'open' or t>=m.expires_at))
 or (c.kind='connection' and not exists(select 1 from private.connections where conversation_id=cid and state='active')) then return false;end if;
 if private.operational_origin(m.release_id) then
  perform private.operational_member(cid);
 else
  if not exists(select 1 from private.synthetic_publications p join private.matching_shadow_scopes s on s.round_id=p.round_id
   where p.round_id=m.round_id and p.release_id=m.release_id and p.state='activated'
   and m.user_low=any(s.fixture_users) and m.user_high=any(s.fixture_users)) then return false;end if;
  perform private.synthetic_publication_provenance(m.round_id);
 end if;
 return true;
exception when others then return false; -- Unknown authority never emits a hint.
end$$;

-- Topic: beyuno:chat:<conversation UUID>:<recipient UUID>:<Auth-session UUID>.
-- UUIDs here are routing selectors, not capabilities. Match verified JWT claims
-- and independently inspect current session/account/relationship state.
create function private.chat_notification_receive(topic text) returns boolean
language plpgsql volatile security definer set search_path='' as $$
declare parts text[];cid uuid;u uuid;sid uuid;begin
 if topic !~ '^beyuno:chat:[0-9a-f-]{36}:[0-9a-f-]{36}:[0-9a-f-]{36}$'
 or auth.role() is distinct from 'authenticated' then return false;end if;
 parts:=string_to_array(topic,':');cid:=parts[3]::uuid;u:=parts[4]::uuid;sid:=parts[5]::uuid;
 if u is distinct from auth.uid() or sid is distinct from nullif(auth.jwt()->>'session_id','')::uuid then return false;end if;
 return private.chat_notification_eligible(cid,u,sid);
exception when others then return false;
end$$;
revoke all on function private.chat_notification_eligible(uuid,uuid,uuid),private.chat_notification_receive(text)
 from public,anon,authenticated,service_role;
grant execute on function private.chat_notification_receive(text) to authenticated;

-- Native Realtime authorization probes omit `private` (default false). Check
-- the topic/claims/extension here; private channel routing is enforced by the
-- server's realtime.send(...,true) and the client's private subscription.
-- Restrictive policies prevent an unrelated permissive policy from opening this
-- namespace. No browser publishing or Presence, even on previously joined topics.
create policy chat_notification_receive on realtime.messages for select to authenticated
 using(extension='broadcast' and private.chat_notification_receive(topic));
create policy chat_notification_read_fence on realtime.messages as restrictive for select to authenticated
 using(topic not like 'beyuno:chat:%' or (extension='broadcast' and private.chat_notification_receive(topic)));
create policy chat_notification_anon_read_fence on realtime.messages as restrictive for select to anon
 using(topic not like 'beyuno:chat:%');
create policy chat_notification_write_fence on realtime.messages as restrictive for insert to anon,authenticated
 with check(topic not like 'beyuno:chat:%');
create policy chat_notification_update_fence on realtime.messages as restrictive for update to anon,authenticated
 using(topic not like 'beyuno:chat:%') with check(topic not like 'beyuno:chat:%');
create policy chat_notification_delete_fence on realtime.messages as restrictive for delete to anon,authenticated
 using(topic not like 'beyuno:chat:%');

create function private.chat_notification_dispatch(cid uuid) returns void
language plpgsql security definer set search_path='' as $$declare s record;begin
 -- Application revocations and sends use this same gate. Native Auth-session
 -- changes are checked anew at each dispatch admission, not cached at join.
 perform private.lifecycle_gate();
 for s in select a.id,a.user_id from auth.sessions a join private.conversations c on c.id=cid and a.user_id in(c.user_low,c.user_high)
  where a.not_after is null or a.not_after>clock_timestamp() order by a.user_id,a.id loop
  if private.chat_notification_eligible(cid,s.user_id,s.id) then
   begin
    perform realtime.send('{}'::jsonb,'changed','beyuno:chat:'||cid::text||':'||s.user_id::text||':'||s.id::text,true);
   exception when others then raise warning 'CHAT_NOTIFICATION_NOT_CONFIRMED';end;
  end if;
 end loop;
exception when others then raise warning 'CHAT_NOTIFICATION_NOT_CONFIRMED';
end$$;
create function private.chat_notification_message() returns trigger
language plpgsql security definer set search_path='' as $$begin
 perform private.chat_notification_dispatch(new.conversation_id);return null;
end$$;
create function private.chat_notification_relationship() returns trigger
language plpgsql security definer set search_path='' as $$begin
 -- Only still-authorized recipients receive hints. Closed/revoked clients are
 -- silenced; the authorized 30s reconciliation clears their UI on denial.
 if old.state is distinct from new.state or old.kind is distinct from new.kind then
  perform private.chat_notification_dispatch(new.id);
 end if;return null;
end$$;
revoke all on function private.chat_notification_dispatch(uuid),private.chat_notification_message(),private.chat_notification_relationship()
 from public,anon,authenticated,service_role;
create trigger chat_notification_message after insert on private.messages for each row execute function private.chat_notification_message();
create trigger chat_notification_relationship after update on private.conversations for each row execute function private.chat_notification_relationship();
-- New helpers must not gain default PUBLIC/service privileges. Existing message
-- access remains RPC-only. No runtime role/receipt/source-digest enrollment.
do $security$ begin
 if has_table_privilege('authenticated','private.messages','SELECT,INSERT,UPDATE,DELETE') then
  raise exception using errcode='42501',message='Unexpected direct message access.';
 end if;
 if exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
  where p.oid in('private.chat_notification_eligible(uuid,uuid,uuid)'::regprocedure,
   'private.chat_notification_receive(text)'::regprocedure,'private.chat_notification_dispatch(uuid)'::regprocedure,
   'private.chat_notification_message()'::regprocedure,'private.chat_notification_relationship()'::regprocedure)
  and (p.proowner<>'postgres'::regrole or not p.prosecdef or cardinality(p.proconfig) is distinct from 1
   or not(p.proconfig && array['search_path=','search_path=""'])
   or (a.grantee<>p.proowner and not(p.oid='private.chat_notification_receive(text)'::regprocedure and a.grantee='authenticated'::regrole)))) then
  raise exception using errcode='42501',message='Unexpected notification helper privileges.';
 end if;
end $security$;
commit;
