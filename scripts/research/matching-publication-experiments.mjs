// Explicit local research. Reuses private shadow tables; never creates a match,
// release receipt, API, migration, slot, PostgreSQL setting or background service.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { assertLocalDocker,psql,sqlLiteral as q } from '../matching-worker-local-db.mjs'
import { createFixture,cleanupFixture } from '../matching-worker-fixtures.mjs'
import { decodeManifest,runBoundedSolver,validateResult } from '../matching-worker-core.mjs'
import { runRound } from '../matching-worker.mjs'
import { ResearchCache,prepareProjection,solverFingerprint } from './matching-precomputation.mjs'

const owner=sql=>psql(sql,{role:null})
const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)]
const elapsed=async work=>{const t=performance.now(),value=await work();return {ms:performance.now()-t,value}}
const auth=(u,sql)=>`select set_config('request.jwt.claims',jsonb_build_object('sub',${q(u)},'role','authenticated')::text,true); set local role authenticated; ${sql} reset role;`
export async function fingerprints() {
  return JSON.parse(await owner(`select jsonb_object_agg(label,jsonb_build_object('count',n,'hash',h)) from (
   select 'users' label,count(*) n,md5(coalesce(string_agg(md5(row_to_json(t)::text),'' order by id),'')) h from auth.users t
   union all select 'auth_identity',count(*),md5(coalesce(string_agg(md5((to_jsonb(t)-array['updated_at','last_sign_in_at'])::text),'' order by id),'')) from auth.users t
   union all select 'profiles',count(*),md5(coalesce(string_agg(md5(row_to_json(t)::text),'' order by id),'')) from public.profiles t
   union all select 'preferences',count(*),md5(coalesce(string_agg(md5(row_to_json(t)::text),'' order by user_id),'')) from public.dating_preferences t
   union all select 'legal_documents',count(*),md5(coalesce(string_agg(md5(row_to_json(t)::text),'' order by id),'')) from public.legal_documents t
   union all select 'legal_acceptances',count(*),md5(coalesce(string_agg(md5(row_to_json(t)::text),'' order by id),'')) from public.legal_acceptances t
   union all select 'safety',count(*),md5(coalesce(string_agg(md5(row_to_json(t)::text),'' order by user_id),'')) from private.matching_account_state t
   union all select 'participation',count(*),md5(coalesce(string_agg(md5(row_to_json(t)::text),'' order by user_id),'')) from private.matching_participation t
   union all select 'migration_ledger',count(*),md5(string_agg(version||coalesce(name,'')||coalesce(statements::text,''),'' order by version)) from supabase_migrations.schema_migrations
   union all select 'private_functions',count(*),md5(string_agg(pg_get_functiondef(p.oid),'' order by p.oid)) from pg_proc p join pg_namespace ns on ns.oid=p.pronamespace where ns.nspname='private' and p.prokind='f'
  ) data;`))
}
async function cleanupCheck() {
  assert.equal(await owner(`select (select count(*) from private.matching_shadow_scopes)+(select count(*) from private.matching_shadow_proposals)+(select count(*) from private.daily_matches)+(select count(*) from private.matching_release_receipts);`),'0')
  assert.equal(await owner(`select bool_and(tgenabled='O') from pg_trigger where tgname='matching_snapshot_frozen';`),'t')
}
async function isolated(run,count=4) {const f=await createFixture(count);try{return await run(f)}finally{await cleanupFixture(f.round)}}
function atClock(f,time,sql) {
  return `do $body$ declare original text; begin
   perform pg_advisory_xact_lock(2101,1);
   select pg_get_functiondef('private.matching_history_now()'::regprocedure) into original;
   perform set_config('test.research_clock',(((select round_date from private.matching_rounds where id=${q(f.round)})+time ${q(time)}) at time zone 'Europe/Bucharest')::text,true);
   execute $definition$create or replace function private.matching_history_now() returns timestamptz language sql volatile set search_path='' as $clock$select current_setting('test.research_clock')::timestamptz$clock$$definition$;
   execute ${q(sql)}; execute original;
  end $body$;`
}
// Build an UNFROZEN fixture using the same signup/opt-in/history path as Phase 2.4.
// Clock replacement is restored in this transaction before it commits.
async function provisionalFixture() {
  const users=Array.from({length:4},()=>randomUUID()),round=randomUUID()
  await owner(`do $body$ declare original text; d date; started timestamptz:=clock_timestamp(); u uuid; begin
   perform pg_advisory_xact_lock(2101,1);
   select pg_get_functiondef('private.matching_history_now()'::regprocedure) into original;
   select greatest((clock_timestamp() at time zone 'Europe/Bucharest')::date+1,coalesce(max(round_date)+1,current_date+1)) into d from private.matching_rounds;
   perform set_config('test.research_clock',((d+time '19:50') at time zone 'Europe/Bucharest')::text,true);
   execute $definition$create or replace function private.matching_history_now() returns timestamptz language sql volatile set search_path='' as $clock$select current_setting('test.research_clock')::timestamptz$clock$$definition$;
   foreach u in array array[${users.map(u=>q(u)+'::uuid').join(',')}] loop
    insert into auth.users(id,email,created_at,email_confirmed_at,is_anonymous,raw_user_meta_data) values(u,u::text||'@research-fixture.invalid',clock_timestamp(),clock_timestamp(),false,
     jsonb_build_object('birth_date','1990-01-01','age_confirmed',true,'terms_accepted',true,'terms_version',(select version from public.legal_documents where document_type='terms' and is_active)));
    update public.profiles set first_name='Synthetic',gender='non_binary',city='Fixture',onboarding_completed_at=clock_timestamp() where id=u;
    insert into public.dating_preferences(user_id,preferred_genders,min_age,max_age,relationship_intention) values(u,array['non_binary'],18,100,'figuring_out');
    perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
    execute 'set local role authenticated';perform public.start_matching(0,gen_random_uuid(),'second-chances-v1');execute 'reset role';
   end loop;
   insert into private.matching_rounds(id,round_date,policy_version) values(${q(round)},d,'phase-2.2-shadow');
   insert into private.matching_shadow_scopes(round_id,fixture_users,fixture_started_at,simulated_at,baseline) values(${q(round)},array[${users.map(u=>q(u)+'::uuid').join(',')}],started,(d+time '20:00') at time zone 'Europe/Bucharest','new_synthetic_zero');
   execute original;
  end $body$;`)
  return {round,users}
}
async function projection(f) {
  // Only fresh fixture accounts; dates of birth are reduced to ages in SQL.
  return JSON.parse(await owner(`select jsonb_build_object('round_id',s.round_id,'round_date',r.round_date,'roster_count',cardinality(s.fixture_users),'candidates',
   (select jsonb_agg(jsonb_build_object('id',p.id,'age',extract(year from age(r.round_date,p.birth_date))::integer,'gender',p.gender,
    'preferred_genders',d.preferred_genders,'min_age',d.min_age,'max_age',d.max_age,'intention',d.relationship_intention,'flex',false,
    'excluded_ids','[]'::jsonb,'waitingDays',0,'recentMatchCount',0) order by p.id)
    from public.profiles p join public.dating_preferences d on d.user_id=p.id where p.id=any(s.fixture_users)))
   from private.matching_shadow_scopes s join private.matching_rounds r on r.id=s.round_id where s.round_id=${q(f.round)};`))
}
async function claimResult(f) {
  const worker=randomUUID(),request=randomUUID()
  const c=JSON.parse(await psql(`select private.worker_claim(${q(f.round)},${q(worker)});`)),d=decodeManifest(c)
  const output=await runBoundedSolver(d),result=validateResult(d,output)
  const sql=`select private.worker_store(${q(f.round)},${q(worker)},${c.generation},${c.fence},${q(request)},${q(JSON.stringify(result))});`
  return {sql,result,c,d}
}
async function holder(sql) {
  let signal
  const ready=new Promise(r=>{signal=r})
  const done=psql(`${sql} select 'research_ready:'||pg_backend_pid();select pg_sleep(2);`,
    {role:null,raw:true,onOutput:out=>{const m=/research_ready:(\d+)/.exec(out);if(m)signal(Number(m[1]))}})
  const pid=await Promise.race([ready,done.then(r=>{throw new Error(`Research holder ended: ${r.code}`)})])
  return {pid,done}
}
export async function runExperiments({benchmarks=false}={}) {
  assertLocalDocker();await cleanupCheck()
  const before=await fingerprints(),sourceDigest=await solverFingerprint(),observations=[]
  // No settings are changed; unavailable commit timestamp testing is explicitly blocked.
  const settings=JSON.parse(await owner(`select jsonb_object_agg(name,setting) from pg_settings where name in('server_version','track_commit_timestamp','synchronous_commit','fsync','wal_level','TimeZone');`))
  const f=await provisionalFixture()
  try {
    const cache=new ResearchCache(sourceDigest),first=await prepareProjection(await projection(f)),a=await cache.checkpoint(first)
    const heads=await owner(`select jsonb_agg(version order by user_id) from private.matching_input_heads where user_id=any(array[${f.users.map(u=>q(u)+'::uuid').join(',')}]);`)
    await owner(atClock(f,'19:53',auth(f.users[0],`update public.profiles set bio='Synthetic note',city='Another fixture city' where id=auth.uid();`)))
    assert.equal(await owner(`select jsonb_agg(version order by user_id) from private.matching_input_heads where user_id=any(array[${f.users.map(u=>q(u)+'::uuid').join(',')}]);`),heads)
    const b=await cache.checkpoint(await prepareProjection(await projection(f)));assert.equal(b.reused,true);assert.deepEqual(a.result,b.result)
    await owner(atClock(f,'19:54:59',auth(f.users[0],`update public.dating_preferences set preferred_genders=array['man'] where user_id=auth.uid();`)))
    cache.markDirty();const latest=await prepareProjection(await projection(f)),last=await cache.checkpoint(latest)
    assert.equal(last.result.pairs.length,1);assert.equal(last.reference,'independent_oracle_passed')
    await owner(atClock(f,'19:55',`select private.matching_prepare_shadow((select round_date from private.matching_rounds where id=${q(f.round)}),1);`))
    const worker=randomUUID(),c=JSON.parse(await psql(`select private.worker_claim(${q(f.round)},${q(worker)});`)),final=decodeManifest(c)
    const reusable=cache.authorizeReuse(last,final)
    await psql(`select private.worker_store(${q(f.round)},${q(worker)},${c.generation},${c.fence},gen_random_uuid(),${q(JSON.stringify(reusable))});`)
    assert.equal(JSON.parse(await psql(`select private.worker_revalidate(${q(f.round)});`)).status,'shadow_valid_release_blocked')
    observations.push({experiment:'last_second_authoritative_cutoff',initial_pairs:2,final_pairs:1,irrelevant_edit_reused:true,cutoff_result_reused:true,solver_calls:cache.solves})
  } finally {await cleanupFixture(f.round)}

  await isolated(async f=>{
    const p=await claimResult(f),h=await holder(`set local role matching_shadow_worker;${p.sql}`)
    try {
      assert.equal(await owner(`select count(*) from private.matching_shadow_proposals where round_id=${q(f.round)};`),'0')
      assert.equal((await h.done).code,0)
      const after=JSON.parse(await owner(`select jsonb_build_object('proposals',count(*),'pairs',sum(jsonb_array_length(result->'pairs')),'age_ms',extract(epoch from clock_timestamp()-min(created_at))*1000) from private.matching_shadow_proposals where round_id=${q(f.round)};`))
      assert.equal(after.proposals,1);assert.equal(after.pairs,2);assert.ok(after.age_ms>=1800)
      // A staged proposal remains unreadable through actual authenticated APIs.
      const denied=await psql(auth(f.users[0],'select * from private.matching_shadow_proposals;'),{role:null,raw:true});assert.match(denied.stderr,/42501/)
      observations.push({experiment:'delayed_commit_atomic_staging',observed_before_pairs:0,observed_after_pairs:2,stored_time_to_observation_ms:after.age_ms,
        hypothetical_remaining_seconds:86400-after.age_ms/1000,real_release:false})
    } finally {await h.done}
  })
  await isolated(async f=>{
    const p=await claimResult(f),h=await holder(`set local role matching_shadow_worker;${p.sql}`)
    await owner(`select pg_terminate_backend(${h.pid});`)
    assert.notEqual((await h.done).code,0)
    assert.equal(await owner(`select count(*) from private.matching_shadow_proposals where round_id=${q(f.round)};`),'0')
    observations.push({experiment:'own_backend_terminated_before_commit',committed_proposals:0})
  })
  await isolated(async f=>{
    const p=await claimResult(f),h=await holder(`set local role matching_shadow_worker;${p.sql} commit;`)
    // Deliberately discard the committed response and terminate only the captured
    // research backend, never restart Docker/PostgreSQL or signal another process.
    await owner(`select pg_terminate_backend(${h.pid});`);await h.done
    const first=await psql(p.sql),retry=await psql(p.sql);assert.equal(first,retry)
    assert.equal(await owner(`select count(*) from private.matching_shadow_proposals where round_id=${q(f.round)};`),'1')
    observations.push({experiment:'lost_ack_and_post_commit_backend_exit',idempotent_receipt:true,committed_proposals:1})
  })
  await isolated(async f=>{
    const p=await claimResult(f),h=await holder(`set local role matching_shadow_worker;${p.sql}`)
    const contender=psql(p.sql,{raw:true});const [a,b]=await Promise.all([h.done,contender])
    assert.equal(a.code,0);assert.equal(b.code,0,b.stderr)
    assert.equal(await owner(`select count(*) from private.matching_shadow_proposals where round_id=${q(f.round)};`),'1')
    observations.push({experiment:'two_private_stagers',committed_proposals:1,production_publishers_tested:false})
  })
  await isolated(async f=>{
    const p=await claimResult(f),h=await holder(atClock(f,'20:00',auth(f.users[0],`select public.block_matching_user(${q(f.users[1])},1,gen_random_uuid());`)))
    const contender=psql(p.sql,{raw:true});const [a,b]=await Promise.all([h.done,contender])
    assert.equal(a.code,0);assert.match(b.stderr,/40001/);assert.doesNotMatch(b.stderr,/40P01/)
    assert.equal(JSON.parse(await psql(`select private.worker_revalidate(${q(f.round)});`)).status,'recompute')
    observations.push({experiment:'block_before_waiting_stager',stale_store_rejected:true,whole_generation_invalidated:true})
  })
  for(const future of [false,true])await isolated(async f=>{
    await runRound(f.round)
    // A shadow scope clock is used only as an experimental marker. No actual
    // release or access predicate is changed, and the fixture is then removed.
    const h=await holder(`update private.matching_shadow_scopes set simulated_at=clock_timestamp()+interval '${future?0.5:0} seconds' where round_id=${q(f.round)};`)
    const previous=await owner(`select simulated_at>clock_timestamp() from private.matching_shadow_scopes where round_id=${q(f.round)};`)
    assert.equal(previous,'t');assert.equal((await h.done).code,0)
    const late=Number(await owner(`select extract(epoch from clock_timestamp()-simulated_at)*1000 from private.matching_shadow_scopes where round_id=${q(f.round)};`))
    assert.ok(late>=1500)
    observations.push({experiment:future?'future_activation_commit_misses_target':'second_confirmation_commit_gap',
      marker_to_observation_ms:late,hypothetical_remaining_seconds:86400-late/1000,real_release:false})
  })
  const measurements=[]
  if(benchmarks)for(const size of [4,10,26])await isolated(async f=>{
    const full=await elapsed(()=>runRound(f.round)),reuse=[]
    for(let i=0;i<3;i++)reuse.push((await elapsed(()=>runRound(f.round))).ms)
    const stored=JSON.parse(await owner(`select payload from private.matching_shadow_inputs where round_id=${q(f.round)} and generation=1;`))
    const graph=[],cache=new ResearchCache(sourceDigest)
    for(let i=0;i<3;i++)graph.push((await elapsed(()=>prepareProjection(stored))).ms)
    const calc=await cache.checkpoint(stored),cacheTimes=[]
    for(let i=0;i<3;i++)cacheTimes.push((await elapsed(async()=>cache.authorizeReuse(await cache.checkpoint(stored),stored))).ms)
    for(let i=0;i<50;i++)cache.markDirty()
    const coalesced=await elapsed(()=>cache.checkpoint(stored));assert.equal(cache.solves,1)
    measurements.push({candidates:size,edges:stored.edges.length,pairs:full.value.pair_count,pipeline_full_ms:full.ms,
      pipeline_reuse_median_ms:median(reuse),graph_preparation_median_ms:median(graph),artifact_reuse_median_ms:median(cacheTimes),
      fifty_dirty_same_input_ms:coalesced.ms,solver_ms:calc.metrics.solver_ms,rss_bytes:calc.metrics.rss_bytes,reference:calc.reference})
  },size)
  await cleanupCheck();const after=await fingerprints()
  for(const label of Object.keys(before))if(label!=='users')assert.deepEqual(after[label],before[label],`Preservation: ${label}`)
  assert.equal(after.users.count,before.users.count)
  return {mode:'synthetic-research',settings,observations,measurements,preservation:{before,after,full_auth_hash_equal:before.users.hash===after.users.hash},
    blocked:['commit_timestamp_runtime_experiment_off_requires_restart_approval','true_wal_flush_delay','database_restart_failover','real_publication','replica_experiment'],release_enabled:false}
}
async function main() {
  const [mode,variant,...extra]=process.argv.slice(2)
  if(mode!=='--synthetic-research'||!['--quick','--full'].includes(variant)||extra.length)throw new Error('Explicit synthetic research required')
  console.log(JSON.stringify(await runExperiments({benchmarks:variant==='--full'}),null,2))
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(error=>{
  console.error(`Synthetic research failed safely: ${/^database_[0-9A-Z]{5}$/.test(error.message)?error.message:'assertion_or_fixture_failure'}. No publication occurred.`);process.exitCode=1
})
