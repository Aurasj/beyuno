import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createFixture,cleanupFixture } from '../scripts/matching-worker-fixtures.mjs'
import { assertLocalDocker,psql,sqlLiteral as q } from '../scripts/matching-worker-local-db.mjs'
import { runRound } from '../scripts/matching-worker.mjs'
import { decodeManifest,runBoundedSolver,validateResult } from '../scripts/matching-worker-core.mjs'
const enabled=process.env.RUN_LOCAL_MATCHING_DB_TESTS==='1'
const owner=sql=>psql(sql,{role:null})
const claim=(f,w=randomUUID())=>psql(`select private.worker_claim(${q(f.round)},${q(w)});`).then(JSON.parse)
const check=f=>psql(`select private.worker_revalidate(${q(f.round)});`).then(JSON.parse)
async function fixture(run,count=4,options) {const f=await createFixture(count,options);try{await run(f)}finally{await cleanupFixture(f.round)}}
function auth(u,sql) {return `select set_config('request.jwt.claims',jsonb_build_object('sub',${q(u)},'role','authenticated')::text,true);set local role authenticated;${sql} reset role;`}
function afterCut(f,sql) {
  return `do $body$ declare original text; begin
    perform pg_advisory_xact_lock(2101,1);
    select pg_get_functiondef('private.matching_history_now()'::regprocedure) into original;
    perform set_config('test.worker_history_clock',(select simulated_at::text from private.matching_shadow_scopes where round_id=${q(f.round)}),true);
    execute $definition$create or replace function private.matching_history_now() returns timestamptz language sql volatile set search_path='' as $clock$select current_setting('test.worker_history_clock')::timestamptz$clock$$definition$;
    execute ${q(sql)}; execute original;
  end $body$;`
}
async function race(first,second) {
  let signal;const ready=new Promise(r=>{signal=r})
  const a=psql(`${first} select 'ready';select pg_sleep(0.6);`,{role:null,raw:true,onOutput:s=>{if(s.includes('ready'))signal()}})
  await Promise.race([ready,a.then(r=>{throw new Error(r.stderr)})])
  const b=psql(second,{raw:true}),results=await Promise.all([a,b])
  for(const r of results)assert.doesNotMatch(r.stderr,/40P01|57014/)
  return results
}
async function proposal(f,w=randomUUID()) {
  const c=await claim(f,w),d=decodeManifest(c),e=await runBoundedSolver(d),r=validateResult(d,e),key=randomUUID()
  const sql=`select private.worker_store(${q(f.round)},${q(w)},${c.generation},${c.fence},${q(key)},${q(JSON.stringify(r))});`
  return {c,w,sql}
}
async function olderMatch(f,minutes=0,{realClock=false}={}) {
  const m=randomUUID(),r=randomUUID(),c=randomUUID(),release=randomUUID(),[a,b]=f.users
  await owner(`select pg_advisory_xact_lock(2101,1);
   insert into private.matching_rounds(id,round_date,policy_version) select ${q(r)},round_date-1,'phase-2.4-timing-fixture' from private.matching_rounds where id=${q(f.round)};
   insert into private.conversations(id,user_low,user_high) values(${q(c)},least(${q(a)}::uuid,${q(b)}::uuid),greatest(${q(a)}::uuid,${q(b)}::uuid));
   insert into private.matching_release_receipts select ${q(release)},${q(r)},'synthetic_fixture',${realClock?'clock_timestamp()':`planned_publish_at+interval '${minutes} minutes'-interval '24 hours'`} from private.matching_rounds where id=${q(f.round)};
   insert into private.daily_matches(id,round_id,conversation_id,user_low,user_high,release_id,published_at,state)
    select ${q(m)},${q(r)},${q(c)},least(${q(a)}::uuid,${q(b)}::uuid),greatest(${q(a)}::uuid,${q(b)}::uuid),${q(release)},published_at,'open' from private.matching_release_receipts where id=${q(release)};
   insert into private.match_votes select ${q(m)},u,'keep',1,published_at+interval '1 second' from private.matching_release_receipts cross join unnest(array[${q(a)}::uuid,${q(b)}::uuid]) u where id=${q(release)};`)
  return m
}
function finalizeSynthetic(f,m) {
  return `do $body$ declare original text; begin
   select pg_get_functiondef('private.lifecycle_now()'::regprocedure) into original;
   perform set_config('test.worker_lifecycle_clock',(select simulated_at::text from private.matching_shadow_scopes where round_id=${q(f.round)}),true);
   execute $definition$create or replace function private.lifecycle_now() returns timestamptz language sql volatile set search_path='' as $clock$select current_setting('test.worker_lifecycle_clock')::timestamptz$clock$$definition$;
   perform private.lifecycle_finalize(${q(m)});execute original;
  end $body$;`
}
test('local synthetic worker database and true-session races',{skip:!enabled,timeout:120000},async t=>{
  assertLocalDocker()
  await t.test('snapshot -> solver -> proposal -> replay; no assignments or fairness writes',()=>fixture(async f=>{
    const r=await runRound(f.round);assert.equal(r.status,'shadow_valid_release_blocked');assert.equal(r.pair_count,2)
    assert.equal((await runRound(f.round)).generation,1)
    assert.equal(await owner(`select count(*) from private.daily_matches where round_id=${q(f.round)};`),'0')
  }))
  await t.test('two independent workers: one durable lease; other rejected',()=>fixture(async f=>{
    const [a,b]=await race(`set local role matching_shadow_worker;select private.worker_claim(${q(f.round)},${q(randomUUID())})->>'status';`,
      `select private.worker_claim(${q(f.round)},${q(randomUUID())})->>'status';`)
    assert.equal(a.code,0,a.stderr);assert.match(b.stderr,/55P03/)
  }))
  await t.test('lease expires while computation completes: new fence rejects old worker',()=>fixture(async f=>{
    const w=randomUUID(),c=await claim(f,w),d=decodeManifest(c)
    const computing=runBoundedSolver(d,{childPath:fileURLToPath(new URL('./fixtures/matching-worker-slow-child.mjs',import.meta.url))})
    await owner(`select pg_advisory_xact_lock(2101,1);update private.matching_operations set lease_until=clock_timestamp()-interval '1 second',heartbeat_at=clock_timestamp()-interval '2 seconds' where round_id=${q(f.round)};`)
    const next=await claim(f);assert.equal(next.fence,c.fence+1)
    const result=validateResult(d,await computing)
    await assert.rejects(psql(`select private.worker_store(${q(f.round)},${q(w)},${c.generation},${c.fence},gen_random_uuid(),${q(JSON.stringify(result))});`),/40001/)
  }))
  await t.test('committed response lost: identical proposal retry stable; rollback before commit leaves none',()=>fixture(async f=>{
    const p=await proposal(f)
    const aborted=await psql(`${p.sql} do $$begin raise exception 'injected crash before commit';end$$;`,{raw:true})
    assert.notEqual(aborted.code,0)
    assert.equal(await owner(`select count(*) from private.matching_shadow_proposals where round_id=${q(f.round)};`),'0')
    const stored=await psql(p.sql);assert.equal(await psql(p.sql),stored)
  }))
  for(const kind of ['pause','block','safety','preferences','consent'])await t.test(`${kind} commits before waiting final validation: invalidate whole generation and recompute`,()=>fixture(async f=>{
    await runRound(f.round)
    const [u,v]=f.users
    const sql={pause:auth(u,`select public.pause_matching(1,gen_random_uuid());`),block:auth(u,`select public.block_matching_user(${q(v)},1,gen_random_uuid());`),
      safety:`select private.matching_set_account_state(${q(u)},1,null,null,true);`,
      preferences:auth(u,`update public.dating_preferences set max_age=99 where user_id=auth.uid();`),
      consent:auth(u,`select public.set_matching_round_consent((select round_date from private.matching_rounds where id=${q(f.round)}),0,false,null,null,false);`)}[kind]
    // Consent date is private: resolve it as owner before switching member role.
    const adjusted=kind==='consent'?sql.replace(`(select round_date from private.matching_rounds where id=${q(f.round)})`,q(await owner(`select round_date from private.matching_rounds where id=${q(f.round)};`))+'::date'):sql
    const [a,b]=await race(afterCut(f,adjusted),`select private.worker_revalidate(${q(f.round)});`)
    assert.equal(a.code,0,a.stderr);assert.equal(b.code,0,b.stderr);assert.equal(JSON.parse(b.stdout.trim()).status,'recompute')
    const r=await runRound(f.round);assert.equal(r.generation,2);assert.ok(r.eligible_count<4)
  }))
  await t.test('old generation cannot commit after invalidation',()=>fixture(async f=>{
    const p=await proposal(f)
    await owner(afterCut(f,auth(f.users[0],'select public.pause_matching(1,gen_random_uuid());')))
    assert.equal((await check(f)).status,'recompute');await assert.rejects(psql(p.sql),/40001/)
  }))
  await t.test('SQL independently rejects reversed canonical pairs despite JSONB containment semantics',()=>fixture(async f=>{
    const w=randomUUID(),c=await claim(f,w),d=decodeManifest(c),e=await runBoundedSolver(d)
    e.result.pairs[0].reverse()
    await assert.rejects(psql(`select private.worker_store(${q(f.round)},${q(w)},${c.generation},${c.fence},gen_random_uuid(),${q(JSON.stringify(e.result))});`),/22023/)
  }))
  await t.test('ambiguous earlier worker history is not silently assigned zero fairness',()=>fixture(async f=>{
    const extra=randomUUID()
    try {
      await owner(`insert into private.matching_rounds(id,round_date,policy_version) select ${q(extra)},round_date+1,'phase-2.2-shadow' from private.matching_rounds where id=${q(f.round)};
       insert into private.matching_shadow_scopes select ${q(extra)},fixture_users,fixture_started_at,simulated_at,capacity,baseline from private.matching_shadow_scopes where round_id=${q(f.round)};`)
      await assert.rejects(claim(f),/22023/)
    } finally {await owner(`delete from private.matching_shadow_scopes where round_id=${q(extra)};delete from private.matching_rounds where id=${q(extra)};`)}
  }))
  await t.test('20:00 provisional eligibility; unresolved old votes gate final validation; concurrent mutual Keep invalidates generation',()=>fixture(async f=>{
    const m=await olderMatch(f),p=await proposal(f)
    assert.equal(decodeManifest(p.c).eligible_count,4);await psql(p.sql)
    assert.equal((await check(f)).status,'older_finalization_required')
    const [a,b]=await race(finalizeSynthetic(f,m),`select private.worker_revalidate(${q(f.round)});`)
    assert.equal(a.code,0,a.stderr);assert.equal(b.code,0,b.stderr);assert.equal(JSON.parse(b.stdout.trim()).status,'recompute')
    const result=await runRound(f.round);assert.equal(result.eligible_count,4);assert.equal(result.generation,2)
  }))
  await t.test('20:03 old expiry excludes at cutoff and never becomes a late new admission',()=>fixture(async f=>{
    await olderMatch(f,3);const p=await proposal(f);assert.equal(decodeManifest(p.c).eligible_count,2);await psql(p.sql)
    await owner(`update private.matching_shadow_scopes s set simulated_at=r.planned_publish_at+interval '4 minutes' from private.matching_rounds r where r.id=s.round_id and s.round_id=${q(f.round)};`)
    // Due old finalization is still required; advancing time never admits its users.
    assert.equal((await check(f)).status,'older_finalization_required')
  }))
  await t.test('future reservation inside the next 24 hours excludes the whole overlapping candidate',()=>fixture(async f=>{
    await olderMatch(f,1500) // Starts one hour after target publication, expires 25 hours after it.
    const p=await proposal(f);assert.equal(decodeManifest(p.c).eligible_count,2)
  }))
  await t.test('Bucharest cutoff/target/stale are correct across spring/autumn and adjacent dates',async()=>{
    const out=await owner(`select bool_and(planned_publish_at-cutoff_at=interval '5 minutes' and stale_at-planned_publish_at=interval '2 hours'
      and (cutoff_at at time zone 'Europe/Bucharest')::time=time '19:55')
     from unnest(array['2027-03-27'::date,'2027-03-28'::date,'2027-10-30'::date,'2027-10-31'::date]) d
     cross join lateral private.matching_round_times(d);`);assert.equal(out,'t')
  })
  await t.test('independent-session D2 counterexample: timestamp visible only after delayed commit',()=>fixture(async f=>{
    const [a,b]=await race(`update private.matching_shadow_scopes set simulated_at=clock_timestamp() where round_id=${q(f.round)};`,
      `select private.worker_inspect(${q(f.round)})->>'mode';`)
    assert.equal(a.code,0,a.stderr);assert.equal(b.code,0,b.stderr)
    const elapsed=Number(await owner(`select extract(epoch from clock_timestamp()-simulated_at) from private.matching_shadow_scopes where round_id=${q(f.round)};`))
    assert.ok(elapsed>=0.5,'the stored pre-commit timestamp predates observable committed state')
  }))
  await t.test('capacity fails whole pool; no first-N truncation',()=>fixture(async f=>{
    await assert.rejects(claim(f),/54000/)
  },27))
  await t.test('valid degree-zero round stores zero-pair proposal, not completed fairness',()=>fixture(async f=>{
    const r=await runRound(f.round);assert.equal(r.pair_count,0);assert.equal(r.eligible_count,4)
    assert.equal(await owner(`select count(*) from private.matching_round_participants where round_id=${q(f.round)} and outcome<>'pending';`),'0')
  },4,{isolated:true}))
  await t.test('after 22:00 stale boundary fails closed',()=>fixture(async f=>{
    await runRound(f.round)
    await owner(`update private.matching_shadow_scopes s set simulated_at=r.stale_at+interval '1 microsecond' from private.matching_rounds r where r.id=s.round_id and s.round_id=${q(f.round)};`)
    assert.equal((await check(f)).status,'recompute');await assert.rejects(claim(f),/22023/)
  }))
  await t.test('negative grants: browser/anon/service cannot execute worker or read scopes; worker cannot alter inputs/time/release',()=>fixture(async f=>{
    for(const role of ['authenticated','anon','service_role']) {
      const r=await psql(`set local role ${role};select private.worker_claim(${q(f.round)},gen_random_uuid());`,{role:null,raw:true});assert.match(r.stderr,/42501/)
    }
    for(const sql of ['select * from private.matching_shadow_inputs;','update private.matching_shadow_scopes set simulated_at=clock_timestamp();','insert into private.matching_release_receipts default values;','select private.lifecycle_finalize(gen_random_uuid());'])await assert.rejects(psql(sql),/42501/)
  }))
})
