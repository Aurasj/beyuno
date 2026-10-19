-- Phase 4.2 preparation only. No cron, LOGIN role, production enablement or backfill.
select pg_advisory_xact_lock(2101,1);
-- Admission mutations join the same serialization protocol as publication.
create trigger beta_admission_gate before insert or update or delete on private.beta_admissions
 for each statement execute function private.matching_write_gate();
create trigger beta_admission_revision before update on private.beta_admissions
 for each row execute function private.matching_bump_revision();
-- matching_bump_revision also assigns updated_at; keep that audit instant private.
alter table private.beta_admissions add column updated_at timestamptz not null default clock_timestamp();
create trigger zzzz_beta_setup after insert or update on private.matching_account_state
 for each row execute function private.beta_setup_capture();

create or replace function private.operational_input_integrity(u uuid,cutoff timestamptz) returns void language plpgsql security definer set search_path='' as $$
declare h private.matching_input_heads;begin
 select * into h from private.matching_input_heads where user_id=u;
 if h.user_id is null or cutoff<=(select enabled_at from private.matching_history_epoch)
 or (select count(*) from private.matching_input_versions where user_id=u)<>h.version
 or (select max(version) from private.matching_input_versions where user_id=u)<>h.version
 or not exists(select 1 from private.matching_input_versions where user_id=u and version=1 and admitted_at=h.first_admitted_at)
 or not exists(select 1 from private.matching_input_versions where user_id=u and version=h.version and facts=private.matching_current_facts(u))
 or exists(select 1 from (select admitted_at,lag(admitted_at) over(order by version) previous from private.matching_input_versions where user_id=u) x where previous>admitted_at) then
 raise exception using errcode='22023',message='Incomplete matching input history';end if;
end$$;
alter function private.operational_payload(uuid) rename to beta_payload_core;
create function private.operational_payload(rid uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid;cutoff timestamptz;begin
 select cutoff_at into cutoff from private.matching_rounds where id=rid;
 for u in select user_id from private.operational_roster(rid) loop perform private.operational_input_integrity(u,cutoff);end loop;
 return private.beta_payload_core(rid);
end$$;

alter function public.get_my_daily_matching() set schema private;
alter function private.get_my_daily_matching() rename to beta_daily_status_core;
create function public.get_my_daily_matching() returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid;value jsonb;begin
 u:=private.matching_verified_user();perform private.lifecycle_gate();
 value:=private.beta_daily_status_core();
 if not exists(select 1 from private.matching_account_state where user_id=u and suspended_at is null and deleting_at is null and not safety_excluded)
 or not exists(select 1 from public.profiles where id=u and onboarding_completed_at is not null
 and birth_date<=((clock_timestamp() at time zone 'Europe/Bucharest')::date-interval '18 years')::date)
 then return value||jsonb_build_object('state','setup','conversation_id',null);end if;
 return value;
end$$;

create table private.matching_worker_failures (
 id bigint generated always as identity primary key,
 round_id uuid not null references private.operational_rounds(round_id) on delete restrict,
 generation bigint not null,fence bigint not null,
 category text not null check(category in('input','capacity','solver','validation','worker','database')),
 occurred_at timestamptz not null default clock_timestamp(),
 unique(round_id,generation,fence,category)
);
alter table private.matching_worker_failures enable row level security;
revoke all on private.matching_worker_failures from public,anon,authenticated,service_role,matching_contract_worker,photo_storage_backend,matching_shadow_worker;
create index matching_worker_failures_round on private.matching_worker_failures(round_id,occurred_at);
create function private.matching_record_failure(rid uuid,gen bigint,token bigint,category_value text) returns void language plpgsql security definer set search_path='' as $$begin
 perform private.lifecycle_gate();perform private.operational_guard(rid);
 if not exists(select 1 from private.operational_rounds where round_id=rid and generation=gen and fence=token and state in('leased','ready')) then raise exception using errcode='40001';end if;
 insert into private.matching_worker_failures(round_id,generation,fence,category) values(rid,gen,token,category_value) on conflict do nothing;
end$$;

-- One bounded iteration. root is accepted only for an owner-registered synthetic
-- scope. NULL selects the separately initialized clean environment, never fixtures.
create function private.matching_automation_tick(root uuid default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare sid uuid;rid uuid;d date;t timestamptz;r private.matching_rounds;o private.operational_rounds;m record;begin
 perform private.lifecycle_gate();
 if current_setting('role')<>'matching_contract_worker' and not(session_user='postgres' and current_setting('role')='none') then raise exception using errcode='42501';end if;
 if root is not null then
 perform private.operational_guard(root);
 select scope_id into sid from private.operational_rounds where round_id=root and mode='contract_test';
 if sid is null then raise exception using errcode='42501';end if;
 t:=private.operational_now(root);
 else t:=clock_timestamp();end if;
 d:=(t at time zone 'Europe/Bucharest')::date;
 -- Expiration resolution continues even while admission of NEW rounds is disabled.
 for m in select dm.id from private.daily_matches dm join private.operational_rounds op on op.round_id=dm.round_id
 where dm.state='open' and dm.expires_at<=t and ((root is null and op.mode='production') or (sid is not null and op.scope_id=sid))
 order by dm.conversation_id limit 32 loop
 perform private.synthetic_finalize_one(m.id);
 end loop;
 if root is null and (not(select clean_initialized from private.beta_environment where singleton)
 or not(select production_enabled from private.operational_boundary where singleton)) then return jsonb_build_object('status','disabled');end if;
 if t<(d+time '19:55') at time zone 'Europe/Bucharest' then return jsonb_build_object('status','waiting');end if;
 select * into r from private.matching_rounds where round_date=d for update;
 if r.id is null then
 if root is not null or t>=(d+time '22:00') at time zone 'Europe/Bucharest' then return jsonb_build_object('status','waiting');end if;
 insert into private.matching_rounds(round_date,policy_version,deadline_policy) values(d,'phase-4.0-operational','daily-fixed-expiration-v2') returning * into r;
 insert into private.operational_rounds(round_id,mode) values(r.id,'production');
 end if;
 select * into o from private.operational_rounds where round_id=r.id for update;
 if o.round_id is null or (root is not null and o.scope_id is distinct from sid) or (root is null and o.mode<>'production') then raise exception using errcode='42501';end if;
 rid:=r.id;
 if o.state in('completed','failed','cancelled') then return jsonb_build_object('status',o.state,'round_id',rid);end if;
 -- At the gate, a legitimately admitted publisher has either committed or rolled
 -- back before this transaction can terminalize its round. Clock alone never
 -- manufactures an unmatched result.
 if t>=r.stale_at or o.attempts>=10 then
 perform private.operational_finish_failed(rid,false);
 return jsonb_build_object('status','failed','round_id',rid);
 end if;
 if o.state='ready' and o.lease_until>clock_timestamp() then
 return jsonb_build_object('status','ready','round_id',rid,'admission_open',t>=r.planned_publish_at,
 'worker',o.worker,'generation',o.generation,'fence',o.fence,'request_id',o.request_id);
 end if;
 if o.lease_until>clock_timestamp() then return jsonb_build_object('status','busy','round_id',rid);end if;
 return jsonb_build_object('status','prepare','round_id',rid);
end$$;

do $$declare f record;begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private'
 and (p.proname in('operational_payload','beta_payload_core','beta_daily_status_core','matching_record_failure','matching_automation_tick')) loop
 execute format('revoke all on function %s from public,anon,authenticated,service_role,matching_shadow_worker,photo_storage_backend,matching_contract_worker',f.signature);
 end loop;
end$$;
revoke all on function public.get_my_daily_matching() from public,anon,service_role;
grant execute on function public.get_my_daily_matching() to authenticated;
grant execute on function private.matching_automation_tick(uuid),private.matching_record_failure(uuid,bigint,bigint,text) to matching_contract_worker;
