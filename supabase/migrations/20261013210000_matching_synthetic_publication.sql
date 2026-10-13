-- Phase 2.4.5. Local synthetic-only MVP; not a production publication type.
select pg_advisory_xact_lock(2101,1);
create table private.synthetic_publication_boundary (
 singleton boolean primary key default true check(singleton),
 fixture_floor timestamptz not null default clock_timestamp()
);
insert into private.synthetic_publication_boundary values(true,clock_timestamp());
create table private.synthetic_publication_scopes (
 round_id uuid primary key references private.matching_shadow_scopes on delete restrict,
 solver_digest text not null check(solver_digest ~ '^[0-9a-f]{64}$'),
 clock_mode text not null default 'controlled' check(clock_mode in ('controlled','elapsed')),
 test_now timestamptz not null check(isfinite(test_now)),
 clock_anchor timestamptz not null default clock_timestamp()
);
create table private.synthetic_publications (
 round_id uuid primary key references private.synthetic_publication_scopes on delete restrict,
 generation bigint not null, operation_id uuid not null references private.matching_operations on delete restrict,
 worker_id uuid not null, fence bigint not null, request_id uuid not null,
 release_id uuid not null unique references private.matching_release_receipts on delete restrict,
 source_digest text not null, input_digest text not null, result_digest text not null,
 solver_digest text not null, pair_count integer not null check(pair_count between 0 and 13),
 state text not null check(state in ('staging','scheduled','activated','cancelled','failed')),
 activation_at timestamptz not null,
 expires_at timestamptz generated always as (((activation_at at time zone 'UTC')+interval '24 hours') at time zone 'UTC') stored,
 schedule_xid xid8 not null, observed_at timestamptz,
 check((state='activated')=(observed_at is not null))
);

create function private.synthetic_publication_now(rid uuid) returns timestamptz
language sql volatile security definer set search_path='' as $$
 select case clock_mode when 'elapsed' then test_now+(clock_timestamp()-clock_anchor) else test_now end
 from private.synthetic_publication_scopes where round_id=rid
$$;
create function private.synthetic_publication_provenance(rid uuid) returns void
language plpgsql security definer set search_path='' as $$
declare s private.matching_shadow_scopes; floor_at timestamptz;begin
 select * into s from private.matching_shadow_scopes where round_id=rid;
 select fixture_floor into floor_at from private.synthetic_publication_boundary where singleton;
 if not exists(select 1 from private.synthetic_publication_scopes where round_id=rid)
 or s.round_id is null or s.fixture_started_at<floor_at or s.baseline<>'new_synthetic_zero'
 or cardinality(s.fixture_users)>26 or cardinality(s.fixture_users)<1
 or cardinality(s.fixture_users)<>(select count(distinct u) from unnest(s.fixture_users) u)
 or exists(select 1 from unnest(s.fixture_users) u left join auth.users a on a.id=u
   where a.id is null or a.created_at is null or a.created_at<s.fixture_started_at
   or a.created_at<floor_at or a.email<>u::text||'@worker-fixture.invalid') then
  raise exception using errcode='42501',message='Registered new synthetic scope required.';
 end if;
end$$;
create function private.synthetic_publication_sources(rid uuid) returns text
language sql security definer set search_path='' as $$
 select private.worker_hash(jsonb_build_object(
 'heads',(select jsonb_agg(to_jsonb(h) order by user_id) from private.matching_input_heads h where user_id=any(s.fixture_users)),
 'consents',(select jsonb_agg(to_jsonb(c) order by user_id,revision) from private.matching_round_consents c where round_id=rid)))
 from private.matching_shadow_scopes s where round_id=rid
$$;
create function private.lifecycle_effective_now(mid uuid) returns timestamptz
language plpgsql volatile security definer set search_path='' as $$declare rid uuid;begin
 select m.round_id into rid from private.daily_matches m join private.synthetic_publication_scopes s on s.round_id=m.round_id where m.id=mid;
 if rid is null then
  -- Older fixture conversations may be finalized by a registered synthetic scope.
  select s.round_id into rid from private.daily_matches m join private.matching_release_receipts rr on rr.id=m.release_id
  join private.matching_shadow_scopes s on m.user_low=any(s.fixture_users) and m.user_high=any(s.fixture_users)
  join private.synthetic_publication_scopes ps on ps.round_id=s.round_id where m.id=mid and rr.source='synthetic_fixture';
 end if;
 if rid is null then return private.lifecycle_now();end if;
 perform private.synthetic_publication_provenance(rid);
 return private.synthetic_publication_now(rid);
end$$;

create function private.synthetic_publication_cancel(rid uuid,failed boolean default false) returns void
language plpgsql security definer set search_path='' as $$declare t timestamptz;begin
 t:=private.synthetic_publication_now(rid);
 update private.synthetic_publications set state=case when failed then 'failed' else 'cancelled' end
 where round_id=rid and state in ('scheduled','staging');
 if not found then return;end if;
 update private.conversations set state='closed',closed_at=t where id in
 (select conversation_id from private.daily_matches where round_id=rid) and state<>'closed';
 update private.daily_matches set state='safety_closed',resolved_at=t where round_id=rid and state='open';
 update private.matching_rounds set state=case when failed then 'failed' else 'cancelled' end where id=rid;
 update private.matching_operations set state='terminal_failed',failure_category=case when failed then 'stale' else 'validation' end
 where round_id=rid and stage='publish';
end$$;
create function private.synthetic_publication_invalidate() returns trigger
language plpgsql security definer set search_path='' as $$declare a jsonb;b jsonb;ids uuid[];rid uuid;begin
 a:=case when tg_op<>'DELETE' then to_jsonb(new) else '{}'::jsonb end;
 b:=case when tg_op<>'INSERT' then to_jsonb(old) else '{}'::jsonb end;
 if tg_table_name='matching_input_heads' and tg_op='UPDATE' and a->'version'=b->'version' then return null;end if;
 ids:=array(select distinct v::uuid from jsonb_each_text(a||b) where key in ('user_id','user_low','user_high'));
 for rid in select p.round_id from private.synthetic_publications p join private.matching_shadow_scopes s on s.round_id=p.round_id
 where p.state='scheduled' and s.fixture_users && ids order by p.round_id loop
  perform private.synthetic_publication_cancel(rid);
 end loop;
 return null;
end$$;
-- All these mutations already enter the exclusive (2101,1) gate before row locks.
create trigger synthetic_publication_invalidate after insert or update or delete on private.matching_input_heads for each row execute function private.synthetic_publication_invalidate();
create trigger synthetic_publication_invalidate after insert on private.matching_round_consents for each row execute function private.synthetic_publication_invalidate();
create trigger synthetic_publication_invalidate after insert or update or delete on private.connections for each row execute function private.synthetic_publication_invalidate();
create trigger synthetic_publication_invalidate after insert or update or delete on private.daily_matches for each row execute function private.synthetic_publication_invalidate();
create trigger synthetic_publication_invalidate after insert or update or delete on private.pair_history for each row execute function private.synthetic_publication_invalidate();
create trigger synthetic_publication_invalidate after insert or update or delete on private.published_assignments for each row execute function private.synthetic_publication_invalidate();

create function private.synthetic_publication_claim(rid uuid,worker uuid,solver text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r private.matching_rounds;o private.matching_operations;p private.synthetic_publications;check_result jsonb;t timestamptz;begin
 perform private.worker_guard();perform private.synthetic_publication_provenance(rid);
 select * into r from private.matching_rounds where id=rid for update;
 select * into p from private.synthetic_publications where round_id=rid;
 if found then return jsonb_build_object('status',p.state,'release_id',p.release_id,'activation_at',p.activation_at,'expires_at',p.expires_at,'pair_count',p.pair_count);end if;
 if worker is null or solver is distinct from (select solver_digest from private.synthetic_publication_scopes where round_id=rid) then raise exception using errcode='22023';end if;
 check_result:=private.worker_revalidate(rid);
 if check_result->>'status'<>'shadow_valid_release_blocked' then return check_result;end if;
 if not exists(select 1 from private.matching_shadow_proposals where round_id=rid and generation=r.input_generation and invalidated_at is null) then raise exception using errcode='22023';end if;
 insert into private.matching_operations(round_id,stage,generation) values(rid,'publish',r.input_generation) on conflict do nothing;
 select * into o from private.matching_operations where round_id=rid and stage='publish' and generation=r.input_generation for update;
 t:=clock_timestamp();
 if o.state='leased' and o.lease_until>t then raise exception using errcode='55P03';end if;
 if o.attempts>=3 then raise exception using errcode='54000';end if;
 update private.matching_operations set state='leased',lease_owner=worker,lease_until=t+interval '30 seconds',heartbeat_at=t,
 attempts=attempts+1,fencing_token=fencing_token+1 where id=o.id returning * into o;
 return jsonb_build_object('status','leased','generation',r.input_generation,'fence',o.fencing_token);
end$$;
create function private.synthetic_publication_schedule(rid uuid,worker uuid,gen bigint,token bigint,request uuid,solver text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r private.matching_rounds;o private.matching_operations;pub private.synthetic_publications;
 proposal private.matching_shadow_proposals;inp private.matching_shadow_inputs;check_result jsonb;
 t timestamptz;a timestamptz;release uuid:=gen_random_uuid();cid uuid;pair jsonb;begin
 perform private.worker_guard();perform private.synthetic_publication_provenance(rid);
 select * into r from private.matching_rounds where id=rid for update;
 select * into pub from private.synthetic_publications where round_id=rid;
 if found then
  if row(pub.worker_id,pub.generation,pub.fence,pub.request_id,pub.solver_digest) is distinct from row(worker,gen,token,request,solver) then raise exception using errcode='40001';end if;
  return jsonb_build_object('status',pub.state,'release_id',pub.release_id,'activation_at',pub.activation_at,'expires_at',pub.expires_at,'pair_count',pub.pair_count);
 end if;
 select * into o from private.matching_operations where round_id=rid and stage='publish' and generation=gen for update;
 if request is null or gen is distinct from r.input_generation or o.state is distinct from 'leased'
 or o.lease_owner is distinct from worker or o.fencing_token is distinct from token or o.lease_until<=clock_timestamp()
 or solver is distinct from (select solver_digest from private.synthetic_publication_scopes where round_id=rid) then raise exception using errcode='40001';end if;
 t:=private.synthetic_publication_now(rid);
 a:=greatest(t,r.planned_publish_at)+interval '10 seconds';
 if t<r.planned_publish_at or a>r.stale_at then
  update private.matching_operations set state='terminal_failed',failure_category='stale' where id=o.id;
  return jsonb_build_object('status','stale');
 end if;
 -- Evaluate the entire graph for the actual prospective interval, not just selected pairs.
 update private.matching_shadow_scopes set simulated_at=a where round_id=rid;
 check_result:=private.worker_revalidate(rid);
 if check_result->>'status'<>'shadow_valid_release_blocked' then return check_result;end if;
 select * into proposal from private.matching_shadow_proposals where round_id=rid and generation=gen and invalidated_at is null;
 select * into inp from private.matching_shadow_inputs where round_id=rid and generation=gen;
 if proposal.round_id is null or inp.round_id is null or proposal.result_digest<>private.worker_hash(proposal.result) then raise exception using errcode='22023';end if;
 perform private.precompute_validate(inp.payload,proposal.result);
 insert into private.matching_release_receipts(id,round_id,source,published_at) values(release,rid,'synthetic_fixture',a);
 insert into private.synthetic_publications(round_id,generation,operation_id,worker_id,fence,request_id,release_id,source_digest,
 input_digest,result_digest,solver_digest,pair_count,state,activation_at,schedule_xid)
 values(rid,gen,o.id,worker,token,request,release,private.synthetic_publication_sources(rid),inp.digest,proposal.result_digest,solver,
 jsonb_array_length(proposal.result->'pairs'),'staging',a,pg_current_xact_id());
 for pair in select value from jsonb_array_elements(proposal.result->'pairs') loop
  cid:=gen_random_uuid();
  insert into private.conversations(id,user_low,user_high) values(cid,(pair->>0)::uuid,(pair->>1)::uuid);
  insert into private.daily_matches(round_id,conversation_id,user_low,user_high,release_id,published_at,state)
   values(rid,cid,(pair->>0)::uuid,(pair->>1)::uuid,release,a,'open');
 end loop;
 set constraints all immediate;
 -- A sampled stamp is not proof of COMMIT timing. Exceptional later availability is the approved MVP limitation.
 if private.synthetic_publication_now(rid)>=a then raise exception using errcode='40001',message='Preparation exceeded activation lead';end if;
 update private.synthetic_publications set state='scheduled' where round_id=rid;
 update private.matching_rounds set state='release_pending',published_at=a,pair_count=jsonb_array_length(proposal.result->'pairs'),
 eligible_count=(inp.payload->>'eligible_count')::integer where id=rid;
 update private.matching_operations set state='succeeded' where id=o.id;
 return jsonb_build_object('status','scheduled','release_id',release,'activation_at',a,'expires_at',((a at time zone 'UTC')+interval '24 hours') at time zone 'UTC','pair_count',jsonb_array_length(proposal.result->'pairs'));
end$$;

create function private.synthetic_publication_admit(rid uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare p private.synthetic_publications;r private.matching_rounds;t timestamptz;actual_pairs jsonb;begin
 perform private.lifecycle_gate();perform private.synthetic_publication_provenance(rid);
 select * into r from private.matching_rounds where id=rid for update;
 select * into p from private.synthetic_publications where round_id=rid for update;
 if p.round_id is null or p.state not in ('scheduled','activated') then return false;end if;
 t:=private.synthetic_publication_now(rid);
 if t<p.activation_at then return false;end if;
 if p.state='activated' then return true;end if;
 if t>r.stale_at then perform private.synthetic_publication_cancel(rid,true);return false;end if;
 -- A fresh snapshot must observe a DIFFERENT, already committed scheduling transaction.
 -- Never use native commit_timestamp < A as readiness proof.
 if not pg_visible_in_snapshot(p.schedule_xid,pg_current_snapshot()) then return false;end if;
 select coalesce(jsonb_agg(jsonb_build_array(user_low,user_high) order by user_low,user_high),'[]') into actual_pairs
 from private.daily_matches where round_id=rid and release_id=p.release_id and published_at=p.activation_at;
 if p.source_digest<>private.synthetic_publication_sources(rid)
 or jsonb_array_length(actual_pairs)<>p.pair_count
 or actual_pairs is distinct from (select result->'pairs' from private.matching_shadow_proposals where round_id=rid and generation=p.generation)
 or exists(select 1 from private.daily_matches where round_id=rid and (state<>'open' or not private.lifecycle_pair_safe(user_low,user_high))) then
  perform private.synthetic_publication_cancel(rid);return false;
 end if;
 -- Audit a whole-batch admission of PREVIOUSLY COMMITTED data, not its own commit timestamp.
 update private.synthetic_publications set state='activated',observed_at=t where round_id=rid;
 update private.matching_rounds set state='published' where id=rid;
 update private.conversations set state='active' where id in
 (select conversation_id from private.daily_matches where round_id=rid) and state='prepared';
 insert into private.published_assignments
 select m.id,m.release_id,m.round_id,r.round_date,m.user_low,m.user_high,m.attempt_number,m.published_at,m.expires_at
 from private.daily_matches m where m.round_id=rid;
 insert into private.pair_history
 select user_low,user_high,1,match_id,published_at,expires_at from private.published_assignments where round_id=rid;
 return true;
end$$;
-- Owner/backend-only zero-pair and independent observation path; no browser RPC.
create function private.synthetic_publication_observe(rid uuid) returns jsonb
language plpgsql security definer set search_path='' as $$begin
 perform private.worker_guard();
 return jsonb_build_object('admitted',private.synthetic_publication_admit(rid),'production_release_enabled',false);
end$$;

-- Lifecycle function replacements below preserve existing grants and old-fixture behavior.

create or replace function private.lifecycle_authorize(cid uuid,u uuid) returns private.daily_matches
language plpgsql security definer set search_path='' as $$
declare c private.conversations;m private.daily_matches;t timestamptz;rid uuid;begin
 -- Callers already own the exclusive gate. Round/release precede relationship row locks.
 select * into c from private.conversations where id=cid;
 if c.id is null or u not in(c.user_low,c.user_high) then raise exception using errcode='42501',message='Relationship unavailable.';end if;
 select round_id into rid from private.daily_matches where conversation_id=cid;
 if exists(select 1 from private.synthetic_publications where round_id=rid)
 and not private.synthetic_publication_admit(rid) then raise exception using errcode='42501',message='Relationship unavailable.';end if;
 select * into c from private.conversations where id=cid for update;
 select * into m from private.daily_matches where conversation_id=cid for update;
 t:=private.lifecycle_effective_now(m.id);
 if m.id is null or c.state<>'active' or m.release_id is null or m.published_at>t
 or not private.lifecycle_pair_safe(c.user_low,c.user_high)
 or (c.kind='temporary' and (m.state<>'open' or t>=m.expires_at))
 or (c.kind='connection' and not exists(select 1 from private.connections where conversation_id=cid and state='active')) then
  raise exception using errcode='42501',message='Relationship unavailable.';
 end if;
 return m;
end$$;

create or replace function private.lifecycle_assignment_insert() returns trigger language plpgsql security definer set search_path='' as $$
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
 if new.release_id is not null and not exists(select 1 from private.synthetic_publications where release_id=new.release_id) then
  insert into private.published_assignments select new.id,new.release_id,new.round_id,r.round_date,new.user_low,new.user_high,
   new.attempt_number,new.published_at,new.expires_at from private.matching_rounds r where r.id=new.round_id;
  insert into private.pair_history values(new.user_low,new.user_high,1,new.id,new.published_at,new.expires_at)
  on conflict(user_low,user_high) do update set published_attempts=private.pair_history.published_attempts+1,
   last_match_id=excluded.last_match_id,last_published_at=excluded.last_published_at,last_expires_at=excluded.last_expires_at;
  update private.conversations set state='active' where id=new.conversation_id and state='prepared';
 end if;
 return null;
end $$;

create or replace function private.lifecycle_connection_check() returns trigger language plpgsql security definer set search_path='' as $$
declare m private.daily_matches;
begin
 select * into m from private.daily_matches where id=new.origin_match_id;
 if not found or m.release_id is null or m.state<>'open' or private.lifecycle_effective_now(m.id)<m.expires_at
  or row(new.conversation_id,new.user_low,new.user_high) is distinct from row(m.conversation_id,m.user_low,m.user_high)
  or (select count(*) from private.match_votes where match_id=m.id and choice='keep')<>2
  or not private.lifecycle_pair_safe(m.user_low,m.user_high) then
  raise exception using errcode='23514',message='Connection requires final mutual Keep.';
 end if;
 return new;
end $$;

create or replace function public.set_match_vote(p_match uuid,p_choice text,p_expected_revision bigint,p_request_id uuid)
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
 t:=private.lifecycle_effective_now(m.id); -- after ALL required locks, not transaction start
 if m.state<>'open' or t>=m.expires_at then raise exception using errcode='42501',message='Voting unavailable.'; end if;
 if coalesce(v.revision,0)<>p_expected_revision then raise exception using errcode='40001',message='Your vote changed. Reload before retrying.'; end if;
 if v.revision is null then insert into private.match_votes values(m.id,u,p_choice,1,t);
 else update private.match_votes set choice=p_choice,revision=v.revision+1,accepted_at=t where match_id=m.id and user_id=u;
 end if;
 result:=jsonb_build_object('choice',p_choice,'revision',coalesce(v.revision,0)+1,'accepted_at',t);
 insert into private.lifecycle_receipts values(u,'vote',p_request_id,h,result);
 return result;
end $$;

create or replace function public.end_connection(p_connection uuid,p_confirm boolean,p_request_id uuid) returns jsonb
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
 update private.connections set state='closed',closed_at=private.lifecycle_effective_now(m.id) where id=cn.id and state='active';
 update private.conversations set state='closed',closed_at=private.lifecycle_effective_now(m.id) where id=cn.conversation_id;
 insert into private.lifecycle_receipts values(u,'end_connection',p_request_id,h,result);
 return result;
end $$;

create or replace function private.lifecycle_finalize(p_match uuid) returns text
language plpgsql security definer set search_path='' as $$
declare m private.daily_matches; c private.conversations; t timestamptz; cid uuid;
begin
 perform private.matching_require_backend(); perform private.lifecycle_gate();
 select conversation_id into cid from private.daily_matches where id=p_match;
 select * into c from private.conversations where id=cid for update;
 select * into m from private.daily_matches where id=p_match for update;
 t:=private.lifecycle_effective_now(m.id);
 if m.id is null or m.release_id is null then raise exception using errcode='22023',message='Released assignment required.'; end if;
 if m.state in('kept','closed','safety_closed') then return m.state; end if;
 if exists(select 1 from private.synthetic_publications where round_id=m.round_id)
 and not private.synthetic_publication_admit(m.round_id) then
  if t<m.expires_at then raise exception using errcode='22023',message='Expiration not reached';end if;
  perform private.synthetic_publication_cancel(m.round_id,true);
  return 'safety_closed';
 end if;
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

create function private.synthetic_finalize_one(p_match uuid) returns text
language plpgsql security definer set search_path='' as $$
declare m private.daily_matches; c private.conversations; t timestamptz; cid uuid;
begin
 perform private.lifecycle_gate();
 select conversation_id into cid from private.daily_matches where id=p_match;
 select * into c from private.conversations where id=cid for update;
 select * into m from private.daily_matches where id=p_match for update;
 t:=private.lifecycle_effective_now(m.id);
 if m.id is null or m.release_id is null then raise exception using errcode='22023',message='Released assignment required.'; end if;
 if m.state in('kept','closed','safety_closed') then return m.state; end if;
 if exists(select 1 from private.synthetic_publications where round_id=m.round_id)
 and not private.synthetic_publication_admit(m.round_id) then
  if t<m.expires_at then raise exception using errcode='22023',message='Expiration not reached';end if;
  perform private.synthetic_publication_cancel(m.round_id,true);
  return 'safety_closed';
 end if;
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

create function private.synthetic_publication_finalize_older(rid uuid) returns jsonb
language plpgsql security definer set search_path='' as $$declare m record;ids uuid[];n integer:=0;begin
 perform private.worker_guard();perform private.synthetic_publication_provenance(rid);
 perform 1 from private.matching_rounds where id=rid for update;
 select fixture_users into ids from private.matching_shadow_scopes where round_id=rid;
 for m in select dm.id from private.daily_matches dm join private.matching_release_receipts rr on rr.id=dm.release_id
 where dm.round_id<>rid and dm.state='open' and dm.user_low=any(ids) and dm.user_high=any(ids)
 and rr.source='synthetic_fixture' and dm.expires_at<=private.synthetic_publication_now(rid) order by dm.conversation_id loop
  perform private.synthetic_finalize_one(m.id);n:=n+1;
 end loop;
 return jsonb_build_object('finalized',n);
end$$;

-- Do not permit supported operations to mutate activation identity or reopen it.
create function private.synthetic_publication_immutable() returns trigger language plpgsql set search_path='' as $$begin
 if (to_jsonb(new)-array['state','observed_at'])<>(to_jsonb(old)-array['state','observed_at'])
 or old.state in ('activated','cancelled','failed')
 or (old.state='staging' and new.state<>'scheduled')
 or (old.state='scheduled' and new.state not in ('activated','cancelled','failed')) then
  raise exception using errcode='23514',message='Synthetic release identity is immutable.';
 end if;
 return new;
end$$;
create trigger synthetic_publication_immutable before update on private.synthetic_publications for each row execute function private.synthetic_publication_immutable();
do $$declare n text;f record;begin
 foreach n in array array['synthetic_publication_boundary','synthetic_publication_scopes','synthetic_publications'] loop
  execute format('alter table private.%I enable row level security',n);
  execute format('revoke all on table private.%I from public,anon,authenticated,service_role,matching_shadow_worker',n);
  execute format('create trigger synthetic_publication_gate before insert or update or delete on private.%I for each statement execute function private.matching_write_gate()',n);
 end loop;
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='private' and (p.proname like 'synthetic_%' or p.proname='lifecycle_effective_now') loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role,matching_shadow_worker',f.signature);
 end loop;
end$$;
grant execute on function private.synthetic_publication_claim(uuid,uuid,text),
 private.synthetic_publication_schedule(uuid,uuid,bigint,bigint,uuid,text),
 private.synthetic_publication_observe(uuid),private.synthetic_publication_finalize_older(uuid) to matching_shadow_worker;
