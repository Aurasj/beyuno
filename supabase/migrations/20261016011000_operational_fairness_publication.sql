-- Phase 4.0. No scheduler and no production enablement. Exact solver stays outside SQL.
select pg_advisory_xact_lock(2101,1);

create function private.operational_register_test(root uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare s private.matching_shadow_scopes;sid uuid;d date;u uuid;begin
 if not(session_user='postgres' and current_setting('role')='none') then raise exception using errcode='42501';end if;
 perform private.lifecycle_gate();perform private.synthetic_publication_provenance(root);
 select * into s from private.matching_shadow_scopes where round_id=root for update;
 select id into sid from private.operational_test_scopes where root_round=root;
 if found then return sid;end if;
 if s.fixture_started_at<(select fixture_floor from private.operational_boundary where singleton)
 or exists(select 1 from private.published_assignments where user_low=any(s.fixture_users) or user_high=any(s.fixture_users))
 or exists(select 1 from private.match_participants where user_id=any(s.fixture_users))
 or exists(select 1 from private.matching_round_participants p join private.matching_rounds r on r.id=p.round_id where p.user_id=any(s.fixture_users) and r.state='completed') then
  raise exception using errcode='42501',message='Unproven baseline';end if;
 select round_date into d from private.matching_rounds where id=root;
 insert into private.operational_test_scopes(root_round,first_date,clock_at) values(root,d,(d+time '19:50') at time zone 'Europe/Bucharest') returning id into sid;
 foreach u in array s.fixture_users loop
  insert into private.operational_baselines values(u,sid,d,'verified_new_test_account');
  insert into private.operational_fairness_heads values(u,d-1,0,0);
 end loop;
 insert into private.operational_rounds(round_id,scope_id,mode) values(root,sid,'contract_test');
 return sid;
end$$;
create function private.operational_test_round(sid uuid,d date) returns uuid language plpgsql security definer set search_path='' as $$
declare s private.operational_test_scopes;rid uuid;begin
 if not(session_user='postgres' and current_setting('role')='none') then raise exception using errcode='42501';end if;
 perform private.lifecycle_gate();select * into s from private.operational_test_scopes where id=sid for update;
 perform private.operational_guard(s.root_round);
 if d is null or not isfinite(d) or d<>(select max(r.round_date)+1 from private.operational_rounds o join private.matching_rounds r on r.id=o.round_id where o.scope_id=sid)
 or private.operational_now(s.root_round)>=(d+time '19:55') at time zone 'Europe/Bucharest' then raise exception using errcode='22023';end if;
 insert into private.matching_rounds(round_date,policy_version,deadline_policy) values(d,'phase-4.0-contract','daily-fixed-expiration-v2') returning id into rid;
 insert into private.operational_rounds(round_id,scope_id,mode) values(rid,sid,'contract_test');return rid;
end$$;

-- Reconstruct, then check the projection; a missing day or foreign ledger is NOT zero.
create function private.operational_fairness(u uuid,d date) returns jsonb language plpgsql security definer set search_path='' as $$
declare b private.operational_baselines;h private.operational_fairness_heads;o record;expected date;waiting bigint:=0;recent integer:=0;begin
 select * into b from private.operational_baselines where user_id=u;
 select * into h from private.operational_fairness_heads where user_id=u;
 if b.user_id is null or h.user_id is null or d<b.first_date or h.through_date<>d-1 then raise exception using errcode='22023',message='Incomplete fairness history';end if;
 expected:=b.first_date;
 for o in select x.*,r.state,r.scope_id from private.operational_outcomes x join private.operational_rounds r on r.round_id=x.round_id where x.user_id=u order by x.round_date loop
  if o.round_date<>expected or o.round_date>=d or o.scope_id<>b.scope_id or o.state not in('completed','failed','cancelled')
   or (o.state='completed')<>(o.release_id is not null)
   or (o.outcome='published' and not exists(select 1 from private.published_assignments a join private.operational_releases p on p.id=a.release_id
      where a.match_id=o.match_id and p.id=o.release_id and p.round_id=o.round_id and a.round_date=o.round_date and u in(a.user_low,a.user_high))) then
   raise exception using errcode='22023',message='Invalid fairness evidence';end if;
  if o.outcome='published' then waiting:=0;if o.round_date>=d-7 then recent:=recent+1;end if;
  elsif o.outcome='eligible_unmatched' then waiting:=waiting+1;end if;
  expected:=expected+1;
 end loop;
 if expected<>d or waiting<>h.waiting_days or h.revision<>d-b.first_date
 or exists(select 1 from private.published_assignments a where u in(a.user_low,a.user_high) and
  (a.round_date>d or not exists(select 1 from private.operational_releases p join private.operational_rounds r on r.round_id=p.round_id
     where p.id=a.release_id and r.scope_id=b.scope_id) or (a.round_date<d and not exists(
   select 1 from private.operational_outcomes x where x.user_id=u and x.match_id=a.match_id and x.outcome='published')))) then
  raise exception using errcode='22023',message='Unreconciled or unsupported history';end if;
 return jsonb_build_object('waitingDays',waiting,'recentMatchCount',recent);
end$$;

create function private.operational_freeze(rid uuid) returns void language plpgsql security definer set search_path='' as $$
declare r private.matching_rounds;o private.operational_rounds;u uuid;v private.matching_input_versions;
 c private.matching_round_consents;f jsonb;p jsonb;age_years integer;dr bigint;eligible boolean;begin
 select * into r from private.matching_rounds where id=rid;
 select * into o from private.operational_rounds where round_id=rid;
 if exists(select 1 from private.operational_inputs where round_id=rid) then return;end if;
 for u in select user_id from private.operational_baselines where scope_id=o.scope_id order by user_id loop
  perform private.operational_fairness(u,r.round_date);
  select * into v from private.matching_input_versions where user_id=u and admitted_at<r.cutoff_at order by admitted_at desc,version desc limit 1;
  if v.user_id is null then raise exception using errcode='22023',message='Missing cutoff history';end if;
  f:=v.facts;p:=f->'preferences';
  select * into c from private.matching_round_consents where round_id=rid and user_id=u and admitted_at<r.cutoff_at order by revision desc limit 1;
  age_years:=extract(year from age(r.round_date,(f->>'birth_date')::date));
  dr:=private.disclosure_revision_at(u,r.cutoff_at);
  eligible:=coalesce((f->>'confirmed')::boolean and not(f->>'anonymous')::boolean and not(f->>'deleted')::boolean
   and ((f->>'banned_until')::timestamptz is null or (f->>'banned_until')::timestamptz<=r.cutoff_at)
   and (f->>'profile_complete')::boolean and (f->>'enabled')::boolean and (f->>'eligible_from')::date<=r.round_date
   and not(f->>'restricted')::boolean and (f->>'safety_present')::boolean and dr>0 and age_years between 18 and 120
   and f->>'gender' is not null and p<>'null'::jsonb
   and not(coalesce(c.approved,false) and c.min_age is not null and (c.min_age>(p->>'min_age')::integer or c.max_age<(p->>'max_age')::integer))
   and not exists(select 1 from private.match_participants mp join private.daily_matches m on m.id=mp.match_id
      where mp.user_id=u and mp.active_during @> r.cutoff_at and m.expires_at>r.planned_publish_at),false);
  insert into private.operational_inputs values(rid,u,v.version,coalesce(c.revision,0),dr,eligible,
   jsonb_build_object('id',u,'age',age_years,'gender',f->>'gender','preferred_genders',p->'preferred_genders',
    'min_age',case when c.approved and c.min_age is not null then c.min_age else (p->>'min_age')::integer end,
    'max_age',case when c.approved and c.max_age is not null then c.max_age else (p->>'max_age')::integer end,
    'intention',p->>'relationship_intention','flex',coalesce(c.approved and c.intent_flexibility,false),
    'excluded_ids',coalesce(f->'blocked_ids','[]')));
 end loop;
end$$;
create function private.operational_payload(rid uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare r private.matching_rounds;o private.operational_rounds;p private.operational_inputs;candidate jsonb;candidates jsonb:='[]';edges jsonb;excluded jsonb;begin
 select * into r from private.matching_rounds where id=rid;
 select * into o from private.operational_rounds where round_id=rid;
 if (select count(*) from private.operational_inputs where round_id=rid)<>(select count(*) from private.operational_baselines where scope_id=o.scope_id) then
  raise exception using errcode='22023',message='Incomplete snapshot';end if;
 for p in select * from private.operational_inputs where round_id=rid order by user_id loop
  if not p.cutoff_eligible or not private.profile_disclosure_active(p.user_id)
   or p.disclosure_revision is distinct from (select revision from private.profile_disclosure_enrollments where user_id=p.user_id)
   or p.input_version is distinct from (select version from private.matching_input_heads where user_id=p.user_id)
   or p.consent_revision<>coalesce((select max(revision) from private.matching_round_consents where round_id=rid and user_id=p.user_id),0)
   or not exists(select 1 from private.matching_participation where user_id=p.user_id and enabled and eligible_from_round_date<=r.round_date)
   or not exists(select 1 from auth.users a join private.matching_account_state s on s.user_id=a.id where a.id=p.user_id
    and a.email_confirmed_at is not null and not a.is_anonymous and a.deleted_at is null
    and (a.banned_until is null or a.banned_until<=private.operational_now(rid))
    and s.suspended_at is null and s.deleting_at is null and not s.safety_excluded)
   or exists(select 1 from private.match_participants mp where mp.user_id=p.user_id and mp.active_during &&
      tstzrange(greatest(private.operational_now(rid),r.planned_publish_at),private.round_deadline(rid,r.planned_publish_at),'[)')) then continue;end if;
  candidate:=p.candidate;
  select coalesce(jsonb_agg(peer order by peer),'[]') into excluded from (
   select jsonb_array_elements_text(candidate->'excluded_ids') peer
   union select case when blocker_id=p.user_id then blocked_id else blocker_id end::text from private.user_blocks where active and p.user_id in(blocker_id,blocked_id)
   union select case when user_low=p.user_id then user_high else user_low end::text from private.pair_history where p.user_id in(user_low,user_high)
   union select case when user_low=p.user_id then user_high else user_low end::text from private.connections where p.user_id in(user_low,user_high)
  ) x;
  candidates:=candidates||jsonb_build_array(candidate||jsonb_build_object('excluded_ids',excluded)||private.operational_fairness(p.user_id,r.round_date));
 end loop;
 if jsonb_array_length(candidates)>128 then raise exception using errcode='54000',message='Solver capacity exceeded';end if;
 select coalesce(jsonb_agg(jsonb_build_array(a->>'id',b->>'id') order by a->>'id',b->>'id'),'[]') into edges
 from jsonb_array_elements(candidates) a cross join jsonb_array_elements(candidates) b
 where a->>'id'<b->>'id' and a->'preferred_genders' ? (b->>'gender') and b->'preferred_genders' ? (a->>'gender')
 and (a->>'age')::integer between (b->>'min_age')::integer and (b->>'max_age')::integer
 and (b->>'age')::integer between (a->>'min_age')::integer and (a->>'max_age')::integer
 and not a->'excluded_ids' ? (b->>'id') and not b->'excluded_ids' ? (a->>'id')
 and (a->>'intention'=b->>'intention' or a->>'intention'='figuring_out' or b->>'intention'='figuring_out' or (a->>'flex')::boolean and (b->>'flex')::boolean);
 return jsonb_build_object('schema','operational-v1','policy','phase-4.0-operational','deadline_policy','daily-fixed-expiration-v2',
  'round_id',rid,'round_date',r.round_date,'eligible_count',jsonb_array_length(candidates),
  'roster_count',(select count(*) from private.operational_inputs where round_id=rid),'capacity',128,'candidates',candidates,'edges',edges);
end$$;

create function private.operational_claim(rid uuid,worker_id uuid,solver text) returns jsonb language plpgsql security definer set search_path='' as $$
declare r private.matching_rounds;o private.operational_rounds;data jsonb;t timestamptz;begin
 perform private.lifecycle_gate();perform private.operational_guard(rid);
 select * into r from private.matching_rounds where id=rid for update;
 select * into o from private.operational_rounds where round_id=rid for update;
 if o.state='completed' then return jsonb_build_object('status','completed','production_enabled',false);end if;
 t:=private.operational_now(rid);
 if worker_id is null or solver is null or solver !~ '^[0-9a-f]{64}$' or t<r.cutoff_at or t>=r.stale_at or o.state in('failed','cancelled') then raise exception using errcode='22023',message='Round not claimable';end if;
 if o.lease_until>clock_timestamp() then raise exception using errcode='55P03',message='Round leased';end if;
 if o.attempts>=10 then raise exception using errcode='54000',message='Retry budget exhausted';end if;
 perform private.operational_freeze(rid);data:=private.operational_payload(rid);
 update private.operational_rounds set generation=generation+case when input_digest is not null and input_digest<>private.worker_hash(data) then 1 else 0 end,
  fence=fence+1,worker=worker_id,lease_until=clock_timestamp()+interval '30 seconds',attempts=attempts+1,state='leased',
  solver_digest=solver,input_digest=private.worker_hash(data),payload=data,result=null,result_digest=null,request_id=null
  where round_id=rid returning * into o;
 insert into private.matching_events(round_id,stage,state,eligible_count,edge_count,pair_count,validation_status)
 values(rid,'solve','started',(data->>'eligible_count')::integer,jsonb_array_length(data->'edges'),0,'not_run');
 return jsonb_build_object('status','leased','generation',o.generation,'fence',o.fence,'payload_text',data::text,'digest',o.input_digest);
end$$;
create function private.operational_store(rid uuid,worker_id uuid,gen bigint,token bigint,request uuid,result_value jsonb)
 returns jsonb language plpgsql security definer set search_path='' as $$
declare o private.operational_rounds;begin
 perform private.lifecycle_gate();perform private.operational_guard(rid);
 perform 1 from private.matching_rounds where id=rid for update;
 select * into o from private.operational_rounds where round_id=rid for update;
 if row(o.worker,o.generation,o.fence) is distinct from row(worker_id,gen,token) or o.lease_until is null or o.lease_until<=clock_timestamp() or request is null or o.state not in('leased','ready') then raise exception using errcode='40001';end if;
 if o.state='ready' then
  if o.request_id is distinct from request or o.result is distinct from result_value then raise exception using errcode='22023';end if;
  return jsonb_build_object('status','ready','replayed',true);
 end if;
 perform private.precompute_validate(o.payload,result_value);
 update private.operational_rounds set result=result_value,result_digest=private.worker_hash(result_value),request_id=request,state='ready' where round_id=rid;
 return jsonb_build_object('status','ready');
end$$;

create function private.operational_reconcile(rid uuid) returns void language plpgsql security definer set search_path='' as $$
declare r private.matching_rounds;o private.operational_rounds;p private.operational_releases;b private.operational_baselines;
 h private.operational_fairness_heads;mid uuid;outcome_value text;waiting bigint;begin
 perform private.lifecycle_gate();perform private.operational_guard(rid);
 select * into r from private.matching_rounds where id=rid for update;
 select * into o from private.operational_rounds where round_id=rid for update;
 if o.state not in('completed','failed','cancelled') then raise exception using errcode='22023',message='Terminal outcome required';end if;
 select * into p from private.operational_releases where round_id=rid;
 if (o.state='completed')<>(p.id is not null) then raise exception using errcode='23514';end if;
 if exists(select 1 from private.operational_outcomes where round_id=rid) then
  if (select count(*) from private.operational_outcomes where round_id=rid)<>(select count(*) from private.operational_baselines where scope_id=o.scope_id) then raise exception using errcode='23514';end if;
  for b in select * from private.operational_baselines where scope_id=o.scope_id order by user_id loop
   perform private.operational_fairness(b.user_id,(select through_date+1 from private.operational_fairness_heads where user_id=b.user_id));
  end loop;
  return;
 end if;
 for b in select * from private.operational_baselines where scope_id=o.scope_id order by user_id loop
  waiting:=(private.operational_fairness(b.user_id,r.round_date)->>'waitingDays')::bigint;
  select * into h from private.operational_fairness_heads where user_id=b.user_id for update;
  select a.match_id into mid from private.published_assignments a where a.round_id=rid and b.user_id in(a.user_low,a.user_high);
  if o.state in('failed','cancelled') then outcome_value:=o.state;
  elsif mid is not null then outcome_value:='published';waiting:=0;
  elsif exists(select 1 from jsonb_array_elements(o.payload->'candidates') c where c->>'id'=b.user_id::text) then outcome_value:='eligible_unmatched';waiting:=waiting+1;
  elsif exists(select 1 from private.operational_inputs where round_id=rid and user_id=b.user_id and cutoff_eligible) then outcome_value:='withdrawn';
  else outcome_value:='ineligible';end if;
  insert into private.operational_outcomes values(rid,b.user_id,r.round_date,outcome_value,mid,p.id);
  update private.operational_fairness_heads set through_date=r.round_date,waiting_days=waiting,revision=revision+1 where user_id=b.user_id;
 end loop;
end$$;

create function private.operational_publish(rid uuid,worker_id uuid,gen bigint,token bigint,request uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r private.matching_rounds;o private.operational_rounds;p private.operational_releases;data jsonb;t timestamptz;
 release uuid:=gen_random_uuid();cid uuid;pair jsonb;m record;request_hash_value text;begin
 perform private.lifecycle_gate();perform private.operational_guard(rid);
 select * into r from private.matching_rounds where id=rid for update;
 select * into o from private.operational_rounds where round_id=rid for update;
 request_hash_value:=private.worker_hash(jsonb_build_array(rid,worker_id,gen,token,request,o.input_digest,o.result_digest));
 select * into p from private.operational_releases where round_id=rid;
 if found then
  if p.request_hash is distinct from request_hash_value or p.request_id is distinct from request then raise exception using errcode='22023';end if;
  return jsonb_build_object('status','completed','release_id',p.id,'admitted_at',p.admitted_at,'expires_at',p.expires_at,'pair_count',p.pair_count);
 end if;
 if o.state<>'ready' or request is distinct from o.request_id or row(o.worker,o.generation,o.fence) is distinct from row(worker_id,gen,token)
 or o.lease_until is null or o.lease_until<=clock_timestamp() then raise exception using errcode='40001';end if;
 -- Gate -> round -> ordered participation/safety -> ordered relationships. No solve under lock.
 perform 1 from private.matching_participation where user_id in(select user_id from private.operational_inputs where round_id=rid) order by user_id for update;
 perform 1 from private.matching_account_state where user_id in(select user_id from private.operational_inputs where round_id=rid) order by user_id for update;
 perform 1 from private.conversations where user_low in(select user_id from private.operational_inputs where round_id=rid)
  or user_high in(select user_id from private.operational_inputs where round_id=rid) order by id for update;
 perform 1 from private.daily_matches where user_low in(select user_id from private.operational_inputs where round_id=rid)
  or user_high in(select user_id from private.operational_inputs where round_id=rid) order by id for update;
 for m in select id from private.daily_matches where state='open' and expires_at<=private.operational_now(rid)
  and round_id<>rid and private.operational_origin(release_id)
  and user_low in(select user_id from private.operational_inputs where round_id=rid) order by conversation_id loop
  perform private.synthetic_finalize_one(m.id);
 end loop;
 data:=private.operational_payload(rid);
 if private.worker_hash(data)<>o.input_digest then
  update private.operational_rounds set state='new',generation=generation+1,lease_until=null,payload=null,result=null,input_digest=null,result_digest=null,request_id=null where round_id=rid;
  return jsonb_build_object('status','recompute');
 end if;
 perform private.precompute_validate(data,o.result);
 -- Admission, sampled after the gates/locks/validation. NOT commit visibility time.
 t:=private.operational_now(rid);
 if t<r.planned_publish_at or t>=r.stale_at or o.lease_until<=clock_timestamp() then raise exception using errcode='22023',message='Publication admission closed';end if;
 insert into private.operational_releases values(release,rid,request,request_hash_value,gen,token,t,private.round_deadline(rid,t),
  jsonb_array_length(o.result->'pairs'),o.input_digest,o.result_digest);
 for pair in select value from jsonb_array_elements(o.result->'pairs') order by value->>0,value->>1 loop
  cid:=gen_random_uuid();
  insert into private.conversations(id,user_low,user_high) values(cid,(pair->>0)::uuid,(pair->>1)::uuid);
  insert into private.daily_matches(round_id,conversation_id,user_low,user_high,release_id,published_at,state)
   values(rid,cid,(pair->>0)::uuid,(pair->>1)::uuid,release,t,'open');
 end loop;
 update private.operational_rounds set state='completed',lease_until=null where round_id=rid;
 update private.matching_rounds set state='completed',published_at=t,completed_at=t,eligible_count=(data->>'eligible_count')::integer,
  pair_count=jsonb_array_length(o.result->'pairs'),edge_count=jsonb_array_length(data->'edges'),validation_status='passed' where id=rid;
 perform private.operational_reconcile(rid);
 insert into private.matching_events(round_id,stage,state,eligible_count,edge_count,pair_count,validation_status)
 values(rid,'publish','succeeded',(data->>'eligible_count')::integer,jsonb_array_length(data->'edges'),jsonb_array_length(o.result->'pairs'),'passed');
 return jsonb_build_object('status','completed','release_id',release,'admitted_at',t,'expires_at',private.round_deadline(rid,t),'pair_count',jsonb_array_length(o.result->'pairs'));
end$$;
create function private.operational_finish_failed(rid uuid,cancelled boolean default false) returns void language plpgsql security definer set search_path='' as $$begin
 perform private.lifecycle_gate();perform private.operational_guard(rid);
 perform 1 from private.matching_rounds where id=rid for update;
 perform 1 from private.operational_rounds where round_id=rid for update;
 if exists(select 1 from private.operational_releases where round_id=rid) then raise exception using errcode='22023';end if;
 update private.operational_rounds set state=case when cancelled then 'cancelled' else 'failed' end,lease_until=null where round_id=rid and state not in('failed','cancelled');
 perform private.operational_reconcile(rid);
end$$;
create function private.operational_finalize(rid uuid) returns void language plpgsql security definer set search_path='' as $$declare m record;begin
 perform private.lifecycle_gate();perform private.operational_guard(rid);
 perform 1 from private.matching_rounds where id=rid for update;
 for m in select id from private.daily_matches where round_id=rid order by conversation_id loop perform private.synthetic_finalize_one(m.id);end loop;
end$$;
create function private.operational_complete_check() returns trigger language plpgsql security definer set search_path='' as $$begin
 if new.pair_count<>(select count(*) from private.published_assignments where release_id=new.id)
 or new.pair_count<>(select count(*) from private.daily_matches where release_id=new.id)
 or not exists(select 1 from private.operational_rounds where round_id=new.round_id and state='completed')
 or (select count(*) from private.operational_outcomes where round_id=new.round_id)<>(select count(*) from private.operational_inputs where round_id=new.round_id) then
  raise exception using errcode='23514',message='Incomplete atomic publication';end if;return null;
end$$;
create constraint trigger operational_complete_check after insert on private.operational_releases deferrable initially deferred
 for each row execute function private.operational_complete_check();

do $$declare f record;begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname like 'operational_%' loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role,matching_shadow_worker,photo_storage_backend,matching_contract_worker',f.signature);
 end loop;
end$$;
grant execute on function private.operational_claim(uuid,uuid,text),private.operational_store(uuid,uuid,bigint,bigint,uuid,jsonb),
 private.operational_publish(uuid,uuid,bigint,bigint,uuid),private.operational_reconcile(uuid),
 private.operational_finalize(uuid) to matching_contract_worker;
