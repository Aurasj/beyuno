-- Phase 4.2 review: disabling NEW production admission must not erase the ability
-- to retrieve an exact already-committed receipt. The seal still rejects every
-- fresh production release. No receipt or timestamp is rewritten.
select pg_advisory_xact_lock(2101,1);
create or replace function private.operational_publish_core(rid uuid,worker_id uuid,gen bigint,token bigint,request uuid) returns jsonb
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
 if exists(select 1 from private.operational_rounds where round_id=rid and mode='production')
 and not(select production_enabled from private.operational_boundary where singleton) then raise exception using errcode='42501',message='Production publication disabled';end if;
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
  and (user_low in(select user_id from private.operational_inputs where round_id=rid) or user_high in(select user_id from private.operational_inputs where round_id=rid)) order by conversation_id loop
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
