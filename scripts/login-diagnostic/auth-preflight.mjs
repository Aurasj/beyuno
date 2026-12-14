// Read-only Auth configuration gate. No user login, SQL, mutation or retry path.
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

export const project='exampleprojectrefabc'
export const origin=`https://${project}.supabase.co`
export const endpoint=origin+'/auth/v1/settings'
const site='00000000-0000-4000-8000-000000000017'
const root='/home/developer/Projects/beyuno'
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const failure=(code,stage,details={})=>({code,stage,...details,read_only:true,postgres:'not_reached'})

export function evaluateAuthSettings(value){
 if(!object(value))return failure('BCRED_AUTH_SCHEMA_MISMATCH','schema',{field:'root'})
 if(!Object.hasOwn(value,'disable_signup'))return failure('BCRED_AUTH_FIELD_MISSING','schema',{field:'disable_signup'})
 if(typeof value.disable_signup!=='boolean')return failure('BCRED_AUTH_SCHEMA_MISMATCH','schema',{field:'disable_signup'})
 if(!Object.hasOwn(value,'external'))return failure('BCRED_AUTH_FIELD_MISSING','schema',{field:'external'})
 if(!object(value.external))return failure('BCRED_AUTH_SCHEMA_MISMATCH','schema',{field:'external'})
 for(const field of ['anonymous_users','email']){
  if(!Object.hasOwn(value.external,field))return failure('BCRED_AUTH_FIELD_MISSING','schema',{field:'external.'+field})
  if(typeof value.external[field]!=='boolean')return failure('BCRED_AUTH_SCHEMA_MISMATCH','schema',{field:'external.'+field})
 }
 const state={global_signup_disabled:value.disable_signup,
  email_signup_disabled:value.disable_signup||!value.external.email,
  anonymous_signin_disabled:!value.external.anonymous_users,
  email_auth_enabled:value.external.email}
 const failed=[]
 if(!value.disable_signup)failed.push('BCRED_AUTH_SIGNUP_NOT_CLOSED')
 if(value.external.anonymous_users)failed.push('BCRED_AUTH_ANONYMOUS_SIGNIN_ENABLED')
 if(failed.length)return failure('BCRED_AUTH_UNSAFE_CONFIGURATION','settings',{failed_assertions:failed,...state})
 return {code:'BCRED_AUTH_GATE_VERIFIED',project,http_status:200,...state,
  legacy_anonymous_field_present:Object.hasOwn(value.external,'anonymous'),read_only:true,postgres:'not_reached'}
}

function transportCode(error){
 const code=error?.cause?.code??error?.code
 if(['ENOTFOUND','EAI_AGAIN'].includes(code))return 'BCRED_AUTH_DNS_FAILURE'
 if(['ECONNREFUSED','ECONNRESET','ENETUNREACH','EHOSTUNREACH','UND_ERR_SOCKET'].includes(code))return 'BCRED_AUTH_TCP_FAILURE'
 if(['ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT'].includes(code))return 'BCRED_AUTH_TIMEOUT'
 if(['ERR_TLS_CERT_ALTNAME_INVALID','CERT_HAS_EXPIRED','CERT_NOT_YET_VALID','UNABLE_TO_VERIFY_LEAF_SIGNATURE','UNABLE_TO_GET_ISSUER_CERT_LOCALLY','SELF_SIGNED_CERT_IN_CHAIN','DEPTH_ZERO_SELF_SIGNED_CERT','ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION','ERR_SSL_WRONG_VERSION_NUMBER'].includes(code))return 'BCRED_AUTH_TLS_FAILURE'
 return 'BCRED_AUTH_TRANSPORT_FAILURE'
}
export function safeEnvironment(env){
 return env.NODE_TLS_REJECT_UNAUTHORIZED!=='0'&&!env.NODE_EXTRA_CA_CERTS&&!env.NODE_OPTIONS&&!env.NODE_USE_ENV_PROXY
}
export async function verifyAuthSettings({url,publishableKey},{fetchImpl=fetch,timeoutMs=6000,env=process.env}={}){
 if(url!==origin||typeof publishableKey!=='string'||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey)
  ||!safeEnvironment(env)||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>6000)return failure('BCRED_AUTH_CONFIGURATION_REJECTED','configuration')
 const controller=new AbortController();let timer,stage='transport',timedOut=false
 const deadline=new Promise(resolve=>{timer=setTimeout(()=>{timedOut=true;controller.abort();resolve(failure('BCRED_AUTH_TIMEOUT',stage))},timeoutMs)})
 const request=async()=>{
  let response
  try{response=await fetchImpl(endpoint,{method:'GET',headers:{apikey:publishableKey,Accept:'application/json'},redirect:'manual',cache:'no-store',signal:controller.signal})}
  catch(e){return failure(timedOut?'BCRED_AUTH_TIMEOUT':transportCode(e),stage)}
  stage='http'
  if(!Number.isInteger(response?.status)||response.status<100||response.status>599)return failure('BCRED_AUTH_UNEXPECTED_ERROR',stage)
  if(response.status!==200){
   await response.body?.cancel().catch(()=>{})
   return failure([401,403].includes(response.status)?'BCRED_AUTH_HTTP_DENIED':'BCRED_AUTH_HTTP_STATUS','http',{http_status:response.status})
  }
  if(!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')??'')){
   await response.body?.cancel().catch(()=>{})
   return failure('BCRED_AUTH_CONTENT_TYPE','body',{http_status:200})
  }
  stage='body'
  const reader=response.body?.getReader()
  if(!reader)return failure('BCRED_AUTH_MALFORMED_JSON',stage,{http_status:200})
  let length=0;const parts=[]
  try{
   while(true){const {done,value}=await reader.read();if(done)break;length+=value.byteLength
    if(length>16384){await reader.cancel().catch(()=>{});return failure('BCRED_AUTH_RESPONSE_TOO_LARGE',stage,{http_status:200})}
    parts.push(value)
   }
  }catch(e){return failure(timedOut?'BCRED_AUTH_TIMEOUT':transportCode(e),stage)}
  finally{reader.releaseLock()}
  let payload
  try{payload=JSON.parse(Buffer.concat(parts).toString('utf8'))}catch{return failure('BCRED_AUTH_MALFORMED_JSON',stage,{http_status:200})}
  return evaluateAuthSettings(payload)
 }
 try{return await Promise.race([request(),deadline])}
 catch{return failure('BCRED_AUTH_UNEXPECTED_ERROR',stage)}
 finally{clearTimeout(timer)}
}

export async function publicConfiguration({run=promisify(execFile),env=process.env}={}){
 if(!safeEnvironment(env))throw Error('BCRED_AUTH_CONFIGURATION_REJECTED')
 let stdout
 try{({stdout}=await run(root+'/node_modules/.bin/netlify',[
  'env:list','--site',site,'--context','production','--scope','builds','--json',
 ],{cwd:root,env:{...env,NETLIFY_TELEMETRY_DISABLED:'1'},timeout:20000,maxBuffer:262144,encoding:'utf8'}))}
 catch{throw Error('BCRED_AUTH_CONFIG_SOURCE_UNAVAILABLE')}
 let values
 try{values=JSON.parse(stdout)}catch{throw Error('BCRED_AUTH_CONFIG_SOURCE_MALFORMED')}
 if(!object(values)||values.VITE_SUPABASE_URL!==origin||typeof values.VITE_SUPABASE_PUBLISHABLE_KEY!=='string'
  ||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(values.VITE_SUPABASE_PUBLISHABLE_KEY))throw Error('BCRED_AUTH_PUBLIC_CONFIG_REJECTED')
 return {url:values.VITE_SUPABASE_URL,publishableKey:values.VITE_SUPABASE_PUBLISHABLE_KEY}
}
async function main(){
 let result
 if(process.argv.length!==3||process.argv[2]!=='--verify-cloud')result=failure('BCRED_AUTH_ARGUMENTS_REJECTED','arguments')
 else try{result=await verifyAuthSettings(await publicConfiguration())}
 catch(e){const allowed=['BCRED_AUTH_CONFIGURATION_REJECTED','BCRED_AUTH_CONFIG_SOURCE_UNAVAILABLE','BCRED_AUTH_CONFIG_SOURCE_MALFORMED','BCRED_AUTH_PUBLIC_CONFIG_REJECTED'];result=failure(allowed.includes(e?.message)?e.message:'BCRED_AUTH_UNEXPECTED_ERROR','public_configuration')}
 console.log(JSON.stringify(result));if(result.code!=='BCRED_AUTH_GATE_VERIFIED')process.exitCode=1
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main()
