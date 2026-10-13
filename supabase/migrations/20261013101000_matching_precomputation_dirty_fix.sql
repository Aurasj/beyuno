-- Forward-only correction found during rollback-safe synthetic acceptance.
select pg_advisory_xact_lock(2101,1);
create or replace function private.precompute_dirty() returns trigger language plpgsql security definer set search_path='' as $$
declare a jsonb; b jsonb; ids uuid[];
begin
 a:=case when tg_op<>'DELETE' then to_jsonb(new) else '{}'::jsonb end;
 b:=case when tg_op<>'INSERT' then to_jsonb(old) else '{}'::jsonb end;
 if tg_table_name='matching_input_heads' and tg_op='UPDATE' and a->'version'=b->'version' then return null; end if;
 ids:=array(select distinct value::uuid from jsonb_each_text(a||b) where key in ('user_id','user_low','user_high'));
 update private.matching_precomputations p set dirty_revision=dirty_revision+1
 from private.matching_shadow_scopes s where s.round_id=p.round_id and s.fixture_users && ids;
 return null;
end $$;
