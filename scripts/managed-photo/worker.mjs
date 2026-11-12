// Supabase-only integration of the immutable, separately reviewed coordinator.
import {createHash} from 'node:crypto'
import {createManagedPhotoDeletion} from '../photo-erasure-implementation/coordinator.mjs'
import {createManagedPhotoStorage} from '../photo-erasure-implementation/storage.mjs'
const cloud='https://exampleprojectrefabc.supabase.co'
const sha=b=>createHash('sha256').update(b).digest('hex')
export function managedPhotoJournal(database,request){
 const call=(op,job,p,signal)=>database.managed(op,request,job?.claim??null,job?.fence??null,p,signal)
 return {
  claim:(requestId,{limit,signal})=>{if(requestId!==request)throw Error('PMD_REQUEST_SCOPE');return call('claim',null,{limit},signal)},
  current:(job,{signal})=>call('current',job,{},signal),
  record:(job,object,evidence,{signal})=>call('record',job,{object,evidence},signal),
  finish:(job,{signal})=>call('finish',job,{},signal),
  markPending:(job,p,{signal})=>call('pending',job,p,signal),
 }
}
export function createManagedAuthority(database,secret,request=fetch){
 const credential=sha(secret)
 return async(job,{signal})=>{
  const config=await database.managed('authority_config',job.request,job.claim,job.fence,{credential_digest:credential},signal)
  if(config?.credential_digest!==credential||!/^[a-f0-9]{64}$/.test(config.scope_evidence??'')||!Array.isArray(config.controls)||config.controls.length!==2)throw Error('PMD_AUTHORITY_SCOPE')
  const buckets=new Set()
  for(const o of config.controls){
   if(!o||Object.keys(o).sort().join(',')!=='bucket,hash,key'||!['private-profile-photos','private-photo-quarantine'].includes(o.bucket)||buckets.has(o.bucket)
    ||!new RegExp('^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\\.'+(o.bucket==='private-profile-photos'?'jpg':'bin')+'$').test(o.key??'')||!/^[a-f0-9]{64}$/.test(o.hash??'')
    ||job.objects.some(v=>v.bucket===o.bucket&&v.key===o.key))throw Error('PMD_CONTROL_SCOPE')
   buckets.add(o.bucket)
   const r=await request(cloud+'/storage/v1/object/'+o.bucket+'/'+o.key,{method:'GET',headers:{apikey:secret},redirect:'error',cache:'no-store',signal})
   if(r.status!==200){await r.body?.cancel();throw Error('PMD_CONTROL_UNCONFIRMED')}
   const hash=createHash('sha256');let bytes=0
   try{for await(const chunk of r.body??[]){bytes+=chunk.length;if(bytes>5000000)throw Error('PMD_CONTROL_LIMIT');hash.update(chunk)}if(!bytes||hash.digest('hex')!==o.hash)throw Error('PMD_CONTROL_UNCONFIRMED')}
   finally{await r.body?.cancel().catch(()=>{})}
  }
  const bound=await database.managed('authority_record',job.request,job.claim,job.fence,{credential_digest:credential,scope_evidence:config.scope_evidence,controls:config.controls},signal)
  if(bound?.recorded!==true)throw Error('PMD_AUTHORITY_COMMIT_UNCONFIRMED')
  return {authority_verified:true,positive_control_passed:true}
 }
}
export async function runManagedPhotoWorkflow(requestId,options={}){
 if(options.dispatchAllowed!==true)return {state:'disabled',code:'PMD_DISABLED',physical_erasure_verified:false,account_erasure_complete:false}
 const {database,storageKey,authKey,request=fetch}=options
 const journal=managedPhotoJournal(database,requestId)
 const storage=createManagedPhotoStorage({secret:storageKey,verifyAuthority:createManagedAuthority(database,storageKey,request),request})
 const result=await createManagedPhotoDeletion({journal,storage,dispatchAllowed:true}).process(requestId)
 if(result.state!=='application_photos_deleted')return result
 // The new SQL path independently validates photo completion and Auth erasure.
 // It never calls privacy_object_verified or changes historical physical proof.
 try{
  const scope=database.managedScope
  const actor=await database.managed('auth_ready',requestId,scope.claim,scope.fence,{},AbortSignal.timeout(4000))
  if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(actor?.user??'')||actor.application_photo_deletion_complete!==true||!/^sb_secret_[A-Za-z0-9_-]+$/.test(authKey??'')||authKey===storageKey)throw Error('PMD_AUTH_SCOPE')
  const response=await request(cloud+'/auth/v1/admin/users/'+actor.user,{method:'DELETE',headers:{apikey:authKey,'Content-Type':'application/json'},body:'{"should_soft_delete":true}',redirect:'error',signal:AbortSignal.timeout(4000)})
  await response.body?.cancel();if(!response.ok)throw Error('PMD_AUTH_UNCONFIRMED')
  const finished=await database.managedFinish(requestId,scope.claim,scope.fence)
  if(finished?.state!=='retention_review'||finished.application_photo_deletion_complete!==true||finished.managed_operational_processing_complete!==true||finished.physical_erasure_verified!==false||finished.account_erasure_complete!==false||finished.erasure_complete!==false)throw Error('PMD_ACCOUNT_RECEIPT_REJECTED')
  return finished
 }catch{
  const scope=database.managedScope
  if(scope)try{await database.managed('pending',requestId,scope.claim,scope.fence,{code:'PMD_OPERATION_UNCONFIRMED'},AbortSignal.timeout(1000))}catch{/* Preserve lease and inventory on uncertainty. */}
  // Keep the committed photo stage visible, but never imply account completion.
  return {...result,state:'pending',code:'PMD_ACCOUNT_STAGE_PENDING'}
 }
}
