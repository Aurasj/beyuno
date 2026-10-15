begin;
create function pg_temp.assert_ok(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Assertion failed: %',label; end if; end $$;
create function pg_temp.reject(statement text, expected text) returns void language plpgsql as $$
begin
 begin execute statement; exception when others then
  if sqlstate=expected then return; end if;
  raise exception 'Expected %, got %: %',expected,sqlstate,sqlerrm;
 end;
 raise exception 'Expected rejection: %',expected;
end $$;
-- Owner-only replacement exists for this rollback transaction, never in migration.
create or replace function private.lifecycle_now() returns timestamptz language sql volatile set search_path='' as $$
 select current_setting('test.lifecycle_clock')::timestamptz $$;
select set_config('test.lifecycle_clock','2040-01-01T18:03:00Z',true);
create function pg_temp.new_user() returns uuid language plpgsql as $$
declare u uuid:=gen_random_uuid(); begin
 insert into auth.users(id,email,email_confirmed_at,is_anonymous,raw_user_meta_data)
 values(u,u::text||'@lifecycle.invalid',clock_timestamp(),false,
 jsonb_build_object('birth_date','1990-01-01','age_confirmed',true,'terms_accepted',true,'terms_version',
 (select version from public.legal_documents where document_type='terms' and is_active)));
 return u;
end $$;
create function pg_temp.fixture(a uuid,b uuid,p timestamptz,released boolean default true) returns uuid language plpgsql as $$
declare r uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); rid uuid:=gen_random_uuid(); d date;
begin
 select coalesce(max(round_date),'2200-01-01'::date)+1 into d from private.matching_rounds;
 insert into private.matching_rounds(id,round_date,policy_version) values(r,d,'phase-2.3-synthetic');
 insert into private.conversations(id,user_low,user_high) values(c,least(a,b),greatest(a,b));
 if released then insert into private.matching_release_receipts values(rid,r,'synthetic_fixture',p); end if;
 insert into private.daily_matches(id,round_id,conversation_id,user_low,user_high,release_id,published_at,state)
 values(m,r,c,least(a,b),greatest(a,b),case when released then rid end,case when released then p end,case when released then 'open' else 'prepared' end);
 return m;
end $$;
create function pg_temp.as_user(u uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true); end $$;

-- All six outcome combinations, vote changes, receipt replay, stable finalization.
do $$ declare a uuid; b uuid; m uuid; c uuid; cid uuid; x integer; ra jsonb; key uuid;
begin
 for x in 1..6 loop
  a:=pg_temp.new_user(); b:=pg_temp.new_user();
  perform set_config('test.lifecycle_clock','2040-01-01T18:03:00Z',true);
  m:=pg_temp.fixture(a,b,private.lifecycle_now());
  select conversation_id into c from private.daily_matches where id=m;
  key:=gen_random_uuid();
  perform pg_temp.as_user(a); execute 'set local role authenticated';
  perform pg_temp.assert_ok(public.get_conversation_summary(c)->>'kind'='temporary','released safe summary');
  if x<>6 then
   ra:=public.set_match_vote(m,case when x in(3,4) then 'let_go' else 'keep' end,0,key);
   perform pg_temp.assert_ok(ra=public.set_match_vote(m,case when x in(3,4) then 'let_go' else 'keep' end,0,key),'lost response retry original receipt');
   perform pg_temp.reject(format('select public.set_match_vote(%L,''let_go'',0,%L)',m,gen_random_uuid()),'40001');
  end if;
  execute 'reset role';
  perform pg_temp.as_user(b); execute 'set local role authenticated';
  perform pg_temp.assert_ok(public.get_my_match_vote(m)->>'revision'='0','peer vote invisible');
  perform pg_temp.assert_ok(public.get_lifecycle_receipt('vote',key) is null,'peer receipt invisible');
  if x<=4 then perform public.set_match_vote(m,case when x in(2,4) then 'let_go' else 'keep' end,0,gen_random_uuid()); end if;
  execute 'reset role';
  perform set_config('test.lifecycle_clock','2040-01-02T18:03:00Z',true);
  perform pg_temp.as_user(a); execute 'set local role authenticated';
  perform pg_temp.reject(format('select public.set_match_vote(%L,''keep'',1,%L)',m,gen_random_uuid()),'42501');
  execute 'reset role';
  perform pg_temp.assert_ok(private.lifecycle_finalize(m)=case when x=1 then 'kept' else 'closed' end,'final outcome');
  perform pg_temp.assert_ok(private.lifecycle_finalize(m)=case when x=1 then 'kept' else 'closed' end,'finalization retry');
  perform pg_temp.assert_ok((select count(*)=case when x=1 then 1 else 0 end from private.connections where origin_match_id=m),'one Connection only mutual Keep');
  perform pg_temp.as_user(a); execute 'set local role authenticated';
  if x<>6 then
   perform pg_temp.assert_ok(public.get_lifecycle_receipt('vote',key)=ra,'receipt survives closure');
   perform pg_temp.assert_ok(public.set_match_vote(m,case when x in(3,4) then 'let_go' else 'keep' end,0,key)=ra,'exact retry after finalization never casts a new vote');
   perform pg_temp.reject(format('select public.set_match_vote(%L,''keep'',99,%L)',m,key),'22023');
  end if;
  if x=1 then
   cid:=(public.get_conversation_summary(c)->>'connection_id')::uuid;
   perform pg_temp.reject(format('select public.end_connection(%L,false,%L)',cid,gen_random_uuid()),'22023');
   key:=gen_random_uuid();
   perform pg_temp.assert_ok(public.end_connection(cid,true,key)='{"closed":true}'::jsonb,'unilateral closure');
   perform pg_temp.assert_ok(public.end_connection(cid,true,key)='{"closed":true}'::jsonb,'closure retry');
  end if;
  perform pg_temp.reject(format('select public.get_conversation_summary(%L)',c),'42501');
  execute 'reset role';
 end loop;
end $$;

-- UTC duration across both DST transitions; changing votes and exact deadline.
do $$ declare p timestamptz; a uuid; b uuid; m uuid; t timestamptz; c uuid;
begin
 foreach p in array array['2027-01-10 20:03 Europe/Bucharest'::timestamptz,'2027-07-10 20:03 Europe/Bucharest'::timestamptz,
 '2027-03-27 20:03 Europe/Bucharest'::timestamptz,'2027-10-30 20:03 Europe/Bucharest'::timestamptz] loop
  a:=pg_temp.new_user(); b:=pg_temp.new_user(); m:=pg_temp.fixture(a,b,p);
  select expires_at,conversation_id into t,c from private.daily_matches where id=m;
  perform pg_temp.assert_ok(extract(epoch from t-p)=86400,'exactly 86400 elapsed seconds including DST');
  perform set_config('test.lifecycle_clock',(t-interval '1 microsecond')::text,true);
  perform pg_temp.as_user(a); execute 'set local role authenticated';
  perform pg_temp.assert_ok(public.set_match_vote(m,'keep',0,gen_random_uuid())->>'revision'='1','just before deadline');
  perform pg_temp.assert_ok(public.set_match_vote(m,'let_go',1,gen_random_uuid())->>'revision'='2','change own vote');
  execute 'reset role'; perform set_config('test.lifecycle_clock',t::text,true);
  execute 'set local role authenticated';
  perform pg_temp.reject(format('select public.set_match_vote(%L,''keep'',2,%L)',m,gen_random_uuid()),'42501');
  execute 'reset role'; perform set_config('test.lifecycle_clock',(t+interval '1 second')::text,true);
  execute 'set local role authenticated';
  perform pg_temp.reject(format('select public.get_conversation_summary(%L)',c),'42501');
  execute 'reset role';
  perform pg_temp.assert_ok(private.lifecycle_finalize(m)='closed','late finalizer respects original deadline');
 end loop;
end $$;

-- Constraints, private grants, unreleased invisibility, safety closure and unblock.
do $$ declare a uuid:=pg_temp.new_user(); b uuid:=pg_temp.new_user(); z uuid:=pg_temp.new_user();
 m uuid; c uuid; r uuid; p timestamptz:='2041-01-01T18:03:00Z'; n uuid; kind integer;
begin
 perform set_config('test.lifecycle_clock',p::text,true); m:=pg_temp.fixture(a,b,p);
 select conversation_id,round_id into c,r from private.daily_matches where id=m;
 perform pg_temp.reject(format('select pg_temp.fixture(%L,%L,%L)',a,z,p+interval '1 hour'),'23P01');
 n:=pg_temp.fixture(a,z,p+interval '24 hours');
 perform pg_temp.assert_ok(n is not null,'adjacent half-open intervals allowed');
 perform pg_temp.reject(format('insert into private.match_participants values(%L,%L,%L,null)',m,z,r),'23514');
 perform pg_temp.reject(format('update private.match_participants set active_during=null where match_id=%L',m),'23514');
 perform pg_temp.reject(format('update private.daily_matches set conversation_id=gen_random_uuid() where id=%L',m),'23514');
 perform pg_temp.reject(format('update private.daily_matches set attempt_number=3 where id=%L',m),'23514');
 perform pg_temp.as_user(z); execute 'set local role authenticated';
 perform pg_temp.reject(format('select public.get_conversation_summary(%L)',c),'42501');
 perform pg_temp.reject(format('select public.set_match_vote(%L,''keep'',0,%L)',m,gen_random_uuid()),'42501');
 perform pg_temp.reject('select * from private.match_votes','42501');
 perform pg_temp.reject('insert into private.daily_matches default values','42501');
 perform pg_temp.reject(format('select private.lifecycle_finalize(%L)',m),'42501');
 execute 'reset role'; execute 'set local role anon';
 perform pg_temp.reject(format('select public.get_conversation_summary(%L)',c),'42501');
 execute 'reset role';
 perform pg_temp.as_user(a); execute 'set local role authenticated';
 perform public.block_matching_user(b,0,gen_random_uuid());
 perform pg_temp.reject(format('select public.get_conversation_summary(%L)',c),'42501');
 perform public.unblock_matching_user(b,1,gen_random_uuid());
 perform pg_temp.reject(format('select public.get_conversation_summary(%L)',c),'42501');
 execute 'reset role';
 perform pg_temp.assert_ok((select state='safety_closed' from private.daily_matches where id=m),'block closes assignment permanently');
 -- Each restriction, including missing safety, permanently closes its own fixture.
 for kind in 1..4 loop
  a:=pg_temp.new_user(); b:=pg_temp.new_user(); m:=pg_temp.fixture(a,b,p);
  select conversation_id into c from private.daily_matches where id=m;
  if kind=4 then delete from private.matching_account_state where user_id=a;
  else perform private.matching_set_account_state(a,1,case when kind=1 then p end,case when kind=2 then p end,kind=3); end if;
  perform pg_temp.as_user(b); execute 'set local role authenticated';
  perform pg_temp.reject(format('select public.get_conversation_summary(%L)',c),'42501');
  perform pg_temp.reject(format('select public.set_match_vote(%L,''keep'',0,%L)',m,gen_random_uuid()),'42501');
  execute 'reset role';
  perform pg_temp.assert_ok((select state='safety_closed' from private.daily_matches where id=m),'restriction closes assignment');
 end loop;
 a:=pg_temp.new_user(); b:=pg_temp.new_user(); m:=pg_temp.fixture(a,b,p,false);
 select conversation_id into c from private.daily_matches where id=m;
 perform pg_temp.assert_ok(not exists(select 1 from private.published_assignments where match_id=m),'unreleased never enters ledger');
 perform pg_temp.as_user(a); execute 'set local role authenticated';
 perform pg_temp.reject(format('select public.get_conversation_summary(%L)',c),'42501');
 execute 'reset role';
 perform pg_temp.reject(format('select private.lifecycle_finalize(%L)',m),'22023');
end $$;
-- No unsafe default function grants or direct table privileges, including service role.
do $$ declare a uuid:=pg_temp.new_user(); b uuid:=pg_temp.new_user(); z uuid:=pg_temp.new_user();
 m uuid; c uuid; r uuid; rid uuid; nc uuid; nr uuid; cut timestamptz; p timestamptz:='2042-01-01 20:00 Europe/Bucharest';
begin
 m:=pg_temp.fixture(a,b,p);
 select conversation_id,round_id,release_id into c,r,rid from private.daily_matches where id=m;
 nc:=gen_random_uuid();
 insert into private.conversations(id,user_low,user_high) values(nc,least(a,z),greatest(a,z));
 perform pg_temp.reject(format('insert into private.daily_matches(round_id,conversation_id,user_low,user_high) values(%L,%L,%L,%L)',r,nc,least(a,z),greatest(a,z)),'23505');
 perform pg_temp.reject(format('insert into private.daily_matches(round_id,conversation_id,user_low,user_high) values(%L,%L,%L,%L)',r,nc,least(b,z),greatest(b,z)),'23503');
 perform pg_temp.reject(format('insert into private.daily_matches(round_id,conversation_id,user_low,user_high,attempt_number) values(%L,%L,%L,%L,3)',r,nc,least(a,z),greatest(a,z)),'23514');
 perform pg_temp.reject(format('insert into private.connections(origin_match_id,conversation_id,user_low,user_high,created_at) values(%L,%L,%L,%L,clock_timestamp())',m,c,least(a,b),greatest(a,b)),'23514');
 perform pg_temp.reject(format('update private.published_assignments set published_at=clock_timestamp() where match_id=%L',m),'42501');
 perform pg_temp.reject(format('update private.matching_release_receipts set published_at=clock_timestamp() where id=%L',rid),'42501');
 -- Phase 2.4.2: yesterday's 20:00 expiry is provisionally eligible at 19:55.
 -- Snapshot insertion is privileged and tests only the lifecycle enrichment hook.
 nr:=gen_random_uuid();
 insert into private.matching_rounds(id,round_date,policy_version) values(nr,'2042-01-02','phase-2.3-synthetic-cutoff');
 select cutoff_at into cut from private.matching_rounds where id=nr;
 insert into private.matching_round_participants(round_id,user_id,input_version,input_generation,cutoff_eligible)
 select nr,a,version,1,true from private.matching_input_heads where user_id=a;
 -- Phase 3.1.3D now requires informed enrollment at cutoff. This old fixture
 -- deliberately has none; preserve scheduling evidence WITHOUT reviving it.
 perform pg_temp.assert_ok((select not cutoff_eligible and exclusion_reason='disclosure_unenrolled' and disclosure_revision=0 and b=any(excluded_pair_ids)
  and eligibility_semantics='provisional-target-v1' and prior_temporary_expires_at=p+interval '24 hours'
  and waiting_days is null and recent_assignments is null from private.matching_round_participants where round_id=nr and user_id=a),
  '20:00 expiry scheduling evidence preserved; unenrolled user excluded; fairness unavailable');
 perform pg_temp.assert_ok(cut=p+interval '23 hours 55 minutes','Bucharest cutoff distinct from publication');
end $$;
select pg_temp.assert_ok(not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='private' and p.proname like 'lifecycle_%' and has_function_privilege('authenticated',p.oid,'EXECUTE')),'private helpers denied');
select pg_temp.assert_ok(not has_table_privilege('service_role','private.match_votes','SELECT'),'no direct service grants');
set constraints all immediate;
rollback;
