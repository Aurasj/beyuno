import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { decodeManifest,hash,runBoundedSolver,validateResult } from '../scripts/matching-worker-core.mjs'
import { projectSyntheticFairness } from '../scripts/matching-fairness-projection.mjs'
const candidate=id=>({id,age:30,gender:'non_binary',preferred_genders:['non_binary'],min_age:18,max_age:100,intention:'figuring_out',flex:false,excluded_ids:[],waitingDays:0,recentMatchCount:0})
function data() {const ids=Array.from({length:4},()=>randomUUID()).sort();return {schema:'shadow-v1',policy:'phase-2.4-shadow',round_id:randomUUID(),round_date:'2027-03-28',roster_count:4,eligible_count:4,capacity:26,candidates:ids.map(candidate),edges:ids.flatMap((a,i)=>ids.slice(i+1).map(b=>[a,b]))}}
const manifest=d=>{const payload_text=JSON.stringify(d);return {payload_text,digest:hash(payload_text)}}
test('worker manifest detects truncation, digest mismatch, duplicate and missing candidates, capacity and policy',()=>{
  const d=data();assert.deepEqual(decodeManifest(manifest(d)),d)
  assert.throws(()=>decodeManifest({...manifest(d),payload_text:'{}'}),/integrity/)
  assert.throws(()=>decodeManifest(manifest({...d,candidates:d.candidates.slice(1)})),/shape/)
  assert.throws(()=>decodeManifest(manifest({...d,candidates:[d.candidates[0],...d.candidates.slice(0,3)]})),/integrity/)
  assert.throws(()=>decodeManifest(manifest({...d,capacity:3})),/capacity/)
  assert.throws(()=>decodeManifest(manifest({...d,policy:'unknown'})),/shape/)
})
test('bounded unchanged Blossom agrees with independent oracle; validator rejects malformed/unknown/duplicate pairs and objective lies',async()=>{
  const d=data(),output=await runBoundedSolver(d)
  assert.equal(output.reference,'independent_oracle_passed');assert.equal(validateResult(d,output).pairs.length,2)
  assert.throws(()=>validateResult(d,{...output,candidate_ids:output.candidate_ids.slice(1)}),/missing/)
  assert.throws(()=>validateResult(d,{...output,result:{...output.result,scarcityScore:999}}),/objective/)
  assert.throws(()=>validateResult(d,{...output,result:{...output.result,pairs:[output.result.pairs[0],output.result.pairs[0]]}}),/pair/)
  assert.throws(()=>validateResult(d,{...output,result:{...output.result,pairs:[[randomUUID(),randomUUID()]]}}),/pair/)
})
test('solver hard wall timeout fails safely without fallback',async()=>{
  await assert.rejects(runBoundedSolver(data(),{timeoutMs:1}),/solver_timeout/)
})
test('synthetic fairness contract: failed/cancelled freeze, completed degree-zero/zero-pair increments, release resets, seven local dates across DST',()=>{
  const base={baselineDate:'2027-03-25',roundDate:'2027-03-30',initialWaitingDays:2,priorPublishedRoundDates:['2027-03-23'],verifiedComplete:true,
    rows:[{roundDate:'2027-03-25',roundState:'failed',outcome:'eligible_unmatched'},
      {roundDate:'2027-03-26',roundState:'cancelled',outcome:'eligible_unmatched'},
      {roundDate:'2027-03-27',roundState:'completed',outcome:'eligible_unmatched'},
      {roundDate:'2027-03-28',roundState:'completed',outcome:'published',confirmedRelease:'synthetic-confirmed-only'},
      {roundDate:'2027-03-29',roundState:'completed',outcome:'eligible_unmatched'}]}
  const a=projectSyntheticFairness(base);assert.equal(a.waitingDays,1);assert.equal(a.recentAssignments,2)
  assert.deepEqual(projectSyntheticFairness(base),a) // Pure replay, NOT durable exactly-once proof.
  assert.throws(()=>projectSyntheticFairness({...base,rows:base.rows.slice(1)}),/Missing/)
  assert.throws(()=>projectSyntheticFairness({...base,verifiedComplete:false}),/integrity/)
})
test('D2 counterexample: delayed commit cannot grant a full duration from an earlier timestamp',()=>{
  const proposed=Date.parse('2027-03-27T18:03:00Z'),visible=proposed+120000,deadline=proposed+86400000
  assert.equal((deadline-proposed)/1000,86400)
  assert.equal((deadline-visible)/1000,86280)
  assert.notEqual((deadline-visible)/1000,86400)
})
test.skip('BLOCKED D2: two real publishers atomically release the same round with confirmed visibility',()=>{})
test.skip('BLOCKED D2: crash/restart around production release confirmation preserves full access duration',()=>{})
test.skip('BLOCKED D2: durable real fairness reconciliation retries exactly once and gates later rounds',()=>{})
test.skip('DEFERRED: worker automatically finalizes older real conversations before production release',()=>{})
