// Conservative recovery design: no adoption of unknown commits and no automatic cleanup.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {groupById,hash,freeze,manifestDigest} from './manifest.mjs'
import {validateObservation,assertClean} from './observation.mjs'
import {validateRuntime} from './runner.mjs'
import {assertAuthAbsence} from './auth-evidence.mjs'
export function reconcilePending(record,evidence,runtime){
 const run=record.current,group=groupById(run.group)
 assert.deepEqual(run.identity,runtime.identity,'RECOVERY_IDENTITY_REJECTED')
 assert.equal(run.manifestDigest,manifestDigest,'MANIFEST_CHANGED')
 const baseline=run.events.find(e=>e.kind==='baseline')?.data.fingerprints
 assert.ok(baseline,'BASELINE_PROOF_REQUIRED')
 validateObservation(evidence,runtime.identity,baseline)
 assert.equal(evidence.counts.activeBackendSessions,0,'ACTIVE_BACKEND_SESSION')
 assert.equal(evidence.dispatchQuiescent,true,'DISPATCH_QUIESCENCE_UNCONFIRMED')
 const observed=new Set(run.events.filter(e=>e.kind==='observed').map(e=>e.data.requestId))
 const pending=run.events.filter(e=>e.kind==='intent'&&!observed.has(e.data.requestId))
 assert.equal(pending.length,0,'UNREGISTERED_COMMIT_REQUIRES_OWNER_REVIEW')
 const acknowledgments=new Set(run.events.filter(e=>e.kind==='request-acknowledged').map(e=>e.data.id))
 assert.ok(run.events.filter(e=>e.kind==='request-intent').every(e=>acknowledgments.has(e.data.id)),'AUTH_RESPONSE_UNCONFIRMED')
 const certificate=run.events.filter(e=>e.kind==='observed').at(-1)?.data.certificate??{runId:run.runId,group:run.group,startedAt:run.startedAt,accounts:[],resources:[],digest:hash([])}
 assert.equal(certificate.runId,run.runId);assert.equal(certificate.group,run.group);assert.equal(certificate.startedAt,run.startedAt)
 assert.equal(certificate.digest,hash(certificate.resources),'CERTIFICATE_REJECTED')
 assert.deepEqual(certificate.accounts,certificate.resources.filter(r=>r.kind==='account'),'CERTIFICATE_REJECTED')
 const ids=new Set(certificate.accounts.map(a=>a.id))
 for(const account of certificate.accounts){
  assert.ok(Number.isInteger(account.slot)&&run.plan[account.slot]?.email===account.email,'CERTIFICATE_NAMESPACE_REJECTED')
  assert.ok(Date.parse(account.createdAt)>=Date.parse(run.startedAt),'PREEXISTING_ACCOUNT_REJECTED')
 }
 for(const user of evidence.users){
  const account=certificate.accounts.find(a=>a.id===user.id)
  assert.ok(account&&user.email===account.email&&user.createdAt===account.createdAt&&user.originUserId===account.id&&user.originRecordedAt===account.originRecordedAt,'RECOVERY_OWNERSHIP_REJECTED')
 }
 const resources=certificate.resources
 for(const resource of resources){
  assert.ok(group.resourceKinds.includes(resource.kind),'RESOURCE_KIND_REJECTED')
  assert.ok(resource.kind==='account'||ids.has(resource.ownerId),'RESOURCE_OWNERSHIP_REJECTED')
 }
 for(const resource of [...evidence.resources,...evidence.objects.map(o=>({...o,kind:'storage-object'}))]){
  const own=resources.find(r=>r.id===resource.id&&r.kind===resource.kind)
  assert.ok(own&&own.ownerId===resource.ownerId&&own.createdAt===resource.createdAt,'UNKNOWN_COMMITTED_RESOURCE')
  if(own.kind==='storage-object')assert.ok(own.key===resource.key&&own.assetId===resource.assetId,'STORAGE_OWNERSHIP_REJECTED')
  if(own.kind==='mail-message')for(const field of ['recipient','mailbox','messageId','digest'])assert.equal(own[field],resource[field],'MAIL_OWNERSHIP_REJECTED')
 }
 assert.ok(evidence.physicalKeys.every(key=>resources.some(r=>r.kind==='storage-object'&&r.key===key)),'UNATTRIBUTED_STORAGE_OBJECT')
 const order=['storage-object','mail-message','photo-asset','photo-approval','disclosure','appeal','sanction','notice','report','moderator','message','connection','match','round','account']
 return freeze({baseline,targets:[...resources].sort((a,b)=>order.indexOf(a.kind)-order.indexOf(b.kind))})
}
function present(evidence,target){return target.kind==='account'?evidence.users.some(u=>u.id===target.id):target.kind==='storage-object'?evidence.objects.some(o=>o.id===target.id)||evidence.physicalKeys.includes(target.key):evidence.resources.some(r=>r.id===target.id&&r.kind===target.kind)}
export async function resumeCleanup({reviewed,currentReview,ownerAuthorized,preflight,observe,driver,journal,assertOrphaned,timeoutMs=30000,signal}){
 assert.ok(!signal?.aborted,'CLEANUP_INTERRUPTED')
 const record=journal.read();assert.ok(record&&['awaiting_cleanup','failed','uncertain','cleaning'].includes(record.current.status),'PENDING_RUN_REQUIRED')
 assert.equal(ownerAuthorized,`cleanup:${record.current.group}`,'OWNER_CLEANUP_APPROVAL_REQUIRED')
 assert.equal(reviewed,currentReview,'REVIEW_CHANGED');assert.equal(reviewed,record.current.reviewed,'REVIEW_CHANGED')
 // Recovery preflight must validate the particular orphan lock, never suppress unknown state.
 const runtime=validateRuntime(await preflight({recovery:true}))
 const lock=journal.adoptForCleanup(assertOrphaned),runId=record.current.runId
 let timer
 const abort=new AbortController()
 const interrupt=()=>abort.abort();signal?.addEventListener('abort',interrupt,{once:true})
 async function bounded(work){
  lock.assertHeld()
  let onAbort
  try{
   assert.ok(!abort.signal.aborted,'CLEANUP_INTERRUPTED')
   return await Promise.race([work(abort.signal),new Promise((_,reject)=>{onAbort=()=>reject(Error('CLEANUP_INTERRUPTED'));abort.signal.addEventListener('abort',onAbort,{once:true});timer=setTimeout(()=>{abort.abort();reject(Error('CLEANUP_TIMEOUT'))},timeoutMs)})])
  }finally{clearTimeout(timer);abort.signal.removeEventListener('abort',onAbort);lock.assertHeld()}
 }
 try{
  async function snapshot(){const nonce=randomUUID(),result=await bounded(signal=>observe({runId,signal,recovery:true,nonce}));assert.equal(result.nonce,nonce,'FRESH_OBSERVATION_REQUIRED');return result}
  let evidence=await snapshot(),plan=reconcilePending(record,evidence,runtime)
  for(const target of plan.targets){
   journal.append('cleaning','cleanup-intent',{target,alreadyAbsent:!present(evidence,target)})
   if(present(evidence,target))await bounded(signal=>driver.cleanup(freeze({runId,target}),signal))
   evidence=await snapshot();reconcilePending(record,evidence,runtime)
   assert.ok(!present(evidence,target),'EXACT_CLEANUP_UNCONFIRMED')
   journal.append('cleaning','cleanup-observed',{kind:target.kind,id:target.id,digest:hash(evidence)})
  }
  const retained=record.current.group==='auth'?journal.read().current.events.find(e=>e.kind==='audit-preserved')?.data:null
  if(retained)assertAuthAbsence(evidence,runtime.identity,plan.baseline,retained)
  else assertClean(evidence,runtime.identity,plan.baseline)
  const checks=record.current.events.find(e=>e.kind==='checks')?.data.checks
  const passed=hash(checks??[])===hash(groupById(record.current.group).cases),status=passed?'verified_clean':'cleaned_failed'
  journal.append(status,'complete',{digest:hash(evidence),cleanup:'independently_verified',acceptancePassed:passed,...(retained?{retainedAudit:retained.digest}:{})})
  await lock.release();return {status,cleanup:'independently_verified'}
 }catch{
  abort.abort();try{journal.append('uncertain','stopped',{phase:'cleanup',code:'CLEANUP_UNCONFIRMED'})}catch{/* retain both locks */}
  throw Error('CLEANUP_UNCONFIRMED')
 }finally{signal?.removeEventListener('abort',interrupt)}
}
