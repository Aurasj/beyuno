import {timingSafeEqual} from 'node:crypto'
import {runGallery,galleryConfig} from '../serverless/gallery.mjs'
import {runIngress,ingressConfig} from '../photo-ingress/runtime.mjs'
import {runPushBatch,hostedPushConfig} from '../serverless/push.mjs'
import {runMatchingTick} from '../serverless/matching.mjs'
import {hostedConfig} from '../hosted-matching/transport.mjs'
import {hostedPrivacy} from '../hosted-privacy.mjs'
import {cloudPrivacyConfig} from '../account-privacy/cloud.mjs'
import {normalizeHostedRequest} from './routing.mjs'
import {edgeReadiness} from './readiness.mjs'
import {runSafetyEmailBatch,safetyEmailConfig} from '../serverless/safety-email.mjs'
import {createFreeEmailTransport} from '../serverless/free-email.mjs'
const cloud='https://exampleprojectrefabc.supabase.co',origin='https://beyuno.example.invalid'
const caPath='/beyuno-edge/trusted-ca.pem'
const specs={
 gallery:{flag:'BEYUNO_PHOTO_FUNCTIONS_ENABLED',prefix:'BEYUNO_PHOTO_',browser:true},
 cleanup:{flag:'BEYUNO_INGRESS_ENABLED',prefix:'BEYUNO_INGRESS_'},
 matching:{flag:'BEYUNO_MATCHING_ENABLED',prefix:'BEYUNO_MATCHING_'},
 push:{flag:'BEYUNO_PUSH_ENABLED',prefix:'BEYUNO_PUSH_'},
 privacy:{flag:'BEYUNO_PRIVACY_ENABLED',prefix:'BEYUNO_PRIVACY_'},
 email:{flag:'BEYUNO_SAFETY_EMAIL_ENABLED',prefix:'BEYUNO_EMAIL_'},
}
const variables={
 gallery:['DB_HOST','DB_USER','DB_PASSWORD','DB_CONNECTION_MODE','DB_PORT','STORAGE_SECRET_KEY','PUBLISHABLE_KEY'],
 cleanup:['DB_HOST','DB_CONNECTION_MODE','DB_PORT','CLEANUP_DB_USER','CLEANUP_DB_PASSWORD','STORAGE_SECRET_KEY'],
 matching:['HOST','USER','PASSWORD','CONNECTION_MODE','PORT','PUBLICATION_ENABLED'],
 push:['DB_HOST','DB_USER','DB_PASSWORD','DB_CONNECTION_MODE','DB_PORT','VAPID_PUBLIC_KEY','VAPID_PRIVATE_KEY','VAPID_SUBJECT'],
 privacy:['DB_HOST','DB_USER','DB_PASSWORD','DB_CONNECTION_MODE','DB_PORT','AUTH_SECRET_KEY','STORAGE_SECRET_KEY'],
 email:['DB_HOST','DB_USER','DB_PASSWORD','DB_CONNECTION_MODE','DB_PORT','FROM','DOMAIN_VERIFIED','TRACKING_DISABLED'],
}
const reply=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})
export function createEdgeHandler(kind,{get,ca,identity,solve,ports={},deployment,dispatchAllowed=true,readinessAllowed=false,expectedLedger,managedDispatchAllowed=false,runtime=()=>({})}){
 if(!Object.hasOwn(specs,kind)||typeof get!=='function')throw Error('EDGE_COMPONENT_REJECTED')
 const spec=specs[kind]
 const readCA=async path=>{if(path!==caPath)throw Error('EDGE_CA_PATH_REJECTED');return ca}
 return async req=>{
  try{
  if(deployment)req=normalizeHostedRequest(req,kind,deployment)
  const path='/functions/v1/beyuno-'+kind,url=new URL(req.url)
  if(url.origin!==cloud||url.search||url.hash||!(url.pathname===path||url.pathname===path+'/health'||url.pathname===path+'/readiness'||spec.browser&&url.pathname.startsWith(path+'/api/private-photo/')))return reply({code:'EDGE_DENIED'},403)
  if(url.pathname===path+'/health')return req.method==='GET'?reply({code:'EDGE_HANDLER_READY',component:kind,business_dispatch:'not_reached',credential_reader:'not_called',mode:dispatchAllowed?'explicit_activation_required':'compiled_disabled',runtime:runtime()}):reply({code:'EDGE_DENIED'},403)
  if(url.pathname===path+'/readiness')return readinessAllowed?await (ports.readiness??edgeReadiness)(req,kind,{get,ca,expectedLedger}):reply({code:'EDGE_READINESS_DISABLED',business_dispatch:'not_reached',credential_reader:'not_called'},503)
  if(!dispatchAllowed)return reply({code:'EDGE_DISABLED',business_dispatch:'not_reached',credential_reader:'not_called',activation:'compiled_disabled'},503)
  if(get(spec.flag)!=='owner-approved')return reply({code:'EDGE_DISABLED',business_dispatch:'not_reached'},503)
  if(spec.browser){
   if(!['status','gallery','self','peer','peer-gallery'].some(p=>url.pathname===path+'/api/private-photo/'+p))return reply({code:'EDGE_NOT_FOUND'},404)
   const o=req.headers.get('origin')
   if(!(o===origin||!o&&req.method==='GET'&&req.headers.get('sec-fetch-site')==='same-origin')||!/^Bearer [-A-Za-z0-9._~]{1,4096}$/.test(req.headers.get('authorization')??''))return reply({code:'EDGE_DENIED'},403)
  }else{
   const token=get('BEYUNO_EDGE_'+kind.toUpperCase()+'_TOKEN'),provided=req.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]
   if(url.pathname!==path||req.method!=='POST'||req.headers.has('origin')||!/^[a-f0-9]{64}$/.test(token??'')||!provided||!timingSafeEqual(Buffer.from(token),Buffer.from(provided)))return reply({code:'EDGE_DENIED'},403)
   if(kind!=='privacy'&&req.body!==null){
    let body=''
    for await(const part of req.body){if(body.length+part.length>2)return reply({code:'EDGE_INPUT_REJECTED'},400);body+=new TextDecoder().decode(part)}
    if(body!=='{}')return reply({code:'EDGE_INPUT_REJECTED'},400)
   }
  }
  for(const name of ['PGHOST','PGPORT','PGUSER','PGPASSWORD','PGDATABASE','PGOPTIONS','PGSSLMODE','PGSERVICE','PGSERVICEFILE','HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','http_proxy','https_proxy','all_proxy','NODE_EXTRA_CA_CERTS','NODE_USE_ENV_PROXY']){
   if(get(name)!==undefined)return reply({code:'EDGE_AMBIENT_OVERRIDE_REJECTED'},503)
  }
  if(get('NODE_TLS_REJECT_UNAUTHORIZED')==='0')return reply({code:'EDGE_AMBIENT_OVERRIDE_REJECTED'},503)
  // Never enumerate project secrets or use injected SUPABASE_DB_URL/admin keys.
  const env={[spec.flag]:'owner-approved'}
  for(const suffix of variables[kind]){const key=spec.prefix+suffix,value=get(key);if(value!==undefined)env[key]=value}
  if(kind==='privacy'&&managedDispatchAllowed)env.BEYUNO_MANAGED_PHOTO_DELETION_ENABLED=get('BEYUNO_MANAGED_PHOTO_DELETION_ENABLED')
  if(kind==='email')for(const key of ['BEYUNO_RESEND_ENABLED','BEYUNO_RESEND_API_KEY']){const value=get(key);if(value!==undefined)env[key]=value}
  // Transaction pooling or a weaker trust path is not a fallback on Edge.
  const mode=kind==='matching'?'BEYUNO_MATCHING_CONNECTION_MODE':spec.prefix+'DB_CONNECTION_MODE'
  if(env[mode]!=='session')return reply({code:'EDGE_SESSION_MODE_REQUIRED'},503)
  env[kind==='matching'?'BEYUNO_MATCHING_CA_FILE':spec.prefix+'DB_CA_FILE']=caPath
  try{
   if(kind==='gallery'){
    const mapped=new Request(origin+url.pathname.slice(path.length),{method:req.method,headers:req.headers,body:req.body,signal:req.signal,duplex:'half'})
    return await (ports.gallery??runGallery)(mapped,env,{configure:e=>galleryConfig(e,readCA)})
   }
   if(kind==='cleanup')return await (ports.cleanup??runIngress)(req,env,{operator:true,configure:e=>ingressConfig(e,true,readCA)})
   if(kind==='matching'){
    if(typeof solve!=='function'||typeof identity!=='function')throw Error()
    solve.ready?.()
    return reply(await (ports.matching??runMatchingTick)(env,{configure:e=>hostedConfig(e,readCA),solve,identity}))
   }
   if(kind==='push')return reply(await (ports.push??runPushBatch)(env,{configure:e=>hostedPushConfig(e,readCA),maxDeliveries:1,budgetMs:15000}))
   if(kind==='email')return reply(await (ports.email??runSafetyEmailBatch)(env,{configure:e=>safetyEmailConfig(e,readCA),provider:createFreeEmailTransport(env),useAttemptFence:true}))
   // Only one exact deletion request. Existing physical-erasure gate stays intact.
   if(req.headers.get('content-type')!=='application/json')return reply({code:'EDGE_INPUT_REJECTED'},400)
   const parts=[];let size=0,body
   try{for await(const part of req.body??[]){size+=part.length;if(size>128)throw Error();parts.push(Buffer.from(part))}body=JSON.parse(Buffer.concat(parts).toString())}
   finally{for(const part of parts)part.fill(0)}
   if(!body||(!Object.keys(body).length&&![67,68,69,70].includes(expectedLedger))||Object.keys(body).length>1||Object.keys(body).length===1&&(Object.keys(body)[0]!=='request_id'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(body.request_id)))return reply({code:'EDGE_INPUT_REJECTED'},400)
   const result=await (ports.privacy??hostedPrivacy)(Object.keys(body).length?['--process',body.request_id]:['--process-queue'],env,{configure:(e,m)=>cloudPrivacyConfig(e,m,readCA),managedDispatchAllowed})
   if(result?.state==='idle'&&result.processed===0)return reply({code:'EDGE_PRIVACY_QUEUE_IDLE',processed:0})
   if(result?.queue_disposition==='retry_scheduled'||result?.queue_disposition==='manual_review_required'||result?.queue_disposition==='lease_expiry_recovery_required')return reply({code:'EDGE_PRIVACY_QUEUE_'+result.queue_disposition.toUpperCase(),queue_disposition:result.queue_disposition,erasure_complete:false},result.queue_disposition==='lease_expiry_recovery_required'?503:200)
   if(managedDispatchAllowed&&['pending','application_photos_deleted'].includes(result?.state)&&result.physical_erasure_verified===false&&result.account_erasure_complete===false)return reply(result)
   if(managedDispatchAllowed&&result?.state==='retention_review'&&result.physical_erasure_verified===false&&result.account_erasure_complete===false&&result.application_photo_deletion_complete===true)return reply({...result,code:'PMD_MANAGED_ACCOUNT_STAGE_COMPLETE'})
   if(result?.state!=='retention_review'||result.erasure_complete!==false)throw Error()
   return reply({code:'EDGE_PRIVACY_RETENTION_REVIEW',erasure_complete:false})
  }catch{return reply({code:'EDGE_OUTCOME_UNCONFIRMED',action:'preserve_operation_readonly_reconciliation_no_retry',erasure_complete:false},503)}
  }catch{return reply({code:'EDGE_INPUT_UNCONFIRMED',business_dispatch:'not_reached'},400)}
 }
}
