// Generic lifecycle only. Live adapters are separately reviewed, statically registered code.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {groupById,manifestDigest,PROJECT,API,hash,freeze} from './manifest.mjs'
import {assertClean,validateObservation,fingerprints} from './observation.mjs'
import {createScope} from './scope.mjs'
import {createRequestJournal} from './auth-requests.mjs'
export function validateRuntime(runtime){
 assert.equal(runtime?.project,PROJECT,'PROJECT_REJECTED');assert.equal(runtime.endpoint,API,'ENDPOINT_REJECTED')
 assert.match(runtime.identity?.containerId,/^[a-f0-9]{64}$/,'CONTAINER_IDENTITY_REQUIRED')
 assert.match(runtime.identity.policyDigest,/^[a-f0-9]{64}$/,'POLICY_IDENTITY_REQUIRED')
 assert.ok(typeof runtime.identity.daemonId==='string'&&runtime.identity.daemonId.length>=12,'DAEMON_IDENTITY_REQUIRED')
 assert.equal(runtime.started,true,'STARTUP_REQUIRED');assert.equal(runtime.smoke,'verified_clean','SMOKE_PROOF_REQUIRED')
 assert.equal(runtime.pending,false,'PENDING_OPERATION_REJECTED')
 return runtime
}
export async function runGroup({group:id,reviewed,currentReview,ownerAuthorized,preflight,observe,driver,journal,enroll,now=()=>new Date().toISOString(),signal,timeoutMs=300000}){
 const group=groupById(id)
 assert.equal(ownerAuthorized,`run:${id}`,'OWNER_APPROVAL_REQUIRED')
 assert.match(reviewed,/^[a-f0-9]{64}$/);assert.equal(reviewed,currentReview,'REVIEW_CHANGED')
 assert.ok(driver&&typeof driver.run==='function'&&typeof driver.dispatch==='function'&&typeof driver.cleanup==='function'&&typeof driver.close==='function','LIVE_ADAPTER_NOT_IMPLEMENTED')
 const runtime=validateRuntime(await preflight())
 const prior=journal.read()
 assert.ok(!prior||['verified_clean','cleaned_failed'].includes(prior.current.status),'PENDING_ACCEPTANCE_BLOCKS_RUNS')
 for(const dependency of group.dependsOn)assert.ok([...(prior?.history??[]),prior?.current].some(r=>r?.group===dependency&&r.status==='verified_clean'&&r.reviewed===reviewed&&r.manifestDigest===manifestDigest&&hash(r.identity)===hash(runtime.identity)),'DEPENDENCY_EVIDENCE_REQUIRED')
 const lock=journal.acquire(),runId=randomUUID(),startedAt=now(),scope=createScope({runId,startedAt,group})
 let uncertain=false,inFlight=0,activeOperation=false,closed=false,phase='start'
 const abort=new AbortController(),timers=new Set()
 const interrupt=()=>{uncertain=true;abort.abort()}
 signal?.addEventListener('abort',interrupt,{once:true})
 const fail=code=>{uncertain=true;abort.abort();throw Error(code)}
 const requests=createRequestJournal({append:(...args)=>journal.append(...args),assertHeld:()=>gate(),markUncertain:()=>{uncertain=true;abort.abort()}})
 function gate(){lock.assertHeld();if(uncertain||signal?.aborted)fail('OPERATION_UNCERTAIN')}
 async function bounded(work){
  gate();inFlight++
  let timer,onAbort
  try{
   return await Promise.race([Promise.resolve().then(()=>{gate();return work(abort.signal)}),new Promise((_,reject)=>{
    onAbort=()=>reject(Error('OPERATION_INTERRUPTED'));abort.signal.addEventListener('abort',onAbort,{once:true})
    timer=setTimeout(()=>{uncertain=true;abort.abort();reject(Error('OPERATION_TIMEOUT'))},timeoutMs);timers.add(timer)
   })])
  }finally{clearTimeout(timer);timers.delete(timer);abort.signal.removeEventListener('abort',onAbort);inFlight--;gate()}
 }
 async function snapshot(baseline){
  const nonce=randomUUID(),value=await bounded(signal=>observe({runId,group:id,baseline:!!baseline,nonce,signal}))
  assert.equal(value.nonce,nonce,'FRESH_OBSERVATION_REQUIRED')
  validateObservation(value,runtime.identity,baseline);return value
 }
 try{
  journal.start({runId,lockId:lock.id,group:id,reviewed,manifestDigest,identity:runtime.identity,startedAt,plan:scope.plan})
  if(enroll)journal.append('started','runtime-enrolled',await bounded(signal=>enroll({runtime,runId,signal})))
  phase='baseline';const baseline=await snapshot();assertClean(baseline,runtime.identity)
  assert.ok(Date.parse(baseline.observedAt)>=Date.parse(startedAt),'BASELINE_TIME_REJECTED')
  journal.append('baseline_verified','baseline',{digest:hash(baseline),fingerprints:Object.fromEntries(fingerprints.map(k=>[k,baseline[k]])),...(baseline.physicalDirectoryDigest?{physicalDirectoryDigest:baseline.physicalDirectoryDigest}:{})})
  driver.attach?.({requests})
  async function operation(action,account){
   gate();if(activeOperation)fail('CONCURRENT_MUTATIONS_REJECTED');assert.ok(group.actions.includes(action),'ACTION_REJECTED')
   const signup=action==='signup',target=signup?scope.plan[account]:scope.resolve(account)
   assert.ok(target&&(!signup||Number.isInteger(account)),'OWNED_TARGET_REQUIRED')
   assert.equal(target.kind??'account','account','ACCOUNT_TARGET_REQUIRED')
   if(signup)assert.ok(!scope.certificate().accounts.some(a=>a.slot===account),'REGISTRATION_SLOT_REJECTED')
   activeOperation=true
   try{
   const requestId=randomUUID()
   journal.append('running','intent',{action,requestId,target:signup?{slot:account,email:target.email}:target})
   // An exception or lost response after intent never triggers automatic cleanup/retry.
   let result
   const frame=freeze({action,requestId,runId,startedAt,target})
   requests.begin(frame)
   try{result=await bounded(signal=>driver.dispatch(frame,signal));requests.end()}catch{fail('DISPATCH_UNCONFIRMED')}
   if(signup){
    assert.match(result?.userId??'',/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,'REGISTRATION_ACK_IDENTITY_REJECTED')
    journal.append('running','enrollment-ack',{requestId,userId:result.userId,email:target.email})
   }
   const evidence=await snapshot(baseline)
   scope.accept(evidence,signup?{signupSlot:account}:{})
   if(signup)assert.equal(result?.userId,scope.resolve(scope.account(account)).id,'REGISTRATION_ACK_IDENTITY_REJECTED')
   journal.append('running','observed',{requestId,digest:hash(evidence),certificate:scope.certificate()})
   return signup?scope.account(account):undefined
   }finally{activeOperation=false}
  }
  phase='exercise';const checks=await bounded(signal=>driver.run(Object.freeze({operation,account:slot=>scope.account(slot),registration:slot=>scope.registration(slot),plan:scope.plan}),signal))
  if(activeOperation)fail('UNAWAITED_OPERATION_REJECTED')
  assert.deepEqual(checks?.checks,group.cases.map(id=>({id,status:'passed'})),'COMPLETE_GROUP_CHECKS_REQUIRED')
  assert.equal(scope.certificate().accounts.length,group.maxAccounts,'COMPLETE_SYNTHETIC_COHORT_REQUIRED')
  journal.append('running','checks',{checks:group.cases})
  gate();phase='shutdown';await bounded(signal=>driver.close(signal));closed=true
  if(driver.networkState){const state=driver.networkState();assert.ok(state.closed&&!state.inFlight&&!state.active&&!state.failed,'BROWSER_SHUTDOWN_UNCONFIRMED');journal.append('running','browser-closed',{closed:true,inFlight:0})}
  const quiet=await snapshot(baseline);scope.accept(quiet)
  assert.equal(quiet.dispatchQuiescent,true,'DISPATCH_QUIESCENCE_UNCONFIRMED')
  assert.equal(quiet.counts.activeBackendSessions,0,'ACTIVE_BACKEND_SESSION')
  requests.assertQuiet()
  if(driver.requiresSeparateCleanup){
   journal.append('awaiting_cleanup','awaiting-cleanup',{certificate:scope.certificate(),digest:hash(quiet),cleanup:'separate_owner_approval_required'})
   return {group:id,status:'awaiting_cleanup',cleanup:'not_started',operationLock:'retained',betaInitialized:false,productionEnabled:false}
  }
  phase='cleanup'
  for(const handle of scope.cleanupHandles()){
   gate();const target=scope.resolve(handle)
   const before=await snapshot(baseline);scope.accept(before,{cleanup:true})
   assert.equal(before.dispatchQuiescent,true,'DISPATCH_QUIESCENCE_UNCONFIRMED')
   const exists=target.kind==='account'?before.users.some(u=>u.id===target.id):target.kind==='storage-object'?before.objects.some(o=>o.id===target.id):before.resources.some(r=>r.id===target.id&&r.kind===target.kind)
   journal.append('cleaning','cleanup-intent',{target,alreadyAbsent:!exists})
   if(exists)try{await bounded(signal=>driver.cleanup(freeze({runId,target}),signal))}catch{fail('CLEANUP_UNCONFIRMED')}
   const after=await snapshot(baseline);scope.accept(after,{cleanup:true})
   const present=target.kind==='account'?after.users.some(u=>u.id===target.id):target.kind==='storage-object'?after.objects.some(o=>o.id===target.id)||after.physicalKeys.includes(target.key):after.resources.some(r=>r.id===target.id&&r.kind===target.kind)
   assert.ok(!present,'EXACT_CLEANUP_UNCONFIRMED')
   journal.append('cleaning','cleanup-observed',{kind:target.kind,id:target.id,digest:hash(after)})
  }
  phase='verification';const final=await snapshot(baseline);assertClean(final,runtime.identity,baseline)
  gate();journal.append('verified_clean','complete',{digest:hash(final),cleanup:'independently_verified',acceptancePassed:true})
  lock.release()
  return {group:id,status:'verified_clean',cleanup:'independently_verified',betaInitialized:false,productionEnabled:false}
 }catch{
  // No automatic recovery or fixture deletion. Even assertion failures retain the lock.
  uncertain ||= !!inFlight||['shutdown','cleanup','verification'].includes(phase);abort.abort()
  try{journal.append(uncertain?'uncertain':'failed','stopped',{phase,code:uncertain?'DISPATCH_OR_CLEANUP_UNCONFIRMED':'OWNER_REVIEW_REQUIRED'})}catch{/* lock remains authoritative if journal persistence failed */}
  throw Error(uncertain?'DISPATCH_OR_CLEANUP_UNCONFIRMED':'ACCEPTANCE_BLOCKED')
 }finally{
  for(const timer of timers)clearTimeout(timer);signal?.removeEventListener('abort',interrupt)
  if(!closed){
   let closeTimer
   try{await Promise.race([driver.close(abort.signal),new Promise((_,reject)=>{closeTimer=setTimeout(()=>reject(Error('BROWSER_SHUTDOWN_UNCONFIRMED')),5000)})]);if(driver.networkState){const state=driver.networkState();if(state.closed&&!state.inFlight&&!state.active&&!state.failed){const status=journal.read().current.status;journal.append(status,'browser-closed',{closed:true,inFlight:0})}}}
   catch{/* only bounded browser shutdown; no database recovery */}
   finally{clearTimeout(closeTimer)}
  }
 }
}
