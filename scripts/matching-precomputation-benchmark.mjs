// Finite, equivalent four-user synthetic workloads. No scheduler or publication.
import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {createFixture,cleanupFixture} from './matching-worker-fixtures.mjs'
import {precompute,adoptCutoff} from './matching-shadow-precomputation.mjs'
import {freeze,owner} from './matching-precomputation-fixtures.mjs'
import {fingerprints} from './research/matching-publication-experiments.mjs'
if(process.argv.slice(2).join(' ')!=='--synthetic-shadow')throw new Error('explicit_shadow_command_required')
assert.equal(await owner('select count(*) from private.matching_shadow_scopes;'),'0')
const before=await fingerprints(),cold=[],adoption=[],preparation=[],coldWorker=[],adoptionWorker=[]
for(let sample=0;sample<3;sample++)for(const cached of [false,true]) {
 const f=await createFixture(4,{provisional:true})
 try {
  if(cached)preparation.push((await precompute(f.round)).pipeline_ms)
  const cutoffStarted=performance.now()
  await freeze(f)
  const result=await adoptCutoff(f.round)
  assert.equal(result.cache_hit,cached);assert.equal(result.eligible_count,4);assert.equal(result.edge_count,6);assert.equal(result.pair_count,2)
  assert.equal(result.reference,cached?'cached_independent_oracle_passed':'independent_oracle_passed')
  ;(cached?adoption:cold).push(performance.now()-cutoffStarted)
  ;(cached?adoptionWorker:coldWorker).push(result.pipeline_ms)
 } finally {await cleanupFixture(f.round)}
}
assert.deepEqual(await fingerprints(),before)
const median=xs=>[...xs].sort((a,b)=>a-b)[1]
const result={workload:{candidates:4,edges:6,pairs:2,waiting:0,recent:0,scarcity_per_user:1},samples:3,includes_cutoff_snapshot:true,cold_ms:cold,adoption_ms:adoption,preparation_ms:preparation,cold_worker_ms:coldWorker,adoption_worker_ms:adoptionWorker,
 cold_median_ms:median(cold),adoption_median_ms:median(adoption),release_enabled:false,protected_fingerprints_unchanged:true}
await writeFile('docs/matching-shadow-precomputation-performance.json',JSON.stringify(result,null,2)+'\n')
console.log(JSON.stringify(result))
