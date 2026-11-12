// Local, explicitly scoped contract execution. No cron or real-user launcher.
import {randomUUID} from 'node:crypto'
import {psql,sqlLiteral as q} from './matching-worker-local-db.mjs'
import {runBoundedSolver,validateResult} from './matching-worker-core.mjs'
import {solverDigest} from './matching-shadow-precomputation.mjs'
export const contractSql=(sql,options={})=>psql("set local role matching_contract_worker;set local transaction_timeout='15s';"+sql,{...options,role:null})
import {decodeOperationalManifest} from './hosted-matching/manifest.mjs'
export {decodeOperationalManifest} from './hosted-matching/manifest.mjs'

export async function prepareOperational(round,{afterSolve=async()=>{},execute=contractSql}={}){
 const worker=randomUUID(),request=randomUUID(),solver=await solverDigest()
 const claim=JSON.parse(await execute(`select private.operational_claim(${q(round)},${q(worker)},${q(solver)});`))
 if(claim.status!=='leased')return{status:claim.status}
 const data=decodeOperationalManifest(claim),envelope=await runBoundedSolver(data),result=validateResult(data,envelope)
 await afterSolve({round,worker,request,claim,data,result})
 if(await solverDigest()!==solver)throw Error('solver_identity_changed')
 const store=`select private.operational_store(${q(round)},${q(worker)},${claim.generation},${claim.fence},${q(request)},${q(JSON.stringify(result))}::jsonb);`
 await execute(store)
 return{round,worker,request,generation:claim.generation,fence:claim.fence,data,result,metrics:envelope.metrics,store,
  publish:`select private.operational_publish(${q(round)},${q(worker)},${claim.generation},${claim.fence},${q(request)});`}
}
export async function publishOperational(prepared){return JSON.parse(await contractSql(prepared.publish))}
