-- Intentionally simplified LAB MODEL ONLY. No Auth data, real matching or services.
do $$begin if current_setting('cluster_name')<>'d2-atomic-lab-243' or current_user<>'d2_lab_owner' then raise exception 'Lab required';end if;end$$;
create extension if not exists btree_gist;
create schema if not exists lab;
create table if not exists lab.identity (singleton boolean primary key default true check(singleton),name text not null check(name='d2-atomic-lab-243'));
insert into lab.identity values(true,'d2-atomic-lab-243') on conflict do nothing;
create table if not exists lab.rounds (
 id uuid primary key, state text not null default 'private' check(state in ('private','committed','confirmed','future','cancelled')),
 generation bigint not null default 1, fence bigint not null default 1, lease_until timestamptz not null default clock_timestamp()+interval '1 minute',
 pair_count integer not null default 2 check(pair_count=2), receipt uuid unique,
 sampled_at timestamptz, activation_at timestamptz, confirmed_at timestamptz,
 arm_xid xid, stale_at timestamptz not null default clock_timestamp()+interval '1 minute'
);
create table if not exists lab.pairs (round_id uuid references lab.rounds on delete cascade,low_user integer,high_user integer,
 primary key(round_id,low_user,high_user),check(low_user<high_user));
alter table lab.pairs add column if not exists revoked boolean not null default false;
create table if not exists lab.safety (subject integer primary key,revoked boolean not null default false);
insert into lab.safety select n,false from generate_series(1,10) n on conflict do nothing;
create table if not exists lab.intervals (
 id uuid primary key default gen_random_uuid(),round_id uuid not null,user_id integer not null,during tstzrange not null,
 unique(round_id,user_id),exclude using gist(user_id with =,during with &&)
);

create or replace function lab.stage(rid uuid) returns void language plpgsql set search_path='' as $$
begin
 perform pg_advisory_xact_lock(243,1);
 insert into lab.rounds(id) values(rid);
 insert into lab.pairs(round_id,low_user,high_user) values(rid,1,2),(rid,3,4);
end$$;
create or replace function lab.mark(rid uuid,mode text,gen bigint,token bigint,request uuid,activate timestamptz default null)
returns uuid language plpgsql set search_path='' as $$
declare r lab.rounds;t timestamptz;
begin
 perform pg_advisory_xact_lock(243,1);select * into r from lab.rounds where id=rid for update;
 if r.id is null or gen is null or token is null or request is null then raise exception using errcode='22023',message='Known lab round and receipt required';end if;
 if r.receipt is not null and r.receipt=request and r.generation=gen and r.fence=token then return r.receipt;end if;
 t:=clock_timestamp();
 if r.state<>'private' or r.generation<>gen or r.fence<>token or r.lease_until<=t then raise exception using errcode='40001',message='Stale lab claim';end if;
 if (select count(*) from lab.pairs where round_id=rid)<>r.pair_count then raise exception using errcode='22023',message='Incomplete batch';end if;
 if t>r.stale_at or (activate is not null and (activate<=t or activate>r.stale_at)) then raise exception using errcode='22023',message='Stale activation';end if;
 if exists(select 1 from lab.pairs p join lab.safety s on s.subject in(p.low_user,p.high_user) where p.round_id=rid and s.revoked) then raise exception using errcode='42501',message='Safety veto';end if;
 if mode not in ('committed','future') or (mode='future')<>(activate is not null) then raise exception using errcode='22023',message='Invalid model';end if;
 update lab.rounds set state=mode,receipt=request,sampled_at=t,activation_at=activate,arm_xid=pg_current_xact_id()::text::xid where id=rid;
 return request;
end$$;
create or replace function lab.confirm(rid uuid) returns void language plpgsql set search_path='' as $$
begin
 perform pg_advisory_xact_lock(243,1);
 update lab.rounds set state='confirmed',confirmed_at=clock_timestamp(),arm_xid=pg_current_xact_id()::text::xid where id=rid and state='committed';
 if not found then raise exception using errcode='22023',message='No unconfirmed model';end if;
end$$;
create or replace function lab.authorized_count(rid uuid,observed_at timestamptz default clock_timestamp(),require_gate boolean default false)
returns integer language plpgsql volatile set search_path='' as $$
declare r lab.rounds;p timestamptz;
begin
 -- C can require the actual application's admission gate; B's model omits it.
 if require_gate then perform pg_advisory_xact_lock(243,1);observed_at:=clock_timestamp();end if;
 select * into r from lab.rounds where id=rid;
 if r.id is null or r.state in ('private','cancelled') or (select count(*) from lab.pairs where round_id=rid)<>r.pair_count then return 0;end if;
 p:=case r.state when 'future' then r.activation_at when 'confirmed' then r.confirmed_at else r.sampled_at end;
 -- The deliberately evaluated naive B check. W<A is NOT certified M<A.
 if r.state='future' and not coalesce(pg_xact_commit_timestamp(r.arm_xid)<p,false) then return 0;end if;
 if observed_at<p or observed_at>=((p at time zone 'UTC')+interval '24 hours') at time zone 'UTC' then return 0;end if;
 return (select count(*) from lab.pairs x where x.round_id=rid and not x.revoked and not exists(select 1 from lab.safety s where s.subject in(x.low_user,x.high_user) and s.revoked));
end$$;
create or replace function lab.veto(subject_id integer) returns void language plpgsql set search_path='' as $$
declare t timestamptz;
begin
 perform pg_advisory_xact_lock(243,1);t:=clock_timestamp();
 update lab.safety set revoked=true where subject=subject_id;
 update lab.pairs set revoked=true where subject_id in(low_user,high_user);
 -- Model cancellation of an unpublished generation; admission/commit crossing A
 -- remains a proof obligation, not a production safety implementation.
 update lab.rounds r set state='cancelled',generation=generation+1 where state in ('private','future')
 and (activation_at is null or t<activation_at) and exists(select 1 from lab.pairs p where p.round_id=r.id and subject_id in(p.low_user,p.high_user));
end$$;
create or replace function lab.cutoff_eligible(uid integer,d date) returns boolean language sql set search_path='' as $$
 select not exists(select 1 from lab.intervals where user_id=uid and during @> ((d+time '19:55') at time zone 'Europe/Bucharest') and upper(during)>((d+time '20:00') at time zone 'Europe/Bucharest'))
$$;

do $$declare n text;f record;begin
 if not exists(select 1 from pg_roles where rolname='d2_lab_browser') then create role d2_lab_browser nologin;end if;
 foreach n in array array['identity','rounds','pairs','safety','intervals'] loop
  execute format('alter table lab.%I enable row level security',n);
  execute format('revoke all on lab.%I from public,d2_lab_browser',n);
 end loop;
 for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace ns on ns.oid=p.pronamespace where ns.nspname='lab' loop
  execute format('revoke all on function %s from public,d2_lab_browser',f.sig);
 end loop;
end$$;
revoke all on schema lab from public,d2_lab_browser;
