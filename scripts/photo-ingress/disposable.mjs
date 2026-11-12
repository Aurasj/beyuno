// Only the existing ownership-checked disposable SQL dispatcher is accepted here.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {filename,version,sha256} from './candidate.mjs'
import {sqlLiteral as q} from '../matching-worker-local-db.mjs'
export const categories=['RLS_ROLES_AND_PRESERVATION','RESERVATION_SESSION_AND_CHUNKS','LEASE_REVISION_AND_GALLERY',
  'LATE_WRITES_AND_CLEANUP_DEBT','DELETION_AND_REVOCATION','ROLLBACK_AND_RECEIPT_RECOVERY']
export async function validate56({sql,stage,parallel}){
  stage('ingress56-upgrade-and-preservation')
  const source=readFileSync(new URL('../../supabase/pending-migrations/'+filename,import.meta.url),'utf8')
  assert.equal(createHash('sha256').update(source).digest('hex'),sha256,'P56_SOURCE_CHANGED')
  const snapshot=`create temp table p56_names as select n.nspname,c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
   where n.nspname in('public','private','auth','storage') and c.relkind in('r','p');
   create function pg_temp.p56_snapshot() returns jsonb language plpgsql as $$declare t record;h text;r jsonb:='{}';begin
   for t in select * from p56_names order by 1,2 loop
    execute format('select encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),''[]''::jsonb)::text,''UTF8'')),''hex'') from %I.%I t %s',
      t.nspname,t.relname,case when t.nspname='storage' and t.relname='buckets' then 'where id<>''private-photo-quarantine''' else '' end) into h;
    r:=r||jsonb_build_object(t.nspname||'.'||t.relname,h);end loop;return r;end$$;
   create temp table p56_before as select pg_temp.p56_snapshot() evidence;`
  const check=`do $$begin if (select evidence from p56_before) is distinct from pg_temp.p56_snapshot() then raise exception 'P56_PRESERVATION';end if;end$$;
   insert into supabase_migrations.schema_migrations values(${q(version)},array[${q(source)}],'photo_ingress_quarantine');`
  assert.equal(source.split('\ncommit;').length,2)
  sql(source.replace('select pg_advisory_xact_lock(2101,1);',()=> 'select pg_advisory_xact_lock(2101,1);\n'+snapshot).replace('\ncommit;',()=> '\n'+check+'\ncommit;'))
  stage('ingress56-authorization-and-races')
  const output=sql(readFileSync(new URL('./disposable.sql',import.meta.url),'utf8'))
  assert.ok(output.endsWith('P56_SQL_TESTS_PASSED'),'P56_ACK_MISSING')
  const tests=output.split('\n').filter(s=>/^P56_PASS_[A-Z_]+$/.test(s))
  assert.deepEqual(tests,categories.map(s=>'P56_PASS_'+s),'P56_COVERAGE_MISSING')
  stage('ingress56-separate-session-concurrency')
  sql(`begin;create schema p56_parallel;
   grant usage on schema p56_parallel to photo_ingress_backend;
   create table p56_parallel.actor as select user_low as id from private.daily_matches where state='open' order by published_at desc limit 1;
   grant select on p56_parallel.actor to photo_ingress_backend;
   insert into auth.sessions(id,user_id,created_at,updated_at) select '56000000-0000-4000-8000-000000000098',id,clock_timestamp(),clock_timestamp() from p56_parallel.actor;
   create function p56_parallel.api(op text,p jsonb default '{}') returns jsonb language sql as $$
    select private.photo_ingress_command(op,(select id from p56_parallel.actor),'56000000-0000-4000-8000-000000000098','56000000-0000-4000-8000-000000000099',p)$$;
   create function p56_parallel.try_claim() returns boolean language plpgsql as $$begin
    perform p56_parallel.api('claim');perform pg_sleep(0.5);return true;
    exception when sqlstate 'PT409' then return false;end$$;
   set local role photo_ingress_backend;
   select set_config('p56.time',p56_parallel.api('time')::text,true) is not null;
   select p56_parallel.api('reserve',jsonb_build_object('id','56000000-0000-4000-8000-000000000099',
    'user',(select id from p56_parallel.actor),'session','56000000-0000-4000-8000-000000000098',
    'total',1,'hash',repeat('a',64),'hashes',jsonb_build_array(repeat('a',64)),'revision',0,'action','add','slot',1,
    'created',current_setting('p56.time')::bigint,'expires',current_setting('p56.time')::bigint+600000,'wrapped',repeat('A',80),
    'chunks',jsonb_build_array(jsonb_build_object('key','56000000-0000-4000-8000-000000000097.bin')))) is not null;
   select p56_parallel.api('begin',jsonb_build_object('index',0,'hash',repeat('b',64),'bytes',29)) is not null;
   select p56_parallel.api('received',jsonb_build_object('index',0,'hash',repeat('b',64))) is not null;
   commit;`)
  const statement="begin;set local statement_timeout='5s';set local lock_timeout='2s';set local role photo_ingress_backend;select p56_parallel.try_claim();commit;"
  const results=await parallel([statement,statement])
  assert.deepEqual(results.map(v=>v.trim()).sort(),['f','t'],'P56_DISTRIBUTED_CLAIM_FAILED')
  tests.push('P56_PASS_DISTRIBUTED_CLAIM_EXCLUSION')
  return {candidate:sha256,tests,provider_and_physical_erasure:'not_tested'}
}
