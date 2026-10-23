import assert from 'node:assert/strict'
import {validateJob} from './delivery.mjs'
// DB owns eligibility, global cooldowns, leases, retries, cancellation and journaling.
// A provider acknowledgment is never described as display/read confirmation.
export async function deliverOne(db,send,{signal}={}){
 const job=await db('push_claim')
 if(job===null)return 'idle'
 validateJob(job)
 if(signal?.aborted)return 'uncertain'
 if(await db('push_authorize',job.id,job.lease)!==true)return 'cancelled'
 if(signal?.aborted)return 'uncertain'
 const outcome=await send(job)
 assert.ok(['accepted','invalid','failed','retry','uncertain'].includes(outcome.result))
 const acknowledged=await db('push_result',job.id,job.lease,outcome.result,outcome.delay)
 if(acknowledged!==true)throw Error('PUSH_RESULT_UNCONFIRMED')
 return outcome.result
}
export async function runWorker(db,send,publicKey,{signal,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),now=Date.now}={}){
 let nextTick=0
 while(!signal?.aborted){
  const config=await db('push_ready')
  assert.ok(config?.enabled&&config.origin==='http://localhost:5173'&&config.public_key===publicKey,'PUSH_CONFIGURATION_REJECTED')
  if(now()>=nextTick){await db('push_tick');nextTick=now()+30000}
  const state=await deliverOne(db,send,{signal})
  if(state==='idle')await wait(1000)
 }
}
