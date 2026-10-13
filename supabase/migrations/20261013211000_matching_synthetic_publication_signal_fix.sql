select pg_advisory_xact_lock(2101,1);
create or replace function private.synthetic_publication_invalidate() returns trigger
language plpgsql security definer set search_path='' as $$declare a jsonb;b jsonb;ids uuid[];rid uuid;begin
 a:=case when tg_op<>'DELETE' then to_jsonb(new) else '{}'::jsonb end;
 b:=case when tg_op<>'INSERT' then to_jsonb(old) else '{}'::jsonb end;
 if tg_table_name='matching_input_heads' and tg_op='UPDATE' and a->'version'=b->'version' then return null;end if;
 ids:=array(select distinct value::uuid from jsonb_each_text(a||b) where key in ('user_id','user_low','user_high'));
 for rid in select p.round_id from private.synthetic_publications p join private.matching_shadow_scopes s on s.round_id=p.round_id
 where p.state='scheduled' and s.fixture_users && ids order by p.round_id loop
  perform private.synthetic_publication_cancel(rid);
 end loop;
 return null;
end$$;
