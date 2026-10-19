import test from 'node:test'
import assert from 'node:assert/strict'
import {operationalFixture,cleanupOperationalFixture,nextOperationalDay,setOperationalTime,owner,q} from '../scripts/matching-operational-fixtures.mjs'
import {localAutomationBackend} from '../scripts/matching-local-automation.mjs'
import {runDailyIteration} from '../scripts/matching-daily-runner.mjs'
import {photoPreservation} from '../scripts/private-photo/fixtures.mjs'
test('bounded chronological recovery without invented history',{skip:process.env.RUN_LOCAL_MATCHING_DB_TESTS!=='1',timeout:90000},async t=>{
 const before=await photoPreservation(),backend=localAutomationBackend()
 await t.test('an existing unfinished prior round becomes failed once before the next round is solved',async()=>{
  const f=await operationalFixture()
  try{
   await runDailyIteration({backend,root:f.round})
   const next=await nextOperationalDay(f);await setOperationalTime(next,'20:00')
   assert.equal((await runDailyIteration({backend,root:next.round})).status,'prepared')
   assert.equal(await owner(`select state from private.operational_rounds where round_id=${q(f.round)};`),'failed')
   assert.equal(await owner(`select count(*) from private.operational_outcomes where round_id=${q(f.round)} and outcome='failed';`),'4')
   assert.equal(await owner(`select count(*) from private.operational_releases where round_id=${q(f.round)};`),'0')
   assert.equal((await runDailyIteration({backend,root:next.round,release:true})).status,'completed')
  }finally{await cleanupOperationalFixture(f)}
 })
 await t.test('an unsupported history gap freezes work; no dates or fairness are invented',async()=>{
  const f=await operationalFixture()
  try{
   await owner(`select private.lifecycle_gate();update private.operational_fairness_heads set through_date=through_date-1 where user_id=${q(f.users[0])};`)
   assert.equal((await runDailyIteration({backend,root:f.round,release:true})).status,'history_blocked')
   assert.equal(await owner(`select count(*) from private.operational_inputs where round_id=${q(f.round)};`),'0')
   assert.equal(await owner(`select count(*) from private.operational_releases where round_id=${q(f.round)};`),'0')
  }finally{await cleanupOperationalFixture(f)}
 })
 if(JSON.stringify(before)!==JSON.stringify(await photoPreservation()))throw Error('protected_preservation_failed')
})
