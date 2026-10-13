import test from 'node:test'
import assert from 'node:assert/strict'
import { runExperiments } from '../scripts/research/matching-publication-experiments.mjs'
test('Phase 2.4.1 local research: cutoff reuse, separate-session staging/crash/Block and preservation',
  {skip:process.env.RUN_LOCAL_MATCHING_DB_TESTS!=='1',timeout:90000},async()=>{
    const result=await runExperiments()
    assert.equal(result.observations.length,8);assert.equal(result.release_enabled,false)
    assert.equal(result.preservation.before.profiles.hash,result.preservation.after.profiles.hash)
  })
