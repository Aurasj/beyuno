import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,chmod,rm,stat} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {checkHttpOnce,timeoutMs,maxResponseBytes} from '../scripts/supabase-edge/connectivity-http.mjs'
import {runSessionCheck} from '../scripts/supabase-edge/matching-session-check.mjs'
import {prepareConnectivityDiagnostic,parentPin} from '../scripts/supabase-edge/prepare-connectivity-diagnostic.mjs'
import {createEdgeHandler} from '../scripts/supabase-edge/handlers.mjs'
import {edgeReadiness} from '../scripts/supabase-edge/readiness.mjs'
const token='a'.repeat(64),now=()=>100000
const success={code:'EDGE_CONNECTION_READONLY_VERIFIED',login:'beyuno_matching_edge_login',capability:'matching_contract_worker',read_only:true,business_dispatch:'not_reached'}
const denied={code:'EDGE_READINESS_DENIED',business_dispatch:'not_reached',read_only:true}
const healthy={code:'EDGE_HANDLER_READY',component:'matching',mode:'compiled_disabled',business_dispatch:'not_reached',credential_reader:'not_called'}
const disabled={code:'EDGE_DISABLED',business_dispatch:'not_reached',credential_reader:'not_called'}
const responses={health:[200,healthy],unauthenticated_readiness:[403,denied],disabled_dispatch:[503,disabled],authenticated_readiness:[200,success],restored_health:[200,healthy],restored_readiness:[503,{...disabled,code:'EDGE_READINESS_DISABLED'}],restored_dispatch:[503,disabled]}
const env={},record=async()=>{}
test('all fixed checks require exact safe response contracts and record before one request',async()=>{
 for(const [stage,[status,body]]of Object.entries(responses)){
  let calls=0,recorded=false
  const result=await checkHttpOnce(stage,{env,now,...(stage==='authenticated_readiness'?{token}:{}),record:async()=>{recorded=true},request:async(url,o)=>{
   calls++;assert.ok(recorded);assert.match(url,/^https:\/\/exampleprojectrefabc\.supabase\.co\/functions\/v1\/beyuno-matching(?:\/health|\/readiness)?$/)
   assert.equal(o.redirect,'error');assert.equal(o.cache,'no-store');assert.ok(!o.headers?.Origin);assert.equal(o.headers?.Authorization,stage==='authenticated_readiness'?'Bearer '+token:undefined)
   if(!stage.endsWith('health'))assert.equal(o.body,'{}')
   return Response.json(body,{status})
  }})
  assert.equal(result.verified,true);assert.equal(result.response_code,body.code);assert.equal(result.http,status);assert.equal(calls,1);assert.equal(result.timeout_ms,20000);assert.equal(result.retry,false);assert.doesNotMatch(JSON.stringify(result),new RegExp(token))
 }
 assert.equal(timeoutMs,20000);assert.equal(maxResponseBytes,16384)
})
test('the old generic catch loses both an HTTP status and parse error; corrected diagnostic retains both',async()=>{
 const make=()=>new Response('PRIVATE_PROVIDER_BODY',{status:403,headers:{'sb-request-id':'01a1c5d4-cfaa-73a5-8865-1372faca3b9a'}})
 let old
 try{await make().json()}catch{old='HTTP_CHECK_UNCERTAIN'}
 assert.equal(old,'HTTP_CHECK_UNCERTAIN')
 const r=await checkHttpOnce('unauthenticated_readiness',{env,record,request:async()=>make()})
 assert.equal(r.code,'HTTP_JSON_INVALID');assert.equal(r.phase,'response_json');assert.equal(r.http,403);assert.equal(r.request_id,'01a1c5d4-cfaa-73a5-8865-1372faca3b9a');assert.equal(r.verified,false);assert.doesNotMatch(JSON.stringify(r),/PRIVATE_PROVIDER_BODY/)
})
test('timeout before headers is distinct and never retried or falsely called an auth failure',async()=>{
 let count=0
 const r=await checkHttpOnce('unauthenticated_readiness',{env,record,request:async()=>{count++;throw new DOMException('PRIVATE_DETAIL','TimeoutError')}})
 assert.equal(r.code,'HTTP_TIMEOUT');assert.equal(r.phase,'fetch_headers');assert.equal(Object.hasOwn(r,'http'),false);assert.equal(count,1);assert.doesNotMatch(JSON.stringify(r),/PRIVATE_DETAIL/)
})
test('body interruption retains already observed HTTP status without masking the original failure',async()=>{
 const response=new Response(new ReadableStream({start(c){c.error(new DOMException('PRIVATE_DETAIL','AbortError'))}}),{status:403})
 const r=await checkHttpOnce('unauthenticated_readiness',{env,record,request:async()=>response})
 assert.equal(r.code,'HTTP_TIMEOUT');assert.equal(r.phase,'response_body');assert.equal(r.http,403);assert.equal(r.verified,false);assert.doesNotMatch(JSON.stringify(r),/PRIVATE_DETAIL/)
})
test('cleanup failure never masks a parse failure or permits a successful acceptance receipt',async()=>{
 for(const [text,expected]of [['PRIVATE_DETAIL','HTTP_JSON_INVALID'],[JSON.stringify(denied),'HTTP_CLEANUP_UNCONFIRMED']]){
  const body={async *[Symbol.asyncIterator](){yield Buffer.from(text)},async cancel(){throw Error('PRIVATE_CLEANUP')}}
  const response={status:403,headers:new Headers({'Content-Type':'application/json'}),body}
  const r=await checkHttpOnce('unauthenticated_readiness',{env,record,request:async()=>response})
  assert.equal(r.code,expected);assert.equal(r.verified,false);assert.equal(r.response_cleanup,'unconfirmed');assert.doesNotMatch(JSON.stringify(r),/PRIVATE_DETAIL|PRIVATE_CLEANUP/)
 }
})
test('DNS, TLS, TCP and unknown errors expose only fixed classifications',async()=>{
 for(const [cause,code]of [['ENOTFOUND','HTTP_DNS_FAILED'],['EAI_AGAIN','HTTP_DNS_FAILED'],['ECONNRESET','HTTP_TRANSPORT_FAILED'],['UND_ERR_CONNECT_TIMEOUT','HTTP_TRANSPORT_FAILED'],['ERR_TLS_CERT_ALTNAME_INVALID','HTTP_TLS_FAILED'],['unknown-private-value','HTTP_REQUEST_UNCONFIRMED']]){
  let count=0
  const r=await checkHttpOnce('health',{env,record,request:async()=>{count++;throw Object.assign(Error('PRIVATE_DETAIL'),{cause:{code:cause}})}})
  assert.equal(r.code,code);assert.equal(count,1);assert.doesNotMatch(JSON.stringify(r),/PRIVATE_DETAIL|unknown-private-value/)
 }
})
test('oversized bodies, wrong denial status, wrong identity and malformed contracts fail closed',async()=>{
 for(const [stage,response,code]of [
  ['health',new Response('x'.repeat(maxResponseBytes+1)),'HTTP_BODY_TOO_LARGE'],
  ['unauthenticated_readiness',Response.json(denied),'HTTP_CONTRACT_REJECTED'],
  ['unauthenticated_readiness',Response.json({...denied,read_only:false},{status:403}),'HTTP_CONTRACT_REJECTED'],
  ['authenticated_readiness',Response.json({...success,login:'postgres'}),'HTTP_CONTRACT_REJECTED'],
  ['health',Response.json({...healthy,credential_reader:'called'}),'HTTP_CONTRACT_REJECTED'],
  ['health',Response.json(['PRIVATE_DETAIL']),'HTTP_CONTRACT_REJECTED'],
  ['health',new Response(JSON.stringify(healthy),{headers:{'Content-Type':'text/html'}}),'HTTP_CONTRACT_REJECTED'],
 ]){
  const r=await checkHttpOnce(stage,{env,record,...(stage==='authenticated_readiness'?{token}:{}),request:async()=>response})
  assert.equal(r.code,code);assert.equal(r.verified,false);assert.doesNotMatch(JSON.stringify(r),/PRIVATE_DETAIL/)
 }
})
test('assertion identifiers stay allowlisted; no raw bodies, reflected nonce or arbitrary headers escape',async()=>{
 for(const failed_assertions of [['BCRED_ASSERT_DATABASE_HOP_TLS'],['PRIVATE_DETAIL']]){
  const r=await checkHttpOnce('authenticated_readiness',{env,record,token,request:async()=>Response.json({code:'EDGE_READINESS_ASSERTION_FAILED',failed_assertions,private_value:'PRIVATE_DETAIL'},{status:503,headers:{'x-request-id':token}})})
  assert.equal(r.verified,false);assert.equal(r.response_code,'EDGE_READINESS_ASSERTION_FAILED');assert.equal(Object.hasOwn(r,'failed_assertions'),failed_assertions[0]!=='PRIVATE_DETAIL');assert.equal(Object.hasOwn(r,'request_id'),false);assert.doesNotMatch(JSON.stringify(r),/PRIVATE_DETAIL|a{64}/)
 }
})
test('invalid stages, transport overrides, unexpected tokens and prior receipt failures prevent all HTTP',async()=>{
 for(const [stage,patch]of [['other',{}],['health',{token}],['authenticated_readiness',{token:'bad'}],['health',{env:{NODE_TLS_REJECT_UNAUTHORIZED:'0'}}],['health',{env:{HTTPS_PROXY:'private'}}],['health',{env:{NODE_OPTIONS:'private'}}]])await assert.rejects(checkHttpOnce(stage,{env,record,request:()=>assert.fail('no HTTP'),...patch}))
 await assert.rejects(checkHttpOnce('health',{env,request:()=>assert.fail('no retry'),record:async()=>{throw Error('receipt exists')}}))
})
test('session runner requires three successful denial/disabled/health receipts and refuses duplicate requests',async()=>{
 const root=await mkdtemp(join(tmpdir(),'beyuno-matching-check-'));await chmod(root,0o700)
 const owner={project:'exampleprojectrefabc',sessionPath:join(root,'controls.json'),verify:async()=>{},privateSession:async()=>({token,expiresAt:Date.now()+1200000})}
 const expiry=Date.now()+1200000;owner.privateSession=async()=>({token,expiresAt:expiry})
 try{
  await assert.rejects(runSessionCheck('authenticated_readiness','pin',{owner,env,request:()=>assert.fail('missing gate')}))
  for(const stage of ['health','unauthenticated_readiness','disabled_dispatch']){
   const [status,value]=responses[stage]
   assert.equal((await runSessionCheck(stage,'pin',{owner,env,request:async()=>Response.json(value,{status})})).verified,true)
   assert.equal((await stat(owner.sessionPath+'.'+stage+'.attempt.json')).mode&0o777,0o600)
  }
  let calls=0
  const r=await runSessionCheck('authenticated_readiness','pin',{owner,env,request:async()=>{calls++;return Response.json(success)}})
  assert.equal(r.verified,true);assert.equal(calls,1)
  await assert.rejects(runSessionCheck('authenticated_readiness','pin',{owner,env,request:()=>assert.fail('no retry')}))
  const receipt=JSON.parse(await readFile(owner.sessionPath+'.attempt.json'));assert.equal(receipt.result.login,'beyuno_matching_edge_login');assert.doesNotMatch(JSON.stringify(receipt),new RegExp(token))
 }finally{await rm(root,{recursive:true})}
})
test('failed denial receipt blocks authenticated request; restoration checks remain possible after expiry',async()=>{
 const root=await mkdtemp(join(tmpdir(),'beyuno-matching-stop-'));await chmod(root,0o700)
 const owner={project:'exampleprojectrefabc',sessionPath:join(root,'controls.json'),verify:async()=>{},privateSession:async()=>({token,expiresAt:10000})}
 try{
  const r=await runSessionCheck('unauthenticated_readiness','pin',{owner,env,request:async()=>{throw new DOMException('timeout','TimeoutError')}});assert.equal(r.verified,false)
  await assert.rejects(runSessionCheck('authenticated_readiness','pin',{owner,env,request:()=>assert.fail('failed gate')}))
  owner.privateSession=()=>assert.fail('restoration must not read expired controls')
  assert.equal((await runSessionCheck('restored_readiness','pin',{owner,env,request:async()=>Response.json({...disabled,code:'EDGE_READINESS_DISABLED'},{status:503})})).verified,true)
 }finally{await rm(root,{recursive:true})}
})
test('missing, expired or wrong auth and browser Origin are denied by the existing handler without DB secret access',async()=>{
 const at=100000
 for(const patch of [{headers:{}},{headers:{Authorization:'Bearer '+'b'.repeat(64)}},{headers:{Authorization:'Bearer '+token,Origin:'https://evil.invalid'}},{expiry:at},{expiry:at+1800001}]){
  const reads=[]
  const h=createEdgeHandler('matching',{deployment:{project:'exampleprojectrefabc',component:'matching'},dispatchAllowed:false,readinessAllowed:true,get:key=>{reads.push(key);if(key.endsWith('_TOKEN'))return token;if(key.endsWith('_EXPIRES_AT'))return String(patch.expiry??at+1200000);throw Error('DB read forbidden')},ports:{readiness:(req,kind,options)=>edgeReadiness(req,kind,{...options,now:()=>at,ClientClass:class{constructor(){assert.fail('no database')}}})}})
  const r=await h(new Request('http://internal/beyuno-matching/readiness',{method:'POST',body:'{}',headers:patch.headers??{Authorization:'Bearer '+token}}))
  assert.equal(r.status,403);assert.equal((await r.json()).code,'EDGE_READINESS_DENIED');assert.ok(reads.every(k=>k.includes('READONLY_')))
 }
})
test('real Node HTTP early denial with an unread request body is verifiable without sleeping or SQL',async()=>{
 const h=createEdgeHandler('matching',{deployment:{project:'exampleprojectrefabc',component:'matching'},dispatchAllowed:false,readinessAllowed:true,get:k=>k.endsWith('_TOKEN')?token:k.endsWith('_EXPIRES_AT')?String(Date.now()+1200000):assert.fail('no database credentials')})
 const server=createServer(async(req,res)=>{
  const r=await h(new Request('http://internal/beyuno-matching/readiness',{method:req.method,body:'{}',headers:req.headers}));res.writeHead(r.status,Object.fromEntries(r.headers));res.end(await r.text())
 });server.listen(0,'127.0.0.1');await once(server,'listening')
 try{const r=await checkHttpOnce('unauthenticated_readiness',{env,record,request:(_url,options)=>fetch('http://127.0.0.1:'+server.address().port,options)});assert.equal(r.verified,true);assert.equal(r.http,403)}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
})
test('new candidate preserves every deployed payload/source and the old pinned candidate; generation creates no controls',async()=>{
 const temp=await mkdtemp(join(tmpdir(),'beyuno-connectivity-candidate-')),parent='.local/beta-readiness/matching-connectivity-current-reviewed-20261110'
 const hash=b=>createHash('sha256').update(b).digest('hex'),raw=await readFile(join(parent,'manifest.json'))
 try{
  const r=await prepareConnectivityDiagnostic(join(temp,'candidate'));assert.equal(r.controlsGenerated,false);assert.equal(r.hostedOperations,'not_executed');assert.equal(hash(raw),parentPin)
  const m=JSON.parse(await readFile(join(r.root,'manifest.json')));assert.equal(m.parentManifest,parentPin);assert.equal(m.dispatchAllowed,false)
  for(const [p,h]of Object.entries(m.files))assert.equal(hash(await readFile(join(r.root,p))),h)
  for(const p of Object.keys(m.files).filter(p=>p.startsWith('supabase/')||p.startsWith('requests/')||p==='cloud-preflight.sql'))assert.deepEqual(await readFile(join(r.root,p)),await readFile(join(parent,p)))
  assert.match(await readFile(join(r.root,'owner-probe.mjs'),'utf8'),/matching-edge-readiness-diagnostic-20261111\.json/)
  const op=JSON.parse(await readFile(join(r.root,'operations.json')));assert.equal(op.httpChecks.deadlineMs,20000);assert.equal(op.httpChecks.authenticationGate,'one_exact_403_required_before_authenticated_probe');assert.equal(op.authorizedHttpProbes,1)
  assert.deepEqual(await readFile(join(parent,'manifest.json')),raw)
  await assert.rejects(prepareConnectivityDiagnostic(r.root),/MATCHING_OUTPUT_EXISTS/)
 }finally{await rm(temp,{recursive:true})}
})
