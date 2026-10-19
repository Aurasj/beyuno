// One bounded iteration, suitable for an external scheduler after separate approval.
// No timers, cron registration, networking, owner credentials or activation here.
import {randomUUID} from 'node:crypto'
import {solverDigest} from './matching-shadow-precomputation.mjs'
import {decodeOperationalManifest} from './matching-operational.mjs'
import {runBoundedSolver,validateResult} from './matching-worker-core.mjs'
const category=error=>/capacity/.test(error.message)?'capacity':/manifest|candidate|edge/.test(error.message)?'input':/solver/.test(error.message)?'solver':/objective|pair|result/.test(error.message)?'validation':'worker'
export async function runDailyIteration({backend,root=null,release=false,solve=runBoundedSolver}){
 if(typeof release!=='boolean')throw Error('explicit_release_mode')
 const step=await backend.tick(root)
 if(!['prepare','ready','disabled','waiting','busy','completed','failed','cancelled','recovery_pending','history_blocked'].includes(step?.status))throw Error('backend_protocol')
 if(!['prepare','ready'].includes(step.status))return {status:step.status}
 let prepared=step,metrics
 if(step.status==='prepare'){
  const worker=randomUUID(),request=randomUUID(),solver=await solverDigest()
  const claim=await backend.claim(step.round_id,worker,solver)
  if(claim.status!=='leased')return {status:claim.status}
  try{
   const data=decodeOperationalManifest(claim),envelope=await solve(data),result=validateResult(data,envelope)
   if(await solverDigest()!==solver)throw Error('solver_identity_changed')
   await backend.store(step.round_id,worker,claim.generation,claim.fence,request,result)
   metrics=envelope.metrics
  }catch(error){
   const failure=category(error)
   // A separate committed transaction records bounded categories after rollback.
   // Stale fences cannot record against a successor. Never log the original error.
   try{await backend.failure(step.round_id,claim.generation,claim.fence,failure)}catch{/* successor/database may be unavailable */}
   return {status:'retryable_failure',category:failure}
  }
  prepared=await backend.tick(root)
 }
 if(prepared.status!=='ready')return {status:prepared.status}
 if(!release||!prepared.admission_open)return {status:'prepared',metrics}
 // Only DB-returned durable ownership is replayed. The publisher samples its own
 // clock again after locking; this admission hint is never authority to publish.
 const result=await backend.publish(prepared.round_id,prepared.worker,prepared.generation,prepared.fence,prepared.request_id)
 return {status:result.status,pair_count:result.pair_count,metrics}
}
