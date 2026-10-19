import test from 'node:test'
import assert from 'node:assert/strict'
import {operationalFixture,cleanupOperationalFixture,setOperationalTime,nextOperationalDay,owner,q} from '../scripts/matching-operational-fixtures.mjs'
import {localAutomationBackend} from '../scripts/matching-local-automation.mjs'
import {runDailyIteration} from '../scripts/matching-daily-runner.mjs'
import {photoPreservation} from '../scripts/private-photo/fixtures.mjs'
import {contractSql} from '../scripts/matching-operational.mjs'
const enabled=process.env.RUN_LOCAL_MATCHING_DB_TESTS==='1'
test('Phase 4.2 bounded synthetic scheduling integration',{skip:!enabled,timeout:180000},async t=>{
 const before=await photoPreservation(),backend=localAutomationBackend()
 async function scoped(work,options){const f=await operationalFixture(4,options);try{await work(f)}finally{await cleanupOperationalFixture(f)}}
 await t.test('ordinary environment is disabled and no new rounds or users are admitted',async()=>{
  assert.deepEqual(JSON.parse(await contractSql('select private.matching_automation_tick(null);')),{status:'disabled'})
  assert.equal(await owner('select count(*) from private.operational_rounds;'),'0')
 })
 await t.test('pre-target prepare, durable-ready restart, atomic release and duplicate triggers',()=>scoped(async f=>{
  await setOperationalTime(f,'19:55')
  assert.equal((await runDailyIteration({backend,root:f.round})).status,'prepared')
  assert.equal((await runDailyIteration({backend,root:f.round,release:true})).status,'prepared')
  await setOperationalTime(f,'20:03')
  const results=await Promise.all([runDailyIteration({backend,root:f.round,release:true}),runDailyIteration({backend,root:f.round,release:true})])
  assert.ok(results.every(r=>r.status==='completed'))
  assert.equal(await owner(`select count(*) from private.operational_releases where round_id=${q(f.round)};`),'1')
  assert.equal(await owner(`select bool_and(expires_at=((round_date+1)+time '20:00') at time zone 'Europe/Bucharest') from private.daily_matches m join private.matching_rounds r on r.id=m.round_id where m.round_id=${q(f.round)};`),'t')
 }))
 await t.test('solver failure is sanitized and durable; expired worker is recovered by a fenced retry',()=>scoped(async f=>{
  const first=await runDailyIteration({backend,root:f.round,solve:async()=>{throw Error('solver_SECRET')}})
  assert.deepEqual(first,{status:'retryable_failure',category:'solver'})
  assert.equal(await owner(`select category from private.matching_worker_failures where round_id=${q(f.round)};`),'solver')
  assert.equal((await runDailyIteration({backend,root:f.round})).status,'busy')
  await owner(`select private.lifecycle_gate();update private.operational_rounds set lease_until=clock_timestamp()-interval '1 second' where round_id=${q(f.round)};`)
  assert.equal((await runDailyIteration({backend,root:f.round,release:true})).status,'completed')
 }))
 await t.test('after 22:00 a pending round fails under the gate and freezes waiting without publication',()=>scoped(async f=>{
  await runDailyIteration({backend,root:f.round})
  await setOperationalTime(f,'22:00')
  assert.equal((await runDailyIteration({backend,root:f.round,release:true})).status,'failed')
  assert.equal(await owner(`select count(*) from private.operational_releases where round_id=${q(f.round)};`),'0')
  assert.equal(await owner(`select bool_and(waiting_days=0 and revision=1) from private.operational_fairness_heads where user_id=any(array[${f.users.map(u=>q(u)+'::uuid')}]);`),'t')
 }))
 await t.test('zero compatible candidates is a completed unmatched result, not an operational failure',()=>scoped(async f=>{
  assert.equal((await runDailyIteration({backend,root:f.round,release:true})).status,'completed')
  assert.equal(await owner(`select count(*) from private.operational_outcomes where round_id=${q(f.round)} and outcome='eligible_unmatched';`),'4')
 },{isolated:true}))
 await t.test('next-day iteration finalizes due conversations without creating a supplementary match',()=>scoped(async f=>{
  await runDailyIteration({backend,root:f.round,release:true})
  const next=await nextOperationalDay(f);await setOperationalTime(next,'20:00')
  await runDailyIteration({backend,root:next.round})
  assert.equal(await owner(`select count(*) from private.daily_matches where round_id=${q(f.round)} and state='open';`),'0')
  assert.equal(await owner(`select count(*) from private.daily_matches where round_id=${q(next.round)};`),'0')
 }))
 await t.test('members cannot invoke scheduler, failure recorder, private tables or core publication',async()=>{
  assert.equal(await owner("select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname in('matching_automation_tick','matching_record_failure','operational_publish_core','beta_daily_status_core','beta_payload_core') and (has_function_privilege('authenticated',p.oid,'execute') or has_function_privilege('anon',p.oid,'execute') or has_function_privilege('service_role',p.oid,'execute'));"),'0')
  await assert.rejects(owner('set local role authenticated;select private.matching_automation_tick(null);'),/42501/)
 })
 if(JSON.stringify(before)!==JSON.stringify(await photoPreservation()))throw Error('protected_preservation_failed')
 assert.equal(await owner('select count(*) from private.matching_worker_failures;'),'0')
})
