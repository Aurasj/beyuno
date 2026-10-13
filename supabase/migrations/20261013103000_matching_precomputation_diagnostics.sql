-- Fenced, bounded precompute failure/duration diagnostics; no release authority.
select pg_advisory_xact_lock(2101,1);
create function private.worker_precompute_record(rid uuid,worker uuid,rev bigint,fence bigint,category text,duration bigint)
returns void language plpgsql security definer set search_path='' as $$
declare p private.matching_precomputations; o private.matching_operations;
begin
 perform private.worker_guard(); perform 1 from private.matching_rounds where id=rid for update;
 if duration is null or duration<0 or duration>60000 or (category is not null and category not in ('input','capacity','solver','validation','worker','database')) then
  raise exception using errcode='22023',message='Invalid checkpoint diagnostic.'; end if;
 select * into p from private.matching_precomputations where round_id=rid for update;
 select * into o from private.matching_operations where round_id=rid and stage='precompute' and generation=rev for update;
 if p.dirty_revision is distinct from rev or o.lease_owner is distinct from worker or o.fencing_token is distinct from fence then
  raise exception using errcode='40001',message='Obsolete diagnostic owner.'; end if;
 if category is null then
  if o.state<>'succeeded' then raise exception using errcode='22023',message='Committed artifact required.'; end if;
 else
  if o.state<>'leased' or o.lease_until<=clock_timestamp() then return; end if;
  update private.matching_operations set state=case when attempts>=3 then 'terminal_failed' else 'retryable_failed' end,failure_category=category where id=o.id;
 end if;
 insert into private.matching_events(round_id,operation_id,stage,state,eligible_count,edge_count,pair_count,duration_ms,failure_category,validation_status)
 values(rid,o.id,'precompute',case when category is null then 'succeeded' else 'failed' end,jsonb_array_length(p.payload->'candidates'),jsonb_array_length(p.payload->'edges'),
  case when category is null then jsonb_array_length(p.result->'pairs') else 0 end,duration,category,case when category is null then 'passed' else 'failed' end);
end $$;
revoke all on function private.worker_precompute_record(uuid,uuid,bigint,bigint,text,bigint) from public,anon,authenticated,service_role,matching_shadow_worker;
grant execute on function private.worker_precompute_record(uuid,uuid,bigint,bigint,text,bigint) to matching_shadow_worker;
