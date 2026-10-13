-- Isolated failure analogue, not the application schema or a production endpoint.
do $$begin if current_setting('cluster_name')<>'d2-atomic-lab-243' or current_user<>'d2_lab_owner' then raise exception 'Lab required';end if;end$$;
create schema if not exists lab245;
create table if not exists lab245.rounds (
 id uuid primary key,receipt uuid unique not null,state text not null check(state in ('scheduled','active','failed')),
 a timestamptz not null,e timestamptz not null,stale timestamptz not null,scheduled_xid xid8 not null,observed_at timestamptz,
 check(e-a=interval '86400 seconds'),check(a<=stale)
);
create table if not exists lab245.pairs(round_id uuid references lab245.rounds on delete restrict,n integer,primary key(round_id,n));
create or replace function lab245.schedule(rid uuid,request uuid,lead integer,stale_seconds integer) returns uuid
language plpgsql set search_path='' as $$declare t timestamptz;r lab245.rounds;begin
 perform pg_advisory_xact_lock(245,1);
 select * into r from lab245.rounds where id=rid;
 if found then if r.receipt<>request then raise exception using errcode='40001';end if;return r.receipt;end if;
 t:=clock_timestamp();
 insert into lab245.rounds values(rid,request,'scheduled',t+make_interval(secs=>lead),t+make_interval(secs=>lead+86400),t+make_interval(secs=>stale_seconds),pg_current_xact_id(),null);
 insert into lab245.pairs values(rid,1),(rid,2);return request;
end$$;
create or replace function lab245.authorize(rid uuid) returns integer language plpgsql set search_path='' as $$
declare r lab245.rounds;t timestamptz;begin
 perform pg_advisory_xact_lock(245,1);select * into r from lab245.rounds where id=rid for update;t:=clock_timestamp();
 if r.id is null or t<r.a or t>=r.e or r.state='failed' then return 0;end if;
 if r.state='scheduled' then
  if t>r.stale then update lab245.rounds set state='failed' where id=rid;return 0;end if;
  if not pg_visible_in_snapshot(r.scheduled_xid,pg_current_snapshot()) or (select count(*) from lab245.pairs where round_id=rid)<>2 then return 0;end if;
  update lab245.rounds set state='active',observed_at=t where id=rid;
 end if;
 return 2;
end$$;
alter table lab245.rounds enable row level security;
alter table lab245.pairs enable row level security;
revoke all on schema lab245 from public,d2_lab_browser;
revoke all on all tables in schema lab245 from public,d2_lab_browser;
revoke all on all functions in schema lab245 from public,d2_lab_browser;
