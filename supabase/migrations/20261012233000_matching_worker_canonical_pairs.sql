-- JSONB array containment is order-insensitive. Require canonical endpoints
-- independently in PostgreSQL as well as in the worker validator.
create or replace function private.worker_store(rid uuid,worker uuid,gen bigint,fence bigint,request uuid,result_text text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r private.matching_rounds; o private.matching_operations; inp private.matching_shadow_inputs; old private.matching_shadow_proposals;
 result jsonb; pairs jsonb; used text[]; v jsonb; wait_sum bigint:=0; recent_sum bigint:=0; scarcity bigint:=0; n integer; rd text;
begin
 perform private.worker_guard();
 select * into r from private.matching_rounds where id=rid for update;
 if gen is distinct from r.input_generation then raise exception using errcode='40001',message='Obsolete generation.'; end if;
 if request is null or octet_length(result_text)>65536 then raise exception using errcode='22023',message='Invalid result envelope.'; end if;
 result:=result_text::jsonb; rd:=private.worker_hash(result);
 select * into o from private.matching_operations where round_id=rid and stage='solve' and generation=gen for update;
 select * into old from private.matching_shadow_proposals where round_id=rid and generation=gen;
 if found then
  if old.request_id=request and old.result_digest=rd and old.fencing_token=fence and o.lease_owner=worker and old.invalidated_at is null then
   return jsonb_build_object('status','stored','digest',rd,'generation',gen);
  end if;
  raise exception using errcode='40001',message='Conflicting proposal retry.';
 end if;
 if o.state is distinct from 'leased' or o.lease_owner is distinct from worker or o.fencing_token is distinct from fence or o.lease_until<=clock_timestamp() then
  raise exception using errcode='40001',message='Lease lost.'; end if;
 select * into inp from private.matching_shadow_inputs where round_id=rid and generation=gen;
 if inp.digest<>private.worker_hash(private.worker_dataset(rid)) or inp.evidence_digest<>private.worker_evidence(rid) then
  raise exception using errcode='40001',message='Graph changed; revalidate generation.'; end if;
 pairs:=result->'pairs'; n:=jsonb_array_length(inp.payload->'candidates');
 if jsonb_typeof(pairs) is distinct from 'array' or result-array['pairs','waitingDaysServed','recentMatchesServed','scarcityScore']<>'{}'::jsonb
  or exists(select 1 from jsonb_array_elements(pairs) e where jsonb_typeof(e)<>'array' or jsonb_array_length(e)<>2 or (e->>0)>=(e->>1) or not inp.payload->'edges' @> jsonb_build_array(e)) then
  raise exception using errcode='22023',message='Invalid matching output.'; end if;
 select array_agg(x) into used from jsonb_array_elements(pairs) p cross join lateral jsonb_array_elements_text(p) x;
 if cardinality(used)<>(select count(distinct x) from unnest(used) x) then raise exception using errcode='22023',message='Duplicate matched participant.'; end if;
 for v in select value from jsonb_array_elements(inp.payload->'candidates') where value->>'id'=any(used) loop
  wait_sum:=wait_sum+(v->>'waitingDays')::bigint; recent_sum:=recent_sum+(v->>'recentMatchCount')::bigint;
  scarcity:=scarcity+n-(select count(*) from jsonb_array_elements(inp.payload->'edges') e where e ? (v->>'id'));
 end loop;
 if result->>'waitingDaysServed' is distinct from wait_sum::text or result->>'recentMatchesServed' is distinct from recent_sum::text or result->>'scarcityScore' is distinct from scarcity::text then
  raise exception using errcode='22023',message='Invalid objective totals.'; end if;
 insert into private.matching_shadow_proposals values(rid,gen,o.id,fence,request,rd,result,'blossom-bigint-phase-1.4','feasible_shadow',clock_timestamp(),null);
 update private.matching_operations set state='succeeded' where id=o.id;
 insert into private.matching_events(round_id,operation_id,stage,state,eligible_count,edge_count,pair_count,validation_status)
 values(rid,o.id,'validate','succeeded',n,jsonb_array_length(inp.payload->'edges'),jsonb_array_length(pairs),'passed');
 return jsonb_build_object('status','stored','digest',rd,'generation',gen);
end $$;

