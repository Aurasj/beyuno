-- Phase 2.3. Production release is deliberately NOT supported.
select pg_advisory_xact_lock(2101,1);
create extension if not exists btree_gist with schema extensions;

create table private.conversations (
 id uuid primary key default gen_random_uuid(),
 user_low uuid not null references auth.users(id) on delete restrict,
 user_high uuid not null references auth.users(id) on delete restrict,
 kind text not null default 'temporary' check(kind in ('temporary','connection')),
 state text not null default 'prepared' check(state in ('prepared','active','closed')),
 revision bigint not null default 1 check(revision>0),
 created_at timestamptz not null default clock_timestamp(), closed_at timestamptz,
 check(user_low<user_high), check((state='closed')=(closed_at is not null)),
 unique(id,user_low,user_high)
);
create index conversations_low on private.conversations(user_low,state);
create index conversations_high on private.conversations(user_high,state);

-- Owner-created synthetic evidence ONLY. A later migration must supply/prove D2
-- before any production release is representable. No activation RPC or grants.
create table private.matching_release_receipts (
 id uuid primary key default gen_random_uuid(),
 round_id uuid not null unique references private.matching_rounds(id) on delete restrict,
 source text not null check(source='synthetic_fixture'),
 published_at timestamptz not null check(isfinite(published_at)),
 unique(id,round_id,published_at)
);
create table private.daily_matches (
 id uuid primary key default gen_random_uuid(),
 round_id uuid not null references private.matching_rounds(id) on delete restrict,
 conversation_id uuid not null unique,
 user_low uuid not null, user_high uuid not null,
 attempt_number integer not null default 1 check(attempt_number between 1 and 2),
 release_id uuid, published_at timestamptz,
 expires_at timestamptz generated always as (((published_at at time zone 'UTC')+interval '24 hours') at time zone 'UTC') stored,
 state text not null default 'prepared' check(state in ('prepared','open','kept','closed','safety_closed')),
 resolved_at timestamptz,
 foreign key(conversation_id,user_low,user_high) references private.conversations(id,user_low,user_high) on delete restrict,
 foreign key(release_id,round_id,published_at) references private.matching_release_receipts(id,round_id,published_at) on delete restrict,
 check(user_low<user_high), check((release_id is null)=(published_at is null)),
 check((release_id is null and state in ('prepared','safety_closed')) or (release_id is not null and state<>'prepared')),
 check((state in ('kept','closed','safety_closed'))=(resolved_at is not null)),
 check(state not in ('kept','closed') or resolved_at>=expires_at),
 unique(user_low,user_high,attempt_number), unique(id,round_id)
);
create index daily_matches_due on private.daily_matches(state,expires_at);
create index daily_matches_round on private.daily_matches(round_id);
create table private.match_participants (
 match_id uuid not null, user_id uuid not null references auth.users(id) on delete restrict,
 round_id uuid not null, active_during tstzrange,
 primary key(match_id,user_id), unique(round_id,user_id),
 foreign key(match_id,round_id) references private.daily_matches(id,round_id) on delete restrict,
 exclude using gist (user_id extensions.gist_uuid_ops with =, active_during with &&)
);
create index match_participants_user on private.match_participants(user_id,match_id);
create table private.match_votes (
 match_id uuid not null, user_id uuid not null, choice text not null check(choice in ('keep','let_go')),
 revision bigint not null check(revision>0), accepted_at timestamptz not null,
 primary key(match_id,user_id),
 foreign key(match_id,user_id) references private.match_participants(match_id,user_id) on delete restrict
);
create table private.connections (
 id uuid primary key default gen_random_uuid(),
 origin_match_id uuid not null unique references private.daily_matches(id) on delete restrict,
 conversation_id uuid not null unique,
 user_low uuid not null, user_high uuid not null,
 state text not null default 'active' check(state in ('active','closed','safety_closed')),
 created_at timestamptz not null, closed_at timestamptz,
 unique(user_low,user_high),
 foreign key(conversation_id,user_low,user_high) references private.conversations(id,user_low,user_high) on delete restrict,
 check((state<>'active')=(closed_at is not null))
);
create index connections_high on private.connections(user_high);
create table private.published_assignments (
 match_id uuid primary key references private.daily_matches(id) on delete restrict,
 release_id uuid not null references private.matching_release_receipts(id) on delete restrict,
 round_id uuid not null references private.matching_rounds(id) on delete restrict,
 round_date date not null, user_low uuid not null, user_high uuid not null,
 attempt_number integer not null check(attempt_number between 1 and 2),
 published_at timestamptz not null, expires_at timestamptz not null,
 unique(user_low,user_high,attempt_number)
);
create index published_assignments_round on private.published_assignments(round_id);
create table private.pair_history (
 user_low uuid not null references auth.users(id) on delete restrict,
 user_high uuid not null references auth.users(id) on delete restrict,
 published_attempts integer not null check(published_attempts between 1 and 2),
 last_match_id uuid not null references private.published_assignments(match_id) on delete restrict,
 last_published_at timestamptz not null,last_expires_at timestamptz not null,
 primary key(user_low,user_high),check(user_low<user_high)
);
create index pair_history_high on private.pair_history(user_high);
create table private.lifecycle_receipts (
 actor_id uuid not null references auth.users(id) on delete restrict,
 operation text not null check(operation in ('vote','end_connection')),
 request_id uuid not null, request_hash text not null,
 outcome jsonb not null check(jsonb_typeof(outcome)='object'),
 primary key(actor_id,operation,request_id)
);

create function private.lifecycle_now() returns timestamptz
language sql volatile set search_path='' as $$ select clock_timestamp() $$;
create function private.lifecycle_gate() returns void language plpgsql set search_path='' as $$
begin
 if current_setting('transaction_isolation')<>'read committed' then raise exception using errcode='25000',message='READ COMMITTED required.'; end if;
 perform pg_catalog.pg_advisory_xact_lock(2101,1);
end $$;
create function private.lifecycle_pair_safe(a uuid,b uuid) returns boolean
language sql volatile security definer set search_path='' as $$
 select (select count(*)=2 from auth.users u join private.matching_account_state s on s.user_id=u.id
 where u.id in(a,b) and u.email_confirmed_at is not null and not u.is_anonymous and u.deleted_at is null
 and (u.banned_until is null or u.banned_until<=private.lifecycle_now())
 and s.suspended_at is null and s.deleting_at is null and not s.safety_excluded)
 and not exists(select 1 from private.user_blocks where active and
 ((blocker_id=a and blocked_id=b) or (blocker_id=b and blocked_id=a)))
$$;

create function private.lifecycle_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' then
  if tg_table_name='conversations' then
   if row(new.id,new.user_low,new.user_high) is distinct from row(old.id,old.user_low,old.user_high)
     or (old.state='closed' and new is distinct from old) or (old.kind='connection' and new.kind<>'connection') then
    raise exception using errcode='23514',message='Conversation membership/closure is immutable.';
   end if;
   new.revision:=old.revision+1;
  elsif tg_table_name='daily_matches' then
   if (to_jsonb(new)-array['state','resolved_at','expires_at'])<>(to_jsonb(old)-array['state','resolved_at','expires_at'])
      or old.state in ('kept','closed','safety_closed') then
    raise exception using errcode='23514',message='Assignment evidence is immutable.';
   end if;
  elsif tg_table_name='connections' then
   if (to_jsonb(new)-array['state','closed_at'])<>(to_jsonb(old)-array['state','closed_at']) or old.state<>'active' or new.state='active' then
    raise exception using errcode='23514',message='Connection cannot reopen.';
   end if;
  else raise exception using errcode='42501',message='Release evidence is immutable.';
  end if;
 end if;
 return new;
end $$;
create trigger lifecycle_guard before update on private.conversations for each row execute function private.lifecycle_guard();
create trigger lifecycle_guard before update on private.daily_matches for each row execute function private.lifecycle_guard();
create trigger lifecycle_guard before update on private.connections for each row execute function private.lifecycle_guard();
create trigger lifecycle_guard before update on private.matching_release_receipts for each row execute function private.lifecycle_guard();
create trigger lifecycle_guard before update on private.published_assignments for each row execute function private.lifecycle_guard();

create function private.lifecycle_member_check() returns trigger language plpgsql security definer set search_path='' as $$
declare m private.daily_matches;
begin
 select * into m from private.daily_matches where id=new.match_id;
 if not found or new.user_id not in(m.user_low,m.user_high) or new.round_id<>m.round_id
   or new.active_during is distinct from (case when m.published_at is null then null else tstzrange(m.published_at,m.expires_at,'[)') end) then
  raise exception using errcode='23514',message='Invalid assignment membership or interval.';
 end if;
 return new;
end $$;
create trigger lifecycle_member_check before insert or update on private.match_participants for each row execute function private.lifecycle_member_check();
create function private.lifecycle_exact_members() returns trigger language plpgsql security definer set search_path='' as $$
declare mid uuid;
begin
 if tg_table_name='daily_matches' then mid:=new.id;
 elsif tg_op='DELETE' then mid:=old.match_id;
 else mid:=new.match_id; end if;
 if exists(select 1 from private.daily_matches where id=mid) and (select count(*) from private.match_participants where match_id=mid)<>2 then
  raise exception using errcode='23514',message='Exactly two assignment members required.';
 end if;
 return null;
end $$;
create constraint trigger lifecycle_exact_members after insert or update on private.daily_matches deferrable initially deferred for each row execute function private.lifecycle_exact_members();
create constraint trigger lifecycle_exact_members after insert or update or delete on private.match_participants deferrable initially deferred for each row execute function private.lifecycle_exact_members();

create function private.lifecycle_assignment_insert() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.state<>(case when new.release_id is null then 'prepared' else 'open' end)
 or not exists(select 1 from private.conversations where id=new.conversation_id and state='prepared' and kind='temporary') then
  raise exception using errcode='23514',message='New assignment requires a prepared conversation.';
 end if;
 if new.release_id is not null and new.attempt_number<>coalesce((select published_attempts+1 from private.pair_history
  where user_low=new.user_low and user_high=new.user_high),1) then
  raise exception using errcode='23514',message='Invalid publication attempt sequence.';
 end if;
 if exists(select 1 from private.connections where user_low=new.user_low and user_high=new.user_high) then
  raise exception using errcode='23514',message='Historical Connection excludes this pair.';
 end if;
 insert into private.match_participants values
 (new.id,new.user_low,new.round_id,case when new.published_at is null then null else tstzrange(new.published_at,new.expires_at,'[)') end),
 (new.id,new.user_high,new.round_id,case when new.published_at is null then null else tstzrange(new.published_at,new.expires_at,'[)') end);
 if new.release_id is not null then
  insert into private.published_assignments select new.id,new.release_id,new.round_id,r.round_date,new.user_low,new.user_high,
   new.attempt_number,new.published_at,new.expires_at from private.matching_rounds r where r.id=new.round_id;
  insert into private.pair_history values(new.user_low,new.user_high,1,new.id,new.published_at,new.expires_at)
  on conflict(user_low,user_high) do update set published_attempts=private.pair_history.published_attempts+1,
   last_match_id=excluded.last_match_id,last_published_at=excluded.last_published_at,last_expires_at=excluded.last_expires_at;
  update private.conversations set state='active' where id=new.conversation_id and state='prepared';
 end if;
 return null;
end $$;
create trigger lifecycle_assignment_insert after insert on private.daily_matches for each row execute function private.lifecycle_assignment_insert();

create function private.lifecycle_connection_check() returns trigger language plpgsql security definer set search_path='' as $$
declare m private.daily_matches;
begin
 select * into m from private.daily_matches where id=new.origin_match_id;
 if not found or m.release_id is null or m.state<>'open' or private.lifecycle_now()<m.expires_at
  or row(new.conversation_id,new.user_low,new.user_high) is distinct from row(m.conversation_id,m.user_low,m.user_high)
  or (select count(*) from private.match_votes where match_id=m.id and choice='keep')<>2
  or not private.lifecycle_pair_safe(m.user_low,m.user_high) then
  raise exception using errcode='23514',message='Connection requires final mutual Keep.';
 end if;
 return new;
end $$;
create trigger lifecycle_connection_check before insert on private.connections for each row execute function private.lifecycle_connection_check();

create function private.lifecycle_vote_check() returns trigger language plpgsql security definer set search_path='' as $$
declare m private.daily_matches;
begin
 select * into m from private.daily_matches where id=new.match_id;
 if m.state<>'open' or m.release_id is null or new.accepted_at<m.published_at or new.accepted_at>=m.expires_at then
  raise exception using errcode='23514',message='Invalid admitted vote.';
 end if;
 if tg_op='INSERT' then
  if new.revision<>1 then raise exception using errcode='23514',message='Invalid vote revision.'; end if;
 elsif row(new.match_id,new.user_id) is distinct from row(old.match_id,old.user_id) or new.revision<>old.revision+1 then
  raise exception using errcode='23514',message='Invalid vote revision.';
 end if;
 return new;
end $$;
-- ON CONFLICT executes INSERT before UPDATE triggers: the RPC uses an explicit
-- update for an existing vote under the exclusive admission gate.
create trigger lifecycle_vote_check before insert or update on private.match_votes for each row execute function private.lifecycle_vote_check();

create function private.lifecycle_authorize(cid uuid,u uuid) returns private.daily_matches
language plpgsql security definer set search_path='' as $$
declare c private.conversations; m private.daily_matches; t timestamptz;
begin
 select * into c from private.conversations where id=cid for update;
 select * into m from private.daily_matches where conversation_id=cid for update;
 t:=private.lifecycle_now();
 if c.id is null or m.id is null or u not in(c.user_low,c.user_high) or c.state<>'active'
  or m.release_id is null or m.published_at>t or not private.lifecycle_pair_safe(c.user_low,c.user_high)
  or (c.kind='temporary' and (m.state<>'open' or t>=m.expires_at))
  or (c.kind='connection' and not exists(select 1 from private.connections where conversation_id=cid and state='active')) then
  raise exception using errcode='42501',message='Relationship unavailable.';
 end if;
 return m;
end $$;

create function public.set_match_vote(p_match uuid,p_choice text,p_expected_revision bigint,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=private.matching_verified_user(); m private.daily_matches; v private.match_votes;
 r private.lifecycle_receipts; h text; result jsonb; cid uuid; t timestamptz;
begin
 perform private.lifecycle_gate();
 if p_match is null or p_choice is null or p_choice not in('keep','let_go') or p_expected_revision is null or p_expected_revision<0 or p_request_id is null then
  raise exception using errcode='22023',message='Invalid vote request.';
 end if;
 h:=encode(sha256(convert_to(jsonb_build_array(p_match,p_choice,p_expected_revision)::text,'UTF8')),'hex');
 select * into r from private.lifecycle_receipts where actor_id=u and operation='vote' and request_id=p_request_id;
 if found then
  if r.request_hash<>h then raise exception using errcode='22023',message='Request ID already used.'; end if;
  return r.outcome;
 end if;
 select conversation_id into cid from private.daily_matches where id=p_match;
 m:=private.lifecycle_authorize(cid,u);
 select * into v from private.match_votes where match_id=m.id and user_id=u for update;
 t:=private.lifecycle_now(); -- after ALL required locks, not transaction start
 if m.state<>'open' or t>=m.expires_at then raise exception using errcode='42501',message='Voting unavailable.'; end if;
 if coalesce(v.revision,0)<>p_expected_revision then raise exception using errcode='40001',message='Your vote changed. Reload before retrying.'; end if;
 if v.revision is null then insert into private.match_votes values(m.id,u,p_choice,1,t);
 else update private.match_votes set choice=p_choice,revision=v.revision+1,accepted_at=t where match_id=m.id and user_id=u;
 end if;
 result:=jsonb_build_object('choice',p_choice,'revision',coalesce(v.revision,0)+1,'accepted_at',t);
 insert into private.lifecycle_receipts values(u,'vote',p_request_id,h,result);
 return result;
end $$;
create function public.get_my_match_vote(p_match uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=private.matching_verified_user(); m private.daily_matches; v private.match_votes; cid uuid;
begin
 perform private.lifecycle_gate();
 select conversation_id into cid from private.daily_matches where id=p_match;
 m:=private.lifecycle_authorize(cid,u);
 if m.state<>'open' then raise exception using errcode='42501',message='Voting unavailable.'; end if;
 select * into v from private.match_votes where match_id=p_match and user_id=u;
 return jsonb_build_object('choice',v.choice,'revision',coalesce(v.revision,0),'accepted_at',v.accepted_at);
end $$;
create function public.get_lifecycle_receipt(p_operation text,p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=private.matching_verified_user(); result jsonb;
begin
 select outcome into result from private.lifecycle_receipts where actor_id=u and operation=p_operation and request_id=p_request_id;
 return result; -- Own durable acknowledgment, even after relationship closure.
end $$;
create function public.get_conversation_summary(p_conversation uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=private.matching_verified_user(); m private.daily_matches; c private.conversations; connection_id uuid;
begin
 perform private.lifecycle_gate(); m:=private.lifecycle_authorize(p_conversation,u);
 select * into c from private.conversations where id=p_conversation;
 select id into connection_id from private.connections where conversation_id=c.id and state='active';
 return jsonb_build_object('conversation_id',c.id,'kind',c.kind,'connection_id',connection_id,
  'expires_at',case when c.kind='temporary' then m.expires_at end);
end $$;

create function private.lifecycle_finalize(p_match uuid) returns text
language plpgsql security definer set search_path='' as $$
declare m private.daily_matches; c private.conversations; t timestamptz; cid uuid;
begin
 perform private.matching_require_backend(); perform private.lifecycle_gate();
 select conversation_id into cid from private.daily_matches where id=p_match;
 select * into c from private.conversations where id=cid for update;
 select * into m from private.daily_matches where id=p_match for update;
 t:=private.lifecycle_now();
 if m.id is null or m.release_id is null then raise exception using errcode='22023',message='Released assignment required.'; end if;
 if m.state in('kept','closed','safety_closed') then return m.state; end if;
 if t<m.expires_at then raise exception using errcode='22023',message='Expiration not reached.'; end if;
 if c.state='active' and private.lifecycle_pair_safe(m.user_low,m.user_high)
   and (select count(*) from private.match_votes where match_id=m.id and choice='keep')=2 then
  insert into private.connections(origin_match_id,conversation_id,user_low,user_high,created_at)
    values(m.id,c.id,m.user_low,m.user_high,t);
  update private.conversations set kind='connection' where id=c.id;
  update private.daily_matches set state='kept',resolved_at=t where id=m.id;
  return 'kept';
 end if;
 update private.conversations set state='closed',closed_at=t where id=c.id and state<>'closed';
 update private.daily_matches set state='closed',resolved_at=t where id=m.id;
 return 'closed';
end $$;

create function public.end_connection(p_connection uuid,p_confirm boolean,p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=private.matching_verified_user(); cn private.connections; m private.daily_matches;
 r private.lifecycle_receipts; h text; result jsonb:='{"closed":true}'::jsonb;
begin
 perform private.lifecycle_gate();
 if p_confirm is distinct from true or p_connection is null or p_request_id is null then raise exception using errcode='22023',message='Explicit confirmation required.'; end if;
 h:=encode(sha256(convert_to(jsonb_build_array(p_connection,p_confirm)::text,'UTF8')),'hex');
 select * into r from private.lifecycle_receipts where actor_id=u and operation='end_connection' and request_id=p_request_id;
 if found then
  if r.request_hash<>h then raise exception using errcode='22023',message='Request ID already used.'; end if;
  return r.outcome;
 end if;
 select * into cn from private.connections where id=p_connection;
 m:=private.lifecycle_authorize(cn.conversation_id,u);
 perform 1 from private.connections where id=cn.id for update;
 update private.connections set state='closed',closed_at=private.lifecycle_now() where id=cn.id and state='active';
 update private.conversations set state='closed',closed_at=private.lifecycle_now() where id=cn.conversation_id;
 insert into private.lifecycle_receipts values(u,'end_connection',p_request_id,h,result);
 return result;
end $$;

create function private.lifecycle_revoke() returns trigger
language plpgsql security definer set search_path='' as $$
declare c private.conversations; u uuid; a uuid; b uuid; t timestamptz;
begin
 if tg_table_name='user_blocks' then
  if tg_op='DELETE' then return null; end if;
  if not new.active then return null; end if;
  a:=least(new.blocker_id,new.blocked_id); b:=greatest(new.blocker_id,new.blocked_id);
 elsif tg_table_name='matching_account_state' then
  u:=case when tg_op='DELETE' then old.user_id else new.user_id end;
 else u:=new.id;
 end if;
 for c in select * from private.conversations where state<>'closed' and
  ((a is not null and user_low=a and user_high=b) or (u is not null and u in(user_low,user_high))) order by id for update loop
  if private.lifecycle_pair_safe(c.user_low,c.user_high) then continue; end if;
  perform 1 from private.daily_matches where conversation_id=c.id for update;
  t:=private.lifecycle_now();
  update private.conversations set state='closed',closed_at=t where id=c.id;
  update private.daily_matches set state='safety_closed',resolved_at=t where conversation_id=c.id and state in('prepared','open');
  update private.connections set state='safety_closed',closed_at=t where conversation_id=c.id and state='active';
 end loop;
 return null;
end $$;
create trigger zzz_lifecycle_safety after insert or update or delete on private.matching_account_state for each row execute function private.lifecycle_revoke();
create trigger zzz_lifecycle_block after insert or update on private.user_blocks for each row execute function private.lifecycle_revoke();
create trigger zzz_lifecycle_auth after update on auth.users for each row execute function private.lifecycle_revoke();

-- Add available lifecycle exclusions to new shadow snapshots without fabricating
-- fairness or reconstructing a production release. Latest Phase 2.3 cutoff rule.
alter table private.matching_round_participants drop constraint matching_round_participants_exclusion_reason_check;
alter table private.matching_round_participants add constraint matching_round_participants_exclusion_reason_check
 check(exclusion_reason in ('not_enrolled','profile','preferences','safety','auth','consent_stale','active_temporary'));
alter table private.matching_round_participants add column excluded_pair_ids uuid[] not null default '{}';
create function private.lifecycle_snapshot_exclusions() returns trigger
language plpgsql security definer set search_path='' as $$
declare cutoff timestamptz;
begin
 select cutoff_at into cutoff from private.matching_rounds where id=new.round_id;
 if exists(select 1 from private.match_participants p join private.published_assignments a on a.match_id=p.match_id
   where p.user_id=new.user_id and p.active_during @> cutoff) then
  new.cutoff_eligible:=false; new.exclusion_reason:=coalesce(new.exclusion_reason,'active_temporary');
 end if;
 new.excluded_pair_ids:=array(select peer from (
  select case when user_low=new.user_id then user_high else user_low end as peer from private.pair_history where new.user_id in(user_low,user_high)
  union select case when user_low=new.user_id then user_high else user_low end from private.connections where new.user_id in(user_low,user_high)
 ) x order by peer);
 return new;
end $$;
create trigger lifecycle_snapshot_exclusions before insert on private.matching_round_participants for each row execute function private.lifecycle_snapshot_exclusions();

-- All lifecycle writes, including trusted fixture inserts, enter the SAME gate
-- before row locks. No reverse-lock read APIs: reads also enter before locking.
do $$ declare n text; begin
 foreach n in array array['conversations','matching_release_receipts','daily_matches','match_participants','match_votes','connections','published_assignments','pair_history','lifecycle_receipts'] loop
  execute format('alter table private.%I enable row level security',n);
  execute format('revoke all on table private.%I from public,anon,authenticated,service_role',n);
  execute format('create trigger lifecycle_gate before insert or update or delete on private.%I for each statement execute function private.matching_write_gate()',n);
 end loop;
end $$;
do $$ declare f record; begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where (n.nspname='private' and p.proname like 'lifecycle_%') or (n.nspname='public' and p.proname in
 ('set_match_vote','get_my_match_vote','get_lifecycle_receipt','get_conversation_summary','end_connection')) loop
 execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature);
 end loop;
end $$;
grant execute on function private.lifecycle_finalize(uuid) to service_role;
grant execute on function public.set_match_vote(uuid,text,bigint,uuid),public.get_my_match_vote(uuid),
 public.get_lifecycle_receipt(text,uuid),public.get_conversation_summary(uuid),public.end_connection(uuid,boolean,uuid) to authenticated;
