import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {assertLocalDocker,psql,sqlLiteral as q} from './matching-worker-local-db.mjs'
import {adoptCutoff,solverDigest} from './matching-shadow-precomputation.mjs'
import {acceptance} from './matching-synthetic-publication-acceptance.mjs'
export function parsePublicationCommand(args) {
 if(args.length!==2||args[0]!=='--synthetic-publication'||args[1]!=='acceptance')throw Error('explicit_synthetic_publication_required')
}
export async function publishRound(round,{afterClaim=()=>{}}={}) {
 const worker=randomUUID(),request=randomUUID(),solver=await solverDigest(),started=performance.now()
 const existing=await psql(`select private.synthetic_publication_replay(${q(round)});`)
 if(existing)return {...JSON.parse(existing),replayed:true,production_release_enabled:false}
 // Private provenance guard runs before any privileged older-conversation work.
 await psql(`select private.synthetic_publication_finalize_older(${q(round)});`)
 for(let attempts=0;attempts<3;attempts++) {
  const adopted=await adoptCutoff(round)
  if(adopted.status==='recompute')continue
  const claim=JSON.parse(await psql(`select private.synthetic_publication_claim(${q(round)},${q(worker)},${q(solver)});`))
  if(claim.status!=='leased')return {...claim,production_release_enabled:false}
  await afterClaim({worker,request,claim})
  assert.equal(await solverDigest(),solver,'solver identity changed')
  const statement=`select private.synthetic_publication_schedule(${q(round)},${q(worker)},${claim.generation},${claim.fence},${q(request)},${q(solver)});`
  const receipt=JSON.parse(await psql(statement))
  if(receipt.status==='recompute')continue
  return {...receipt,cache_hit:adopted.cache_hit,pipeline_ms:performance.now()-started,statement,production_release_enabled:false}
 }
 throw Error('synthetic_recompute_budget_exhausted')
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
 try {
  parsePublicationCommand(process.argv.slice(2));assertLocalDocker()
  console.log(JSON.stringify(await acceptance()))
 }catch(e){console.error('Synthetic publication stopped safely: '+e.message);process.exitCode=1}
}
