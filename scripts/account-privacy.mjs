// Explicit operational worker, never imported into Vite or started automatically.
import {pathToFileURL} from 'node:url'
import {createLinuxPhotoBackend} from './private-photo/linux-runtime.mjs'
import {createPrivateStorage} from './private-photo/storage.mjs'
import {linuxPhotoTarget} from './private-photo/targets.mjs'
import {createPrivacyAuth,processDeletion} from './account-privacy/worker.mjs'
import {createPhysicalVerifier} from './account-privacy/physical.mjs'
import {formatFailure} from './linux-fresh/diagnostics.mjs'
const stages=new Set(['command','owner_terminal','runtime_setup','server_key','request_validation','job_lookup','job_validation','physical_ready',
  'storage_inspect','service_storage_identity','service_storage_image','service_storage_configuration','storage_multitenancy','storage_location','storage_layout','storage_namespace',
  'auth_inspect','service_auth_identity','service_auth_image','service_auth_configuration','auth_soft_delete','storage_remove','physical_absence','object_verification','finish_operational','completion_validation','result_reporting'])
const serviceConditions=['SERVICE_PRIVILEGE_REJECTED','SERVICE_CAPABILITY_REJECTED','SERVICE_PID_REJECTED','SERVICE_IPC_REJECTED','SERVICE_NETWORK_REJECTED','SERVICE_ENV_REJECTED','SERVICE_LOADER_REJECTED']
const storageConditions=new Set([...serviceConditions,'FILE_STORAGE_REQUIRED','STORAGE_ROOT_REJECTED','STORAGE_MOUNT_COUNT_REJECTED','STORAGE_MOUNT_TYPE_REJECTED','STORAGE_VOLUME_REJECTED','NESTED_STORAGE_MOUNT_REJECTED'])
const authConditions=new Set([...serviceConditions,'AUTH_SITE_REJECTED','AUTH_API_REJECTED','EXTERNAL_SMTP_REJECTED','AUTH_SMTP_PORT_REJECTED','ASYNC_MAILER_REJECTED',
  'CONFIRMATION_REQUIRED','UNREVIEWED_AUTH_HOOK','REMOTE_MAIL_TEMPLATE_REJECTED','UNREVIEWED_NOTIFICATION','AUTH_SIGNUP_HOOK_REJECTED'])
export function deletionProgress() {
  let stage='command',auth='not_reached',storage='not_reached',read='not_reached',writes='not_reached'
  return {
    mark(next){
      if(!stages.has(next))throw Error('unknown_privacy_stage')
      stage=next
      if(next==='job_lookup')read='attempted'
      if(next==='auth_soft_delete')auth='attempted'
      if(next==='storage_remove')storage='attempted'
      if(next==='object_verification'||next==='finish_operational')writes='attempted'
    },
    failure(error){
      // Only exact adapter-owned messages are recognized. Never relay exceptions,
      // assertion values, subprocess output, request UUIDs, keys or HTTP bodies.
      const known={database_42501:'SQL_PERMISSION_REJECTED',database_PT409:'SQL_STATE_CONFLICT',database_22023:'SQL_INPUT_REJECTED',photo_database_outcome_unconfirmed:'SQL_OUTCOME_UNCONFIRMED',privacy_auth_erasure_unconfirmed:'AUTH_ERASURE_UNCONFIRMED',ambient_runtime_override_rejected:'ENVIRONMENT_REJECTED',photo_runtime_override_rejected:'ENVIRONMENT_REJECTED'}
      const message=error&&typeof error==='object'?Object.getOwnPropertyDescriptor(error,'message')?.value:undefined
      const report={code:'PRIVACY_ERASURE_UNCONFIRMED',stage,failure:typeof message==='string'&&Object.hasOwn(known,message)?known[message]:stage.toUpperCase()+'_FAILED',
        database_read_dispatch:read,auth_dispatch:auth,storage_dispatch:storage,database_write_dispatch:writes,
        mutation_outcome:auth==='attempted'||storage==='attempted'||writes==='attempted'?'unconfirmed':'not_dispatched',action:'preserve_request_and_review',erasure_complete:false}
      if(stage==='service_storage_configuration'&&storageConditions.has(message))report.condition=message
      if(stage==='service_auth_configuration'&&authConditions.has(message))report.condition=message
      const runtime=JSON.parse(formatFailure(error))
      if(stage==='runtime_setup'&&runtime.code!=='UNCLASSIFIED_FAILURE')report.runtime={phase:runtime.phase,stage:runtime.stage,code:runtime.code}
      return report
    },
  }
}
function ownerTerminal() {
  if(process.platform!=='linux'||process.getuid?.()!==1000||!process.stdin.isTTY||process.env.NODE_ENV==='production')throw Error('local_owner_terminal_required')
}
export async function main(args,{onStage=()=>{},owner=ownerTerminal,backendFactory=createLinuxPhotoBackend,physicalFactory=createPhysicalVerifier,request=fetch,log=console.log}={}) {
  onStage('command')
  if(args.length!==2||args[0]!=='--process-linux-deletion'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(args[1]))throw Error('explicit_request_required')
  onStage('owner_terminal');owner()
  onStage('runtime_setup');const backend=await backendFactory()
  onStage('server_key')
  const key=backend.localStorageKey()
  const result=await processDeletion(args[1],{db:backend.privacyDb,storage:createPrivateStorage(key,request,linuxPhotoTarget),auth:createPrivacyAuth(key,request),physical:physicalFactory({onStage}),onStage})
  onStage('result_reporting');log(JSON.stringify(result))
}
export async function privacyCli(args,options={}) {
  const progress=deletionProgress()
  try{await main(args,{...options,onStage:progress.mark});return 0}
  catch(error){(options.error??console.error)(JSON.stringify(progress.failure(error)));return 1}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  process.exitCode=await privacyCli(process.argv.slice(2))
}
