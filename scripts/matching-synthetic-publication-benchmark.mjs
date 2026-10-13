import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {writeFile} from 'node:fs/promises'
import {publicationFixture,cleanupPublicationFixture,setTime,setRelative,protectedData,assertClean,psql,q} from './matching-synthetic-publication-fixtures.mjs'
import {adoptCutoff} from './matching-shadow-precomputation.mjs'
const [flag,...extra]=process.argv.slice(2)
if(flag!=='--synthetic-publication-benchmark'||extra.length)throw Error('explicit_synthetic_benchmark_required')
const before=await protectedData(),samples=[]
const measure=async work=>{const begin=performance.now(),value=await work();return {ms:performance.now()-begin,value}}
for(const cached of [false,true]) {
 const f=await publicationFixture({cached})
 try {
  await setTime(f,'20:03')
  const adoption=await measure(()=>adoptCutoff(f.round)),worker=randomUUID(),request=randomUUID()
  assert.equal(adoption.value.cache_hit,cached)
  const claim=JSON.parse(await psql(`select private.synthetic_publication_claim(${q(f.round)},${q(worker)},${q(f.solver)});`))
  const statement=`select private.synthetic_publication_schedule(${q(f.round)},${q(worker)},${claim.generation},${claim.fence},${q(request)},${q(f.solver)});`
  const explain=async sql=>JSON.parse(await psql(`explain(analyze,format json) ${sql} rollback;`))[0]['Execution Time']
  const validateDb=await explain(`select private.worker_revalidate(${q(f.round)});`)
  const scheduleDb=await explain(statement)
  const scheduling=await measure(()=>psql(statement));assert.equal(JSON.parse(scheduling.value).pair_count,2)
  await setRelative(f,'p.activation_at')
  const authDb=await explain(`select private.synthetic_publication_observe(${q(f.round)});`)
  const authorization=await measure(()=>psql(`select private.synthetic_publication_observe(${q(f.round)});`));assert.equal(JSON.parse(authorization.value).admitted,true)
  const retryDb=await explain(statement),retry=await measure(()=>psql(statement))
  assert.equal(JSON.parse(retry.value).release_id,JSON.parse(scheduling.value).release_id)
  samples.push({cached,participants:4,pairs:2,adoption_transport_ms:adoption.ms,
   staging_and_scheduling_transport_ms:scheduling.ms,authorization_transport_ms:authorization.ms,retry_transport_ms:retry.ms,
   database_execution_ms:{final_validation:validateDb,staging_and_scheduling:scheduleDb,authorization:authDb,retry:retryDb},
   production_capacity_verified:false,independent_oracle:adoption.value.reference})
 }finally{await cleanupPublicationFixture(f.round)}
}
await assertClean(before)
await writeFile(new URL('../docs/matching-safe-mvp-performance.json',import.meta.url),JSON.stringify({samples,protected_data_unchanged:true,production_release_enabled:false,limitations:'One four-user sample per path, Docker overhead included in transport; EXPLAIN writes rolled back. No production capacity inference.'},null,2)+'\n')
console.log(JSON.stringify({samples,synthetic_cleanup:true,production_release_enabled:false}))
