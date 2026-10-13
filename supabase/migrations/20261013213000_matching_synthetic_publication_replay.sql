select pg_advisory_xact_lock(2101,1);
create function private.synthetic_publication_replay(rid uuid) returns jsonb
language plpgsql security definer set search_path='' as $$declare p private.synthetic_publications;begin
 perform private.worker_guard();perform private.synthetic_publication_provenance(rid);
 select * into p from private.synthetic_publications where round_id=rid;
 if p.round_id is null then return null;end if;
 return jsonb_build_object('status',p.state,'release_id',p.release_id,'activation_at',p.activation_at,'expires_at',p.expires_at,'pair_count',p.pair_count);
end$$;
revoke all on function private.synthetic_publication_replay(uuid) from public,anon,authenticated,service_role;
grant execute on function private.synthetic_publication_replay(uuid) to matching_shadow_worker;
