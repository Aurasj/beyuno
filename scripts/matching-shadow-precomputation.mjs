// Explicit owner-driven local checkpoints only. No timer, notification or release.
import {readFile,readdir} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {assertLocalDocker,psql,sqlLiteral as q} from './matching-worker-local-db.mjs'
import {hash,decodeManifest,graphFor,runBoundedSolver,validateResult} from './matching-worker-core.mjs'
import {enumerateOptima} from './matching-oracle.mjs'

export function validateCached(data,result) {
  const envelope={candidate_ids:data.candidates.map(c=>c.id),result,reference:'cached_validated'}
  validateResult(data,envelope)
  if(data.candidates.length<=12) {
    const oracle=enumerateOptima(graphFor(data))
    if(JSON.stringify(oracle.pairs)!==JSON.stringify(result.pairs)||oracle.waiting!==result.waitingDaysServed||oracle.recent!==result.recentMatchesServed||oracle.scarcity!==result.scarcityScore)throw new Error('cached_oracle_mismatch')
    envelope.reference='cached_independent_oracle_passed'
  }
  return envelope
}

export async function solverDigest() {
  const root=new URL('../src/matching/',import.meta.url)
  // Include the vendored JS implementation as well as the TS adapter. Changes to
  // Blossom must invalidate cached results without altering the algorithm here.
  async function paths(directory,prefix='') {
    const names=[]
    for(const e of await readdir(directory,{withFileTypes:true})) {
      if(e.isDirectory())names.push(...await paths(new URL(e.name+'/',directory),prefix+e.name+'/'))
      else if(/\.(ts|js)$/.test(e.name))names.push(prefix+e.name)
    }
    return names.sort()
  }
  const sources=await Promise.all((await paths(root)).map(async n=>[n,await readFile(new URL(n,root),'utf8')]))
  for(const path of ['../src/onboarding/profile.ts','../src/preferences/preferences.ts','./matching-worker-core.mjs','./matching-worker-solver.mjs','./matching-shadow-precomputation.mjs','./matching-oracle.mjs','../tests/load-ts.mjs','../package-lock.json']) {
    sources.push([path,await readFile(new URL(path,import.meta.url),'utf8')])
  }
  return hash(JSON.stringify({sources,runtime:{node:process.version,v8:process.versions.v8,platform:process.platform,arch:process.arch}}))
}

export async function precompute(round,{afterSolve=()=>{}}={}) {
  const started=performance.now(),worker=randomUUID(),request=randomUUID(),solver=await solverDigest()
  let claim
  try {
  claim=JSON.parse(await psql(`select private.worker_precompute_claim(${q(round)},${q(worker)},${q(solver)});`))
  if(claim.status==='cached')return {...claim,release_enabled:false,pipeline_ms:performance.now()-started}
  const data=decodeManifest(claim),envelope=await runBoundedSolver(data),result=validateResult(data,envelope)
  await afterSolve({claim,worker,request,result})
  if(await solverDigest()!==solver)throw new Error('solver_version_changed')
  const receipt=JSON.parse(await psql(`select private.worker_precompute_store(${q(round)},${q(worker)},${claim.generation},${claim.fence},${q(request)},${q(JSON.stringify(result))});`))
  await psql(`select private.worker_precompute_record(${q(round)},${q(worker)},${claim.generation},${claim.fence},null,${Math.min(60000,Math.round(performance.now()-started))});`)
  return {...receipt,eligible_count:data.eligible_count,edge_count:data.edges.length,pair_count:result.pairs.length,reference:envelope.reference,...envelope.metrics,release_enabled:false,pipeline_ms:performance.now()-started}
  } catch(error) {
    if(claim?.status==='leased') {
      const category=error.message.startsWith('solver_')?'solver':'validation'
      try {await psql(`select private.worker_precompute_record(${q(round)},${q(worker)},${claim.generation},${claim.fence},${q(category)},${Math.min(60000,Math.round(performance.now()-started))});`)} catch { /* Stale ownership must never overwrite a newer operation. */ }
    }
    throw error
  }
}

export async function adoptCutoff(round,{afterClaim=()=>{}}={}) {
  const started=performance.now(),worker=randomUUID(),request=randomUUID(),solver=await solverDigest()
  let claim
  try {
  claim=JSON.parse(await psql(`select private.worker_cutoff_claim(${q(round)},${q(worker)},${q(solver)});`))
  if(claim.status==='proposal_exists')return {...JSON.parse(await psql(`select private.worker_revalidate(${q(round)});`)),replayed:true,release_enabled:false,pipeline_ms:performance.now()-started}
  const data=decodeManifest(claim)
  let envelope,cacheHit=claim.cache_hit
  if(cacheHit) {
    try {envelope=validateCached(data,claim.cached_result)} catch {cacheHit=false}
  }
  if(!cacheHit)envelope=await runBoundedSolver(data)
  const result=validateResult(data,envelope)
  await afterClaim({claim,worker,request,result})
  if(await solverDigest()!==solver)throw new Error('solver_version_changed')
  await psql(`select private.worker_store(${q(round)},${q(worker)},${claim.generation},${claim.fence},${q(request)},${q(JSON.stringify(result))});`)
  await psql(`select private.worker_record_attempt(${q(round)},${q(worker)},${claim.generation},${claim.fence},null,${Math.min(60000,Math.round(performance.now()-started))});`)
  const checked=JSON.parse(await psql(`select private.worker_revalidate(${q(round)});`))
  return {...checked,cache_hit:cacheHit,eligible_count:data.eligible_count,edge_count:data.edges.length,pair_count:result.pairs.length,reference:envelope.reference??'cached_validated',...envelope.metrics,release_enabled:false,pipeline_ms:performance.now()-started}
  } catch(error) {
    if(claim?.status==='leased') {
      const category=error.message.startsWith('solver_')?'solver':'validation'
      try {await psql(`select private.worker_record_attempt(${q(round)},${q(worker)},${claim.generation},${claim.fence},${q(category)},${Math.min(60000,Math.round(performance.now()-started))});`)} catch { /* Preserve the original failure and fencing. */ }
    }
    throw error
  }
}

async function main() {
  const [mode,command,round,...extra]=process.argv.slice(2)
  if(mode!=='--synthetic-shadow'||!['checkpoint','adopt'].includes(command)||!/^[-0-9a-f]{36}$/.test(round??'')||extra.length)throw new Error('explicit_shadow_command_required')
  assertLocalDocker()
  console.log(JSON.stringify(await (command==='checkpoint'?precompute:adoptCutoff)(round)))
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(()=>{console.error('Shadow precomputation failed safely; no release occurred.');process.exitCode=1})
