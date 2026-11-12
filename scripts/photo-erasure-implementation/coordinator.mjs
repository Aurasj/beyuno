// Separate managed-evidence path. Does not import or change the physical-proof worker.
export const POLICY_ID='supabase-provider-managed-photo-deletion-v1'
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v)
const key=(bucket,v)=>typeof v==='string'&&(bucket==='private-profile-photos'?/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.jpg$/:bucket==='private-photo-quarantine'?/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.bin$/:/a^/).test(v)
const integer=(v,min=0,max=10000)=>Number.isSafeInteger(v)&&v>=min&&v<=max
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const fail=code=>{throw Error(code)}
const fields='request user policy policyEnabled providerReviewCurrent claim fence leaseUntil inventoryDigest total receipted objects inventoryComplete inventoryUnique accessRevoked newWritesBlocked lateWritesSettled activeProcessing uncertainWrites cleanupDebt recoveryRequired'.split(' ')
export function validateManagedPhotoJob(j,request,now){
 if(!j||Object.keys(j).length!==fields.length||Object.keys(j).some(k=>!fields.includes(k))||j.request!==request||!uuid(j.user)||j.policy!==POLICY_ID||j.policyEnabled!==true||j.providerReviewCurrent!==true
 ||!uuid(j.claim)||!integer(j.fence,1,Number.MAX_SAFE_INTEGER)||!integer(j.leaseUntil,1,Number.MAX_SAFE_INTEGER)||j.leaseUntil<=now
 ||!digest(j.inventoryDigest)||!integer(j.total)||!integer(j.receipted)||j.receipted>j.total||!Array.isArray(j.objects)||j.objects.length>25||j.objects.length>j.total
 ||j.inventoryComplete!==true||j.inventoryUnique!==true||j.accessRevoked!==true||j.newWritesBlocked!==true||j.lateWritesSettled!==true
 ||!integer(j.activeProcessing)||!integer(j.uncertainWrites)||!integer(j.cleanupDebt)||j.activeProcessing!==0||j.uncertainWrites!==0
 ||j.recoveryRequired!==false)fail('PMD_JOB_NOT_READY')
 const keys=new Set()
 for(const o of j.objects){if(!o||Object.keys(o).sort().join(',')!=='bucket,key,kind'||!key(o.bucket,o.key)||!['processed','retired','quarantine'].includes(o.kind)
 ||(o.kind==='quarantine')!==(o.bucket==='private-photo-quarantine')||keys.has(o.bucket+'/'+o.key))fail('PMD_INVENTORY_REJECTED');keys.add(o.bucket+'/'+o.key)}
 return Object.freeze({...j,objects:Object.freeze(j.objects.map(o=>Object.freeze({...o})))})
}
export function sameManagedPhotoScope(a,b){return a.request===b.request&&a.user===b.user&&a.claim===b.claim&&a.fence===b.fence&&a.leaseUntil===b.leaseUntil&&a.inventoryDigest===b.inventoryDigest&&a.total===b.total&&a.policy===b.policy}
const receipt=(state,code,count=0)=>({state,code,objects_checked:count,policy_id:POLICY_ID,
 application_photo_deletion_complete:state==='application_photos_deleted',physical_erasure_verified:false,account_erasure_complete:false})
// journal is a restricted durable SQL port, NOT a user-provided snapshot or in-memory
// approval flag. See the integration contract. Every method rechecks the live fence.
export function createManagedPhotoDeletion({journal,storage,dispatchAllowed=false,now=Date.now,budgetMs=20000}){
 if(!integer(budgetMs,1,20000)||typeof dispatchAllowed!=='boolean')throw Error('PMD_CONFIGURATION_REJECTED')
 return {async process(request){
  if(!uuid(request))return receipt('pending','PMD_REQUEST_REJECTED')
  if(!dispatchAllowed)return receipt('disabled','PMD_DISABLED') // no port/credential access
  const started=now(),until=started+budgetMs;let job,checked=0,stage='claim'
  const step=async fn=>{
   const ms=Math.min(until-now(),job?job.leaseUntil-now():budgetMs)
   if(!Number.isFinite(ms)||ms<=0)fail('PMD_DEADLINE')
   const controller=new AbortController();let timer
   try{return await Promise.race([Promise.resolve().then(()=>fn(controller.signal)),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('PMD_DEADLINE'))},ms)})])}
   finally{clearTimeout(timer);controller.abort()}
  }
  try{
   job=validateManagedPhotoJob(await step(signal=>journal.claim(request,{limit:25,signal})),request,now())
   const assertCurrent=async()=>{const current=validateManagedPhotoJob(await step(signal=>journal.current(job,{signal})),request,now());if(!sameManagedPhotoScope(job,current))fail('PMD_FENCE_CHANGED');return current}
   stage='authority';const authority=await step(signal=>storage.verifyAuthority(job,{signal}));if(authority?.authority_verified!==true||authority?.positive_control_passed!==true)fail('PMD_AUTHORITY_UNCONFIRMED')
   for(const o of job.objects){
    stage='scope';await assertCurrent()
    stage='delete';const deletion=await step(signal=>storage.removeExact(o,{signal}))
    if(deletion?.provider_acknowledged!==true||deletion?.physical_erasure_verified!==false)fail('PMD_DELETE_UNCONFIRMED')
    stage='absence';const absence=await step(signal=>storage.observeAbsence(o,{signal}))
    if(absence?.namespace_absent!==true||absence?.semantics!=='typed_authenticated_object_absence'||absence?.physical_erasure_verified!==false)fail('PMD_ABSENCE_UNCONFIRMED')
    stage='scope';await assertCurrent()
    stage='record';const r=await step(signal=>journal.record(job,o,{provider_acknowledged:true,namespace_absent:true,semantics:'typed_authenticated_object_absence',policy_id:POLICY_ID,authority_verified:true,positive_control_passed:true,physical_erasure_verified:false},{signal}))
    if(r?.recorded!==true)fail('PMD_JOURNAL_UNCONFIRMED');checked++
   }
   stage='scope';const final=await assertCurrent()
   // SQL must independently check the COMPLETE inventory/receipts, processing,
   // quarantine debt, authority-bound evidence and ownership. No JS success shortcut.
   if(final.receipted!==job.total||final.cleanupDebt!==0)return receipt('pending','PMD_MORE_WORK',checked)
   stage='finish';const outcome=await step(signal=>journal.finish(job,{signal}))
   if(outcome?.physical_erasure_verified!==false||outcome?.account_erasure_complete!==false||outcome?.policy_id!==POLICY_ID)fail('PMD_COMPLETION_REJECTED')
   if(outcome.state==='pending')return receipt('pending','PMD_MORE_WORK',checked)
   if(outcome.state!=='application_photos_deleted'||outcome.receipted!==job.total||outcome.total!==job.total
    ||final.receipted!==job.total||final.cleanupDebt!==0)fail('PMD_COMPLETION_REJECTED')
   return receipt('application_photos_deleted','PMD_APPLICATION_PHOTOS_DELETED',checked)
  }catch{
   // Unknown outcomes remain pending. No retry, Auth deletion, old physical-proof
   // RPC, scope deletion or success is inferred. Lease expiry/server fencing owns
   // recovery; a late response cannot authorise a later generation.
   if(job&&now()<until)try{await step(signal=>journal.markPending(job,{code:stage==='delete'?'PMD_DELETE_UNCONFIRMED':stage==='absence'?'PMD_ABSENCE_UNCONFIRMED':'PMD_OPERATION_UNCONFIRMED'},{signal}))}catch{/* Preserve original uncertainty; no raw exception logging. */}
   return receipt('pending','PMD_OPERATION_UNCONFIRMED',checked)
  }
 }}
}
