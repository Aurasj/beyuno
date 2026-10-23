// A quiet interval is supporting evidence, never a substitute for acknowledged dispatch.
import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'
import {hash} from './manifest.mjs'
export function assertAcknowledged(run){
 const acknowledgments=new Set(run.events.filter(e=>e.kind==='request-acknowledged').map(e=>e.data.id))
 for(const event of run.events.filter(e=>e.kind==='request-intent')){
  assert.ok(run.events.some(e=>e.kind==='request-submitted'&&e.data.id===event.data.id)&&acknowledgments.has(event.data.id),'PENDING_AUTH_DISPATCH')
 }
}
export async function establishQuiescence({journal,sample,browserState,signal,wait=ms=>delay(ms,undefined,{signal}),samples=3,intervalMs=250}){
 assert.ok(samples>=3&&intervalMs>=250,'QUIESCENCE_WINDOW_REJECTED')
 let previous,last
 for(let i=0;i<samples;i++){
  assert.ok(!signal?.aborted,'QUIESCENCE_INTERRUPTED')
  const record=journal.read();assertAcknowledged(record.current)
  const state=browserState()
  assert.ok(['closed','failed','active'].every(k=>typeof state[k]==='boolean'),'BROWSER_STATE_REQUIRED')
  assert.ok(!state.failed&&!state.active&&state.inFlight===0,'BROWSER_DISPATCH_PENDING')
  if(['cleaning','awaiting_cleanup','uncertain','failed'].includes(record.current.status))assert.equal(state.closed,true,'BROWSER_SHUTDOWN_REQUIRED')
  last=await sample()
  assert.equal(last.smtpActive,0,'SMTP_WORK_PENDING');assert.equal(last.database.activeBackendSessions,0,'DATABASE_WORK_PENDING')
  for(const digest of [last.mail.digest,last.storage.directoryDigest,last.servicesDigest])assert.match(digest??'',/^[a-f0-9]{64}$/,'QUIESCENCE_EVIDENCE_REQUIRED')
  const digest=hash({database:last.database.dataDigest??last.database,mail:last.mail.digest,storage:last.storage.directoryDigest,services:last.servicesDigest})
  if(previous)assert.equal(digest,previous,'ASYNCHRONOUS_CHANGE_DETECTED')
  previous=digest;assertAcknowledged(journal.read().current)
  if(i<samples-1)await wait(intervalMs)
 }
 return {...last,dispatchQuiescent:true,quiescenceDigest:previous}
}
