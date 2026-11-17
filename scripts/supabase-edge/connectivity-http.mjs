// Matching-only HTTP acceptance. No SQL driver, credentials, deployment or retry.
const base='https://exampleprojectrefabc.supabase.co/functions/v1/beyuno-matching'
export const timeoutMs=20000,maxResponseBytes=16384
const specs={
 health:['/health','GET',200,'EDGE_HANDLER_READY'],
 unauthenticated_readiness:['/readiness','POST',403,'EDGE_READINESS_DENIED'],
 disabled_dispatch:['','POST',503,'EDGE_DISABLED'],
 authenticated_readiness:['/readiness','POST',200,'EDGE_CONNECTION_READONLY_VERIFIED'],
 restored_health:['/health','GET',200,'EDGE_HANDLER_READY'],
 restored_readiness:['/readiness','POST',503,'EDGE_READINESS_DISABLED'],
 restored_dispatch:['','POST',503,'EDGE_DISABLED'],
}
const assertionCodes=new Set(['DATABASE_IDENTITY','CURRENT_IDENTITY','SESSION_IDENTITY','ROLE_UNSET','SERVER_VERSION','DATABASE_HOP_TLS','RESTRICTED_LOGIN','SOLE_CAPABILITY_MEMBERSHIP','NO_INHERITED_CAPABILITY','NO_APPLICATION_TABLE_ACCESS','LEDGER_SCHEMA_USAGE','LEDGER_SELECT','NO_LEDGER_WRITE','NO_LEDGER_SCHEMA_CREATE','NO_DIRECT_PRIVATE_EXECUTE','RESULT_SHAPE'].map(x=>'BCRED_ASSERT_'+x))
export function validStage(stage){return Object.hasOwn(specs,stage)}
export function safeTransport(env){
 return env.NODE_TLS_REJECT_UNAUTHORIZED!=='0'&&!['NODE_EXTRA_CA_CERTS','NODE_OPTIONS','NODE_USE_ENV_PROXY'].some(k=>env[k])&&!Object.keys(env).some(k=>/^(https?|all)_proxy$/i.test(k))
}
function failureKind(error,signal){
 if(signal?.aborted||error?.name==='TimeoutError'||error?.name==='AbortError')return 'HTTP_TIMEOUT'
 const code=error?.cause?.code??error?.code
 if(['ENOTFOUND','EAI_AGAIN'].includes(code))return 'HTTP_DNS_FAILED'
 if(['ECONNRESET','ECONNREFUSED','ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT','UND_ERR_SOCKET'].includes(code))return 'HTTP_TRANSPORT_FAILED'
 if(['CERT_HAS_EXPIRED','ERR_TLS_CERT_ALTNAME_INVALID','UNABLE_TO_VERIFY_LEAF_SIGNATURE','DEPTH_ZERO_SELF_SIGNED_CERT','SELF_SIGNED_CERT_IN_CHAIN'].includes(code))return 'HTTP_TLS_FAILED'
 return 'HTTP_REQUEST_UNCONFIRMED'
}
// Request IDs are correlation metadata, never raw headers, URLs or error messages.
function responseMetadata(response){
 const id=response.headers.get('sb-request-id')??response.headers.get('x-request-id')
 return {http:response.status,content_type:response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()==='application/json'?'json':'other',...(typeof id==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)?{request_id:id}:{})}
}
function contract(stage,v){
 if(!v||typeof v!=='object'||Array.isArray(v)||v.code!==specs[stage][3]||v.business_dispatch!=='not_reached')return false
 if(stage.endsWith('health'))return v.component==='matching'&&v.mode==='compiled_disabled'&&v.credential_reader==='not_called'
 if(stage==='authenticated_readiness')return Object.keys(v).sort().join(',')==='business_dispatch,capability,code,login,read_only'&&v.login==='beyuno_matching_edge_login'&&v.capability==='matching_contract_worker'&&v.read_only===true
 if(stage==='unauthenticated_readiness')return v.read_only===true
 return v.credential_reader==='not_called'
}
export async function checkHttpOnce(stage,{token,request=fetch,record,now=Date.now,env=process.env,signalFactory=()=>AbortSignal.timeout(timeoutMs)}={}){
 if(!validStage(stage)||!safeTransport(env)||typeof record!=='function'||stage==='authenticated_readiness'&&!/^[a-f0-9]{64}$/.test(token??'')||stage!=='authenticated_readiness'&&token!==undefined)throw Error('MATCHING_HTTP_LOCAL_GATE_REJECTED')
 const [path,method,status]=specs[stage],started=now()
 await record() // Exclusive receipt BEFORE dispatch, including prechecks. Never retry.
 let phase='fetch_headers',response,signal,result
 const metadata={}
 try{
  signal=signalFactory()
  response=await request(base+path,{method,redirect:'error',cache:'no-store',signal,...(method==='POST'?{headers:{'Content-Type':'application/json',...(stage==='authenticated_readiness'?{Authorization:'Bearer '+token}:{})},body:'{}'}:{})})
  Object.assign(metadata,responseMetadata(response))
  phase='response_body'
  const parts=[];let size=0
  for await(const part of response.body??[]){size+=part.length;if(size>maxResponseBytes)throw Error('HTTP_BODY_TOO_LARGE');parts.push(part)}
  metadata.response_bytes=size
  phase='response_json'
  let value
  try{value=JSON.parse(Buffer.concat(parts).toString('utf8'))}catch{throw Error('HTTP_JSON_INVALID')}
  phase='response_contract'
  const ok=response.status===status&&metadata.content_type==='json'&&contract(stage,value)
  const codes=new Set(['EDGE_HANDLER_READY','EDGE_READINESS_DENIED','EDGE_DISABLED','EDGE_READINESS_DISABLED','EDGE_CONNECTION_READONLY_VERIFIED','EDGE_READINESS_ASSERTION_FAILED','EDGE_READINESS_INPUT_REJECTED','EDGE_READINESS_UNCONFIRMED'])
  const failures=Array.isArray(value?.failed_assertions)&&value.failed_assertions.length<=15&&value.failed_assertions.every(x=>assertionCodes.has(x))?value.failed_assertions:undefined
  const failureStage=['configuration','dns','connectivity','tls','authentication','transaction','identity','ledger','capability','role','rollback','disconnect'].includes(value?.failure_stage)?value.failure_stage:undefined
  const cleanup=['complete','unconfirmed','not_required'].includes(value?.cleanup)?value.cleanup:undefined
  const capabilityCheck=['query','result_shape','contract'].includes(value?.capability_check)?value.capability_check:undefined
  result={code:ok?'MATCHING_HTTP_VERIFIED':'HTTP_CONTRACT_REJECTED',verified:ok,...(codes.has(value?.code)?{response_code:value.code}:{}),...(failures?{failed_assertions:failures}:{}),...(failureStage?{failure_stage:failureStage}:{}),...(cleanup?{cleanup}:{}),...(capabilityCheck?{capability_check:capabilityCheck}:{}),...(ok&&stage==='authenticated_readiness'?{login:value.login,capability:value.capability,read_only:true,business_dispatch:'not_reached'}:{})}
 }catch(error){
  const code=phase==='response_json'?'HTTP_JSON_INVALID':phase==='response_body'&&error?.message==='HTTP_BODY_TOO_LARGE'?'HTTP_BODY_TOO_LARGE':failureKind(error,signal)
  result={code,verified:false}
 }finally{
  try{await response?.body?.cancel()}catch{if(result?.verified)result={code:'HTTP_CLEANUP_UNCONFIRMED',verified:false};metadata.response_cleanup='unconfirmed'}
 }
 return {stage,...result,phase,...metadata,elapsed_ms:Math.max(0,Math.min(600000,Math.round(now()-started))),timeout_ms:timeoutMs,retry:false}
}
