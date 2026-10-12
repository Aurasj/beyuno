-- Sanitized, fenced completion/failure metadata; no release or fairness writes.
create function private.worker_record_attempt(rid uuid,worker uuid,gen bigint,fence bigint,category text,duration bigint)
returns void language plpgsql security definer set search_path='' as $$
declare r private.matching_rounds; o private.matching_operations; inp private.matching_shadow_inputs;
begin
 perform private.worker_guard();
 if duration is null or duration<0 or duration>60000 or category is not null and category not in('input','capacity','solver','validation','worker','database') then
  raise exception using errcode='22023',message='Invalid diagnostic category.'; end if;
 select * into r from private.matching_rounds where id=rid for update;
 if not exists(select 1 from private.matching_shadow_scopes where round_id=rid) then raise exception using errcode='22023',message='Synthetic scope required.'; end if;
 if gen is null then
  -- Input/capacity failure before claim: diagnostic only, never cancel another lease.
  if category not in('input','capacity') then raise exception using errcode='22023',message='Preclaim category required.'; end if;
  insert into private.matching_events(round_id,stage,state,eligible_count,edge_count,pair_count,duration_ms,failure_category,validation_status)
   values(rid,'snapshot','failed',0,0,0,duration,category,'failed');
  return;
 end if;
 select * into o from private.matching_operations where round_id=rid and stage='solve' and generation=gen for update;
 if gen is distinct from r.input_generation or o.lease_owner is distinct from worker or o.fencing_token is distinct from fence then
  raise exception using errcode='40001',message='Obsolete diagnostic owner.'; end if;
 if category is not null then
  if o.state<>'leased' or o.lease_until<=clock_timestamp() then return; end if;
  update private.matching_operations set state=case when attempts>=3 then 'terminal_failed' else 'retryable_failed' end,failure_category=category where id=o.id;
 elsif o.state<>'succeeded' then raise exception using errcode='22023',message='Committed proposal required.';
 end if;
 select * into inp from private.matching_shadow_inputs where round_id=rid and generation=gen;
 insert into private.matching_events(round_id,operation_id,stage,state,eligible_count,edge_count,pair_count,duration_ms,failure_category,validation_status)
 values(rid,o.id,'solve',case when category is null then 'succeeded' else 'failed' end,
  jsonb_array_length(inp.payload->'candidates'),jsonb_array_length(inp.payload->'edges'),0,duration,category,case when category is null then 'passed' else 'failed' end);
end $$;
revoke all on function private.worker_record_attempt(uuid,uuid,bigint,bigint,text,bigint) from public,anon,authenticated,service_role;
grant execute on function private.worker_record_attempt(uuid,uuid,bigint,bigint,text,bigint) to matching_shadow_worker;
