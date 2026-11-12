-- Candidate59. Source preparation only; installation does NOT authorize a round.
begin;
select pg_advisory_xact_lock(2101,1);
-- The original CHECK(NOT production_enabled), row and historical receipts remain.
create table private.production_round_permits (
 round_date date primary key, approval_id uuid not null unique,
 cohort uuid[] not null check(cardinality(cohort) between 2 and 32 and array_position(cohort,null) is null),
 evidence_digest text not null check(evidence_digest ~ '^[a-f0-9]{64}$'),
 authorized_at timestamptz not null default clock_timestamp(), revoked_at timestamptz,
 check(revoked_at is null or revoked_at>=authorized_at)
);
alter table private.production_round_permits enable row level security;
revoke all on private.production_round_permits from public,anon,authenticated,service_role,matching_contract_worker;

create function private.production_release_enabled() returns boolean
language sql volatile security definer set search_path='' as $$
 select coalesce((select true from private.production_round_permits p
 where p.round_date=(clock_timestamp() at time zone 'Europe/Bucharest')::date and p.revoked_at is null
 and clock_timestamp()<(p.round_date+time '22:00') at time zone 'Europe/Bucharest'
 and exists(select 1 from private.operational_boundary where singleton and not production_enabled)
 and exists(select 1 from private.beta_environment where singleton and clean_initialized)
 and p.cohort=array(select a.user_id from private.beta_admissions a where a.scope_id is null and a.revoked_at is null order by a.user_id)
 ),false)
$$;

create function private.production_permit_guard() returns trigger
language plpgsql security definer set search_path='' as $$begin
 perform private.beta_owner();perform private.lifecycle_gate();
 if tg_op<>'UPDATE' or old.revoked_at is not null or new.revoked_at is null
 or row(new.round_date,new.approval_id,new.cohort,new.evidence_digest,new.authorized_at)
 is distinct from row(old.round_date,old.approval_id,old.cohort,old.evidence_digest,old.authorized_at)
 then raise exception using errcode='42501',message='Release permit history is immutable';end if;
 return new;
end$$;
create trigger production_permit_history before update or delete on private.production_round_permits
 for each row execute function private.production_permit_guard();

create function private.authorize_production_round(day date,users uuid[],approval uuid,evidence text,confirmation text)
returns void language plpgsql security definer set search_path='' as $$
declare cohort_value uuid[];t timestamptz;begin
 perform private.beta_owner();perform private.lifecycle_gate();t:=clock_timestamp();
 if confirmation is distinct from 'owner-approved-invited-beta-round' or approval is null or evidence is null or evidence !~ '^[a-f0-9]{64}$'
 or day is null or users is null or cardinality(users) not between 2 and 32 or array_position(users,null) is not null
 or day not between (t at time zone 'Europe/Bucharest')::date and (t at time zone 'Europe/Bucharest')::date+1
 or t>=(day+time '19:55') at time zone 'Europe/Bucharest'
 then raise exception using errcode='22023',message='Bounded pre-cutoff owner approval required';end if;
 select array_agg(u order by u) into cohort_value from (select distinct unnest(users) as u) s;
 if cardinality(cohort_value)<>cardinality(users)
 or not exists(select 1 from private.operational_boundary where singleton and not production_enabled)
 or not exists(select 1 from private.beta_environment where singleton and clean_initialized)
 or cohort_value is distinct from array(select a.user_id from private.beta_admissions a where a.scope_id is null and a.revoked_at is null order by a.user_id)
 or (select count(*) from auth.users u join private.beta_account_origins o on o.user_id=u.id cross join private.beta_environment e
 where u.id=any(cohort_value) and o.recorded_at>=e.initialized_at and u.email_confirmed_at is not null
 and not u.is_anonymous and u.deleted_at is null and (u.banned_until is null or u.banned_until<=t))<>cardinality(cohort_value)
 then raise exception using errcode='42501',message='Exact invited cohort or clean provenance unavailable';end if;
 -- INSERT only: never reactivate/rewrite a date, even after a revoked attempt.
 insert into private.production_round_permits(round_date,approval_id,cohort,evidence_digest)
 values(day,approval,cohort_value,evidence);
end$$;
create function private.revoke_production_round(approval uuid) returns void
language plpgsql security definer set search_path='' as $$begin
 perform private.beta_owner();perform private.lifecycle_gate();
 if not exists(select 1 from private.production_round_permits where approval_id=approval) then raise exception using errcode='22023';end if;
 update private.production_round_permits set revoked_at=clock_timestamp() where approval_id=approval and revoked_at is null;
end$$;
revoke all on function private.production_release_enabled(),private.production_permit_guard(),
 private.authorize_production_round(date,uuid[],uuid,text,text),private.revoke_production_round(uuid)
 from public,anon,authenticated,service_role,matching_contract_worker;

-- Exact six current bodies; no unbounded substring patch across the schema.
-- CREATE OR REPLACE retains function OIDs/owners/ACLs and the original body bytes
-- apart from the seven explicit sealed-flag reads. No algorithm/consent change.
do $patch$ declare x record;body text;definition text;changed text;acl aclitem[];begin
 for x in select * from (values
  ('private.operational_publish_core(uuid,uuid,bigint,bigint,uuid)','ef7f51681dd35a1a9c5ccd3beb6865075a60cb8bcccba516fefaddb9bb1ebf80',1),
  ('private.beta_seed_round_baselines(uuid)','0c8d294ba5b4a7a453dc0c43f70169ad4d8b74d7a985d17bfde95e1f18f9fa35',1),
  ('private.beta_daily_status_core()','da08016beb30ea42de51f7fed63b27166ea8580493e9c542fa54e0e805da874b',2),
  ('private.beta_automation_tick_core(uuid)','42e6c9c92d077fa5a3442128d9e57049afc9ec17c625cf8719ba50019f3d8e80',1),
  ('private.beta_attach_canonical_round()','2c700ebbe410ebec9e708f11e2f697ff52fe87aef85662d449c473de536c9841',1),
  ('private.beta_recovery_tick_core(uuid)','e613de679aa33a2c02f59687eb7760d04c8c8cd51db455f285764897967c6587',1) ) v(signature,source_hash,occurrences) loop
 select prosrc,proacl into body,acl from pg_proc where oid=to_regprocedure(x.signature)
 and prosecdef and pg_get_userbyid(proowner)='postgres' and cardinality(proconfig)=1
 and proconfig && array['search_path=','search_path=""'];
 if body is null or encode(sha256(convert_to(body,'UTF8')),'hex')<>x.source_hash
 or (length(body)-length(replace(body,'(select production_enabled from private.operational_boundary where singleton)','')))
 /length('(select production_enabled from private.operational_boundary where singleton)')<>x.occurrences
 then raise exception 'MATCHING_RELEASE_SOURCE_OR_SECURITY';end if;
 definition:=pg_get_functiondef(to_regprocedure(x.signature));
 changed:=replace(body,'(select production_enabled from private.operational_boundary where singleton)','private.production_release_enabled()');
 execute replace(definition,body,changed);
 if (select prosrc is distinct from changed or proacl is distinct from acl from pg_proc where oid=to_regprocedure(x.signature)) then raise exception 'MATCHING_RELEASE_PATCH_UNCONFIRMED';end if;
 end loop;
 if exists(select 1 from private.production_round_permits) or not exists(select 1 from private.operational_boundary where singleton and not production_enabled)
 then raise exception 'MATCHING_RELEASE_NOT_INERT';end if;
end $patch$;
commit;
