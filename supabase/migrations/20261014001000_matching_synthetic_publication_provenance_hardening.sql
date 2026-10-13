select pg_advisory_xact_lock(2101,1);
create or replace function private.synthetic_publication_provenance(rid uuid) returns void
language plpgsql security definer set search_path='' as $$
declare s private.matching_shadow_scopes;floor_at timestamptz;begin
 select * into s from private.matching_shadow_scopes where round_id=rid;
 select fixture_floor into floor_at from private.synthetic_publication_boundary where singleton;
 if floor_at is null or not exists(select 1 from private.synthetic_publication_scopes where round_id=rid)
 or s.round_id is null or s.fixture_started_at<floor_at or s.baseline<>'new_synthetic_zero'
 or cardinality(s.fixture_users)>26 or cardinality(s.fixture_users)<1
 or cardinality(s.fixture_users)<>(select count(distinct u) from unnest(s.fixture_users) u)
 or exists(select 1 from unnest(s.fixture_users) u left join auth.users a on a.id=u
   where a.id is null or a.created_at is null or a.created_at<s.fixture_started_at
   or a.created_at<floor_at or a.email is distinct from u::text||'@worker-fixture.invalid') then
  raise exception using errcode='42501',message='Registered new synthetic scope required.';
 end if;
end$$;
