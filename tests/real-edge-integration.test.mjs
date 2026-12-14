import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createEdgeHandler} from '../scripts/supabase-edge/handlers.mjs'
import {normalizeHostedRequest,project,cloud} from '../scripts/supabase-edge/routing.mjs'
import {edgeReadiness} from '../scripts/supabase-edge/readiness.mjs'
import {databaseSecrets,edgeSecretContract} from '../scripts/supabase-edge/secrets.mjs'
import {predicates} from '../scripts/login-diagnostic/identity.mjs'
import {approvedBackendLedgers} from '../scripts/serverless/ledger.mjs'
const kinds=['matching','gallery','cleanup','push','privacy','email'],token='a'.repeat(64),at=100000
const deployment=component=>({project,component})
for(const kind of kinds)test('real hosted '+kind+' routing has an independent compiled dispatch fuse',async()=>{
 let reads=0
 const handler=createEdgeHandler(kind,{get:()=>{reads++;throw Error('no secrets')},deployment:deployment(kind),dispatchAllowed:false,runtime:()=>({deno:'2.1.4'})})
 for(const prefix of ['/functions/v1/beyuno-','/beyuno-']){
  const base='http://internal.invalid'+prefix+kind
  const health=await handler(new Request(base+'/health',{headers:{Host:'evil.invalid',Origin:'https://evil.invalid','X-Forwarded-Host':'evil.invalid'}}))
  assert.equal(health.status,200);assert.equal((await health.json()).code,'EDGE_HANDLER_READY')
  const result=await handler(new Request(base,{method:'POST',body:'{}'}));assert.equal(result.status,503);assert.equal((await result.json()).code,'EDGE_DISABLED')
  assert.equal((await handler(new Request(base+'/readiness',{method:'POST'}))).status,503)
 }
 assert.equal(reads,0)
 for(const path of ['/functions/v1/beyuno-other','/beyuno-'+kind+'?enabled=1','/functions/v1/beyuno-'+kind+'-evil'])assert.equal((await handler(new Request(cloud+path))).status,400)
})
test('normalization discards proxy headers, preserves user/session evidence and rejects untrusted deployment configuration',()=>{
 const r=normalizeHostedRequest(new Request('http://internal/beyuno-gallery/api/private-photo/gallery',{headers:{Host:'evil.invalid',Forwarded:'host=evil.invalid','X-Forwarded-Proto':'http',Origin:'https://evil.invalid',Authorization:'Bearer synthetic'}}),'gallery',deployment('gallery'))
 assert.equal(r.url,cloud+'/functions/v1/beyuno-gallery/api/private-photo/gallery');assert.equal(r.headers.get('host'),null);assert.equal(r.headers.get('forwarded'),null);assert.equal(r.headers.get('x-forwarded-proto'),null);assert.equal(r.headers.get('origin'),'https://evil.invalid');assert.equal(r.headers.get('authorization'),'Bearer synthetic')
 for(const config of [{project:'other',component:'gallery'},{...deployment('gallery'),header:'host'},deployment('push')])assert.throws(()=>normalizeHostedRequest(new Request(cloud+'/beyuno-gallery'),'gallery',config))
})
test('real hosted gallery still rejects spoofed browser origins before its authorization port',async()=>{
 const env={BEYUNO_PHOTO_FUNCTIONS_ENABLED:'owner-approved',BEYUNO_PHOTO_DB_CONNECTION_MODE:'session'};let calls=0
 const h=createEdgeHandler('gallery',{get:k=>env[k],deployment:deployment('gallery'),ports:{gallery:async r=>{calls++;assert.equal(r.headers.get('authorization'),'Bearer synthetic');return new Response('authorized fake')}}})
 const path='http://internal/beyuno-gallery/api/private-photo/gallery'
 assert.equal((await h(new Request(path,{headers:{Origin:'https://evil.invalid',Authorization:'Bearer synthetic'}}))).status,403)
 assert.equal((await h(new Request(path,{headers:{Origin:'https://beyuno.example.invalid',Authorization:'Bearer synthetic'}}))).status,200)
 assert.equal(calls,1)
})
test('component credential mapping reads only explicit restricted names and documents the project-wide trust boundary',()=>{
 const c=edgeSecretContract();assert.equal(c.providerBoundary,'project_wide_not_per_function')
 for(const kind of kinds){const reads=[];databaseSecrets(kind,k=>{reads.push(k)});assert.deepEqual(reads.sort(),c.components[kind].databaseKeys.sort());assert.ok(reads.every(k=>k.startsWith('BEYUNO_')))}
})
const ca=await readFile('netlify/certs/supabase-prod-ca.pem','utf8')
const env={BEYUNO_EDGE_MATCHING_READONLY_TOKEN:token,BEYUNO_EDGE_MATCHING_READONLY_EXPIRES_AT:String(at+60000),BEYUNO_MATCHING_HOST:'aws-1-eu-central-1.pooler.supabase.com',BEYUNO_MATCHING_USER:'beyuno_matching_edge_login.exampleprojectrefabc',BEYUNO_MATCHING_PASSWORD:'synthetic-only-password-123456',BEYUNO_MATCHING_CONNECTION_MODE:'session',BEYUNO_MATCHING_PORT:'5432'}
const request=(patch={})=>new Request(cloud+'/functions/v1/beyuno-matching/readiness',{method:'POST',headers:{Authorization:'Bearer '+token},body:'{}',...patch})
function mock({failure,assertion,ledger=56}={}){
 const calls=[]
 class Client{
  constructor(config){assert.equal(config.ssl.rejectUnauthorized,true);assert.equal(config.ssl.servername,env.BEYUNO_MATCHING_HOST);assert.equal(config.user,env.BEYUNO_MATCHING_USER)}
  on(){}async connect(){calls.push('connect');if(failure==='connect')throw Error('secret raw error')}
  async query(sql){calls.push(sql);if(sql===failure)throw Error('secret raw error')
   if(sql.startsWith('SELECT ('))return {rows:[Object.fromEntries(Object.keys(predicates).map(k=>[k,k!==assertion]))]}
   if(sql.includes('order by version'))return {rows:approvedBackendLedgers().find(p=>p.length===ledger).map(([version,name,hash])=>({version,name,hash}))}
   return {rows:[{verified:true}]}
  }
  async end(){calls.push('end');if(failure==='end')throw Error('secret raw error')}
 }
 return {Client,calls}
}
test('bounded readiness proves all fifteen identity checks, capabilities, exact ledger and SET LOCAL ROLE using read-only SQL',async()=>{
 const {Client,calls}=mock();const r=await edgeReadiness(request(),'matching',{get:k=>env[k],ca,ClientClass:Client,now:()=>at})
 assert.equal(r.status,200);assert.equal((await r.json()).code,'EDGE_CONNECTION_READONLY_VERIFIED')
 assert.ok(calls.includes('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'));assert.ok(calls.includes('SET LOCAL ROLE matching_contract_worker'));assert.equal(calls.filter(x=>x==='ROLLBACK').length,1);assert.equal(calls.at(-1),'end')
 assert.ok(calls.filter(x=>!['connect','end'].includes(x)).every(x=>/^(?:SELECT |select |BEGIN |SET LOCAL ROLE |ROLLBACK$)/.test(x)))
 assert.ok(!calls.some(x=>/private\.(?:operational_publish|push_claim|photo_read)\(/.test(x)))
})
test('readiness does not connect on missing/expired token, browser Origin, wrong method or oversized body',async()=>{
 for(const patch of [{headers:{}},{headers:{Authorization:'Bearer '+token,Origin:'https://beyuno.example.invalid'}},{method:'GET',body:undefined},{body:'{"run":true}'}]){
  const {Client,calls}=mock();const r=await edgeReadiness(request(patch),'matching',{get:k=>env[k],ca,ClientClass:Client,now:()=>at});assert.ok([400,403].includes(r.status));assert.equal(calls.length,0)
 }
 for(const expiry of [at,at+1800001]){const {Client,calls}=mock();assert.equal((await edgeReadiness(request(),'matching',{get:k=>k.endsWith('EXPIRES_AT')?String(expiry):env[k],ca,ClientClass:Client,now:()=>at})).status,403);assert.equal(calls.length,0)}
})
test('each original identity assertion remains mandatory and failures are fixed sanitized identifiers',async()=>{
 for(const assertion of Object.keys(predicates)){
  const {Client,calls}=mock({assertion});const r=await edgeReadiness(request(),'matching',{get:k=>env[k],ca,ClientClass:Client,now:()=>at});assert.equal(r.status,503);assert.deepEqual((await r.json()).failed_assertions,['BCRED_ASSERT_'+assertion.toUpperCase()]);assert.equal(calls.filter(x=>x==='ROLLBACK').length,1);assert.ok(!calls.includes('SET LOCAL ROLE matching_contract_worker'))
 }
})
test('readiness never retries rollback/disconnect or reports success after uncertain cleanup',async()=>{
 for(const failure of ['connect','BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY','SET LOCAL ROLE matching_contract_worker','ROLLBACK','end']){
  const {Client,calls}=mock({failure});const r=await edgeReadiness(request(),'matching',{get:k=>env[k],ca,ClientClass:Client,now:()=>at});assert.equal(r.status,503);assert.equal((await r.json()).code,'EDGE_READINESS_UNCONFIRMED');assert.ok(calls.filter(x=>x==='ROLLBACK').length<=1);assert.equal(calls.filter(x=>x==='end').length,1)
 }
})
test('ledger69 is accepted only with the exact migration/source fingerprint',{timeout:30000},async()=>{
 const {Client,calls}=mock({ledger:69});
 const r=await edgeReadiness(request(),'matching',{get:k=>env[k],ca,ClientClass:Client,now:()=>at,expectedLedger:69});
 assert.equal(r.status,200);assert.equal((await r.json()).code,'EDGE_CONNECTION_READONLY_VERIFIED');
 assert.ok(calls.includes('SET LOCAL ROLE matching_contract_worker'));
 assert.equal(calls.filter(x=>x==='ROLLBACK').length,1);
 const {Client:BadClient}=mock({ledger:68});
 const rejected=await edgeReadiness(request(),'matching',{get:k=>env[k],ca,ClientClass:BadClient,now:()=>at,expectedLedger:69});
 assert.equal(rejected.status,503);
})

test('real deployment preparation pins exact source/payloads and distinguishes credential-free from read-only secret stages',{timeout:30000},async()=>{
 const {mkdtemp,rm}=await import('node:fs/promises'),{join}=await import('node:path'),{tmpdir}=await import('node:os'),{createHash}=await import('node:crypto')
 const {prepareRealBackend}=await import('../scripts/supabase-edge/prepare-real.mjs'),temp=await mkdtemp(join(tmpdir(),'beyuno-real-test-'))
 try{
  const result=await prepareRealBackend(join(temp,'bundle')),sha=b=>createHash('sha256').update(b).digest('hex'),manifest=JSON.parse(await readFile(join(result.root,'manifest.json')))
  assert.equal(result.hostedOperations,'not_executed');assert.equal(result.functions.length,5)
  for(const mode of ['disabled','readiness']){
   const inputs=JSON.parse(await readFile(join(result.root,mode,'source-inputs.json')))
   assert.equal(inputs['netlify.toml'],sha(await readFile('netlify.toml')),'routing/header input must be pinned along with generated function code')
  }
  for(const [p,h]of Object.entries(manifest.hashes))assert.equal(sha(await readFile(join(result.root,p))),h)
  for(const mode of ['disabled','readiness'])for(const kind of kinds){
   const payload=JSON.parse(await readFile(join(result.root,'requests',mode,'beyuno-'+kind+'.json')))
   assert.equal(payload.verify_jwt,false);assert.equal(payload.project_id,project)
   const entry=payload.files.find(f=>f.name===payload.entrypoint_path).content
   assert.match(entry,/dispatchAllowed:false/);assert.match(entry,new RegExp('readinessAllowed:'+String(mode==='readiness')))
   assert.doesNotMatch(entry,/postgres:\/\/|sb_secret_|"d":/)
  }
  const plan=JSON.parse(await readFile(join(result.root,'operations.json')));assert.equal(plan.initialDeployment.requiresSecrets,false);assert.equal(plan.secretsChanged,0);assert.equal(plan.scheduledJobs,0);assert.equal(plan.secondStage.businessDispatch,'compiled_disabled')
  await assert.rejects(prepareRealBackend(result.root),/OUTPUT_EXISTS/)
 }finally{await rm(temp,{recursive:true})}
})

test('current deployment readiness requires exact62 before the capability switch',async()=>{
 for(const ledger of [58,61,62]){
  const {Client,calls}=mock({ledger});const r=await edgeReadiness(request(),'matching',{get:k=>env[k],ca,ClientClass:Client,now:()=>at,expectedLedger:62})
  assert.equal(r.status,ledger===62?200:503)
  assert.equal(calls.includes('SET LOCAL ROLE matching_contract_worker'),ledger===62)
  assert.equal(calls.filter(x=>x==='ROLLBACK').length,1)
 }
})
