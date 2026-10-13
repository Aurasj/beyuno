-- Phase 2.4.4 isolated research only. Deliberately incomplete candidate protocols.
-- Does not replace Phase 2.4.3 functions or import development records.
do $$begin
 if current_setting('cluster_name')<>'d2-atomic-lab-243' or current_user<>'d2_lab_owner'
 then raise exception 'Isolated lab required';end if;
end$$;
create schema if not exists lab244;
create table if not exists lab244.rounds (
 id uuid primary key, state text not null default 'private'
 check(state in ('private','armed','certified','cancelled')),
 activation_at timestamptz not null, stale_at timestamptz not null,
 expires_at timestamptz generated always as
 (((activation_at at time zone 'UTC')+interval '24 hours') at time zone 'UTC') stored,
 boot_at timestamptz, arm_xid xid, certificate_xid xid, observed_at timestamptz,
 generation bigint not null default 1, fence bigint not null default 1,
 receipt uuid unique, veto_kind text, veto_admitted_at timestamptz,
 check(activation_at<=stale_at)
);
create table if not exists lab244.pairs (
 round_id uuid references lab244.rounds on delete restrict,
 low_user integer not null, high_user integer not null, revoked boolean not null default false,
 primary key(round_id,low_user,high_user),check(low_user<high_user)
);
create function lab244.stage(rid uuid,a timestamptz,stale timestamptz) returns void
language plpgsql set search_path='' as $$begin
 perform pg_advisory_xact_lock(244,1);
 insert into lab244.rounds(id,activation_at,stale_at) values(rid,a,stale);
 insert into lab244.pairs values(rid,1,2,false),(rid,3,4,false);
end$$;
create function lab244.arm(rid uuid,request uuid,gen bigint default 1,token bigint default 1)
returns uuid language plpgsql set search_path='' as $$declare r lab244.rounds;t timestamptz;begin
 perform pg_advisory_xact_lock(244,1);select * into r from lab244.rounds where id=rid for update;
 if r.id is null or request is null or gen is null or token is null then raise exception using errcode='22023';end if;
 if r.generation<>gen or r.fence<>token then raise exception using errcode='40001';end if;
 if r.receipt=request then return r.receipt;end if;
 t:=clock_timestamp();
 if r.state<>'private' or r.activation_at<=t or t>r.stale_at
 or (select count(*) from lab244.pairs where round_id=rid)<>2
 then raise exception using errcode='22023',message='No timely complete lab batch';end if;
 update lab244.rounds set state='armed',receipt=request,boot_at=pg_postmaster_start_time(),
 arm_xid=pg_current_xact_id()::text::xid where id=rid;
 return request;
end$$;
create function lab244.certify(rid uuid) returns void language plpgsql set search_path='' as $$
declare r lab244.rounds;t timestamptz;begin
 perform pg_advisory_xact_lock(244,1);select * into r from lab244.rounds where id=rid for update;
 t:=clock_timestamp();
 if r.id is null or r.state<>'armed' or r.boot_at<>pg_postmaster_start_time() or t>=r.activation_at
 or (select count(*) from lab244.pairs where round_id=rid and not revoked)<>2
 then raise exception using errcode='22023',message='No independent timely readiness';end if;
 update lab244.rounds set state='certified',observed_at=t,
 certificate_xid=pg_current_xact_id()::text::xid where id=rid;
end$$;
-- Measure three gates: none deliberately bypasses uncommitted safety;
-- wait serializes; try fails closed while a writer holds the gate.
-- The certificate predicate is deliberately naive: stamp<A does NOT prove M<A.
create function lab244.authorized_count(rid uuid,gate_mode text default 'none') returns integer
language plpgsql volatile set search_path='' as $$declare r lab244.rounds;t timestamptz;begin
 if gate_mode='wait' then perform pg_advisory_xact_lock(244,1);
 elsif gate_mode='try' then
  if not pg_try_advisory_xact_lock(244,1) then return 0;end if;
 elsif gate_mode<>'none' then raise exception using errcode='22023';end if;
 select * into r from lab244.rounds where id=rid;t:=clock_timestamp();
 if r.id is null or r.state<>'certified' or r.boot_at<>pg_postmaster_start_time()
 or r.observed_at>=r.activation_at
 or not coalesce(pg_xact_commit_timestamp(r.certificate_xid)<r.activation_at,false)
 or t<r.activation_at or t>=r.expires_at
 or (select count(*) from lab244.pairs where round_id=rid)<>2 then return 0;end if;
 return (select count(*) from lab244.pairs where round_id=rid and not revoked);
end$$;
create function lab244.veto(rid uuid,kind text) returns void language plpgsql set search_path='' as $$
declare t timestamptz;r lab244.rounds;begin
 perform pg_advisory_xact_lock(244,1);select * into r from lab244.rounds where id=rid for update;
 if r.id is null or kind not in ('block','pause','restriction') then raise exception using errcode='22023';end if;
 t:=clock_timestamp();
 update lab244.rounds set veto_kind=kind,veto_admitted_at=t,
 state=case when t<activation_at then 'cancelled' else state end,
 generation=generation+case when t<activation_at then 1 else 0 end where id=rid;
 -- Pause after publication affects later enrollment only. Safety revocation is terminal.
 if kind<>'pause' then update lab244.pairs set revoked=true where round_id=rid and low_user=1;end if;
end$$;
alter table lab244.rounds enable row level security;
alter table lab244.pairs enable row level security;
revoke all on schema lab244 from public,d2_lab_browser;
revoke all on all tables in schema lab244 from public,d2_lab_browser;
revoke all on all functions in schema lab244 from public,d2_lab_browser;
