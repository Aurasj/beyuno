select pg_advisory_xact_lock(2101,1);
create function private.synthetic_publication_before_source() returns trigger
language plpgsql security definer set search_path='' as $$
declare a jsonb;b jsonb;ids uuid[];rid uuid;begin
 -- Private matching tables only. Legacy/real-user rows return untouched before
 -- any new gate or state operation. Existing statement gates already precede locks.
 -- This makes A server-clock driven, independent of which member first opens UI.
 a:=case when tg_op<>'DELETE' then to_jsonb(new) else '{}'::jsonb end;
 b:=case when tg_op<>'INSERT' then to_jsonb(old) else '{}'::jsonb end;
 ids:=array(select distinct value::uuid from jsonb_each_text(a||b)
  where key in ('id','user_id','blocker_id','blocked_id','user_low','user_high'));
 if not exists(select 1 from private.synthetic_publications p
 join private.matching_shadow_scopes s on s.round_id=p.round_id
 join private.synthetic_publication_scopes ps on ps.round_id=p.round_id
 where p.state='scheduled' and s.fixture_users && ids) then
  if tg_op='DELETE' then return old;end if;return new;
 end if;
 perform private.lifecycle_gate();
 for rid in select p.round_id from private.synthetic_publications p join private.matching_shadow_scopes s on s.round_id=p.round_id
 where p.state='scheduled' and s.fixture_users && ids and private.synthetic_publication_now(p.round_id)>=p.activation_at order by p.round_id loop
  perform private.synthetic_publication_admit(rid);
 end loop;
 if tg_op='DELETE' then return old;end if;return new;
end$$;
revoke all on function private.synthetic_publication_before_source() from public,anon,authenticated,service_role,matching_shadow_worker;
do $$declare t text;begin
 foreach t in array array['private.matching_input_heads','private.matching_participation',
 'private.matching_account_state','private.user_blocks','private.matching_round_consents','private.connections',
 'private.daily_matches','private.pair_history','private.published_assignments'] loop
  execute format('create trigger zz_synthetic_publication_before_source before insert or update or delete on %s for each row execute function private.synthetic_publication_before_source()',t);
 end loop;
end$$;
