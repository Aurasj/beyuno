import {runManagedPhotoWorkflow} from './managed-photo/worker.mjs'
import {RestrictedClient as Client} from './serverless/postgres.mjs'
import {pathToFileURL} from 'node:url'
import {processDeletion,readDeletionJob} from './account-privacy/worker.mjs'
import {processPrivacyQueueTick} from './account-privacy/queue.mjs'
import {cloudPrivacyConfig,createCloudPrivacyDatabase,createCloudPrivacyAuth,createManagedErasureGate,createScopedStorageErasure,managedErasureReport} from './account-privacy/cloud.mjs'
export function parseCloudPrivacy(args){
  if(args.length===1&&args[0]==='--process-queue')return {mode:'--process-queue'}
  if(args.length===1&&args[0]==='--status')return {mode:'--status'}
  if(args.length!==2||!['--inspect','--inspect-erasure','--process'].includes(args[0])||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(args[1]))throw Error('CLOUD_PRIVACY_COMMAND_REQUIRED')
  return {mode:args[0],request:args[1]}
}
export async function hostedPrivacy(args,env,{ClientClass=Client,configure=cloudPrivacyConfig,request=fetch,onStage=()=>{},managedDispatchAllowed=false}={}){
  const command=parseCloudPrivacy(args),processing=command.mode==='--process'||command.mode==='--process-queue',config=await configure(env,processing?'--process':'--inspect')
  const client=new ClientClass(config.db),database=createCloudPrivacyDatabase(client,command.request)
  try{
    onStage('connection');await client.connect();await database.check()
    if(command.mode==='--status')return await database.queueStatus()
    if(command.mode==='--process-queue'){
      return await processPrivacyQueueTick({
        claimNext:()=>database.claimNext(),
        renew:()=>database.renewLease(),
        process:async(requestId,{renewLease,onStage:stage})=>{
          onStage('request_lock');await database.lock()
          const db=(name,...args)=>database.call(name,...args)
          if(managedDispatchAllowed&&env.BEYUNO_MANAGED_PHOTO_DELETION_ENABLED==='owner-approved'){
            const result=await runManagedPhotoWorkflow(requestId,{database,storageKey:config.storageKey,authKey:config.authKey,request,dispatchAllowed:true})
            if(result?.state==='retention_review'&&result.erasure_complete===false)return result
            throw Object.assign(new Error('privacy_provider_evidence_pending'),{code:'EVIDENCE'})
          }
          return processDeletion(requestId,{db,physical:createManagedErasureGate(()=>database.job),
            auth:createCloudPrivacyAuth(config.authKey,()=>database.job,request),
            storage:createScopedStorageErasure(config.storageKey,()=>database.job,request),onStage:stage,renewLease})
        },
        complete:()=>database.queueComplete(),
        fail:(_claim,detail)=>database.queueFail(detail),
        onStage,
      })
    }
    if(command.mode==='--process'){onStage('request_lock');await database.lock()}
    const db=database.call
    onStage('scope_validation');const job=await readDeletionJob(command.request,{db})
    if(command.mode==='--inspect-erasure')return managedErasureReport(job)
    if(command.mode==='--inspect')return {state:job.state,owned_objects:job.objects.length,
      erasure_evidence:job.objects.length||job.quarantine_debt===true?'unavailable':'no_owned_photo_keys',mutation:'not_dispatched',erasure_complete:false}
    if(managedDispatchAllowed&&env.BEYUNO_MANAGED_PHOTO_DELETION_ENABLED==='owner-approved')return await runManagedPhotoWorkflow(command.request,{database,storageKey:config.storageKey,authKey:config.authKey,request,dispatchAllowed:true})
    return await processDeletion(command.request,{db,
      physical:createManagedErasureGate(()=>database.job),
      auth:createCloudPrivacyAuth(config.authKey,()=>database.job,request),
      storage:createScopedStorageErasure(config.storageKey,()=>database.job,request),onStage})
  }finally{await client.end()}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  let stage='command'
  hostedPrivacy(process.argv.slice(2),process.env,{onStage:s=>{stage=s}}).then(r=>console.log(JSON.stringify(r))).catch(e=>{
    const codes=new Set(['CLOUD_ERASURE_EVIDENCE_UNAVAILABLE','privacy_quarantine_erasure_unconfirmed','CLOUD_PRIVACY_REQUEST_BUSY','CLOUD_PRIVACY_DATABASE_UNCONFIRMED',
      'CLOUD_AUTH_ERASURE_UNCONFIRMED','database_42501','database_PT409'])
    console.error(JSON.stringify({code:codes.has(e.message)?e.message:'CLOUD_PRIVACY_UNCONFIRMED',stage,
      action:'preserve_request_and_review_no_automatic_retry',erasure_complete:false}));process.exitCode=1
  })
}
