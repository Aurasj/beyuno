import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { assertLocalDocker,psql,sqlLiteral as q } from './matching-worker-local-db.mjs'
import { decodeManifest,runBoundedSolver,validateResult } from './matching-worker-core.mjs'
export async function runRound(round,{afterSolve=()=>{},afterStore=()=>{}}={}) {
  const worker=randomUUID(),request=randomUUID(),started=performance.now()
  let claim
  try {
  claim=JSON.parse(await psql(`select private.worker_claim(${q(round)},${q(worker)});`))
  if(claim.status==='proposal_exists')return JSON.parse(await psql(`select private.worker_revalidate(${q(round)});`))
  const data=decodeManifest(claim),envelope=await runBoundedSolver(data),result=validateResult(data,envelope)
  await afterSolve({claim,worker,request,result})
  const store=`select private.worker_store(${q(round)},${q(worker)},${claim.generation},${claim.fence},${q(request)},${q(JSON.stringify(result))});`
  const receipt=JSON.parse(await psql(store))
  await afterStore({store,receipt})
  await psql(`select private.worker_record_attempt(${q(round)},${q(worker)},${claim.generation},${claim.fence},null,${Math.min(60000,Math.round(performance.now()-started))});`)
  const check=JSON.parse(await psql(`select private.worker_revalidate(${q(round)});`))
  return {...check,eligible_count:data.eligible_count,edge_count:data.edges.length,pair_count:result.pairs.length,reference:envelope.reference,...envelope.metrics}
  } catch(error) {
    const category=error.message==='database_54000'?'capacity':!claim?'input':error.message.startsWith('solver_')?'solver':'validation'
    try {await psql(`select private.worker_record_attempt(${q(round)},${q(worker)},${claim?.generation??'null'},${claim?.fence??'null'},${q(category)},${Math.min(60000,Math.round(performance.now()-started))});`)} catch { /* Never overwrite another worker or hide the original safe failure. */ }
    throw error
  }
}
async function main() {
  const [mode,command,round,...extra]=process.argv.slice(2)
  if(mode!=='--synthetic-shadow'||!['run','inspect','revalidate'].includes(command)||!/^[-0-9a-f]{36}$/.test(round??'')||extra.length)throw new Error('explicit_shadow_command_required')
  assertLocalDocker()
  const result=command==='run'?await runRound(round):JSON.parse(await psql(`select private.worker_${command}(${q(round)});`))
  console.log(JSON.stringify(result)) // Only aggregate counts, versions and opaque round identifier.
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(()=>{console.error('Shadow worker failed safely; inspect the local operation. No release occurred.');process.exitCode=1})
