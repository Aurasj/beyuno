import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,rm,writeFile,readdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {createEdgeSmoke} from '../scripts/supabase-edge/smoke.mjs'
import {createEdgeHandler} from '../scripts/supabase-edge/handlers.mjs'
import {prepareOriginFix} from '../scripts/supabase-edge/prepare-origin-fix.mjs'
const kinds=['matching','gallery','cleanup','push','privacy']
const cloud='https://exampleprojectrefabc.supabase.co'
const runtime={deno:'2.1.4',v8:'13.0.fixture'}
const headers={Host:'exampleprojectrefabc.supabase.co',Origin:'https://beyuno.example.invalid',Forwarded:'host=exampleprojectrefabc.supabase.co;proto=https','X-Forwarded-Host':'exampleprojectrefabc.supabase.co','X-Forwarded-Proto':'https',Authorization:'Bearer synthetic-not-a-credential'}
for(const kind of kinds)test(`${kind}: public health survives the observed origin rewrite without gaining authority from headers`,async()=>{
 let handlerCalls=0
 const h=createEdgeSmoke(kind,{runtime:()=>runtime,createHandler:(component,options)=>{
  const real=createEdgeHandler(component,{...options,ports:{[component](){assert.fail('no business port')}}})
  return async req=>{
   handlerCalls++
   assert.equal(req.url,cloud+'/functions/v1/beyuno-'+kind)
   assert.equal([...req.headers].length,0);assert.equal(req.body,null)
   assert.equal(options.get('BEYUNO_MATCHING_ENABLED'),undefined)
   assert.equal(options.get('SUPABASE_DB_URL'),undefined)
   return real(req)
  }
 }})
 // The hosted record proves a DIFFERENT runtime origin, not its raw value.
 // Exercise that invariant with controlled non-sensitive transport fixtures.
 for(const origin of [cloud,'http://runtime.invalid:9999','https://untrusted.invalid'])for(const prefix of ['/functions/v1/','/']){
  const base=origin+prefix+'beyuno-smoke-'+kind
  for(const supplied of [{},headers,{...headers,Origin:'https://attacker.invalid',Host:'attacker.invalid','X-Forwarded-Host':'attacker.invalid'}]){
   const health=await h(new Request(base+'/health',{headers:supplied}))
   assert.equal(health.status,200);const value=await health.json();assert.equal(value.code,'FREE_EDGE_SMOKE_READY')
   assert.equal(value.component,kind);assert.equal(value.activation,'hard_disabled');assert.equal(value.sql,'not_reached');assert.deepEqual(value.runtime,runtime)
   assert.equal(health.headers.get('access-control-allow-origin'),null);assert.equal(health.headers.get('cache-control'),'no-store')
  }
  assert.equal(handlerCalls,0)
 }
 for(const prefix of ['/functions/v1/','/']){
  const base='http://runtime.invalid:9999'+prefix+'beyuno-smoke-'+kind
  for(const method of ['GET','POST']){
   const r=await h(new Request(base,{method,headers,...(method==='POST'?{body:'{"enabled":true,"token":"synthetic"}'}:{})}))
   assert.equal(r.status,503);const value=await r.json();assert.equal(value.code,'EDGE_DISABLED');assert.equal(value.business_dispatch,'not_reached')
  }
 }
 assert.equal(handlerCalls,4)
})
test('spoofed proxy/browser headers cannot select another function, path, health method or operation',async()=>{
 const h=createEdgeSmoke('matching',{createHandler:createEdgeHandler,runtime:()=>runtime})
 for(const suffix of ['/health','/api/private-photo/self','/publish','']){
  const r=await h(new Request('http://runtime.invalid/beyuno-smoke-gallery'+suffix,{headers}))
  assert.equal(r.status,404)
 }
 for(const path of ['/health','/beyuno-smoke-matching/health/','/beyuno-smoke-matching/%68ealth','/beyuno-smoke-matching%2fhealth','/functions/v1/beyuno-smoke-matching/health/extra'])assert.equal((await h(new Request('http://runtime.invalid'+path,{headers}))).status,404)
 for(const method of ['POST','HEAD','OPTIONS','DELETE'])assert.equal((await h(new Request('http://runtime.invalid/beyuno-smoke-matching/health',{method,headers}))).status,404)
})
test('malformed URLs, unsupported schemes, credentials, fragments and queries fail closed without input echo',async()=>{
 const h=createEdgeSmoke('matching',{createHandler:createEdgeHandler,runtime:()=>runtime})
 const path='/beyuno-smoke-matching/health'
 for(const url of ['not a URL','file://'+path,'ftp://runtime.invalid'+path,'https://user:do-not-echo@runtime.invalid'+path,'http://runtime.invalid'+path+'?enabled=true','http://runtime.invalid'+path+'#private']){
  const r=await h({url,method:'GET',headers:new Headers(headers)})
  assert.equal(r.status,403);assert.deepEqual(await r.json(),{code:'SMOKE_DENIED'})
 }
})
test('unexpected handler outcome stays unconfirmed instead of falsely declaring disabled',async()=>{
 const h=createEdgeSmoke('matching',{createHandler:()=>async()=>Response.json({code:'unexpected'},{status:200}),runtime:()=>runtime})
 const r=await h(new Request('http://runtime.invalid/beyuno-smoke-matching',{method:'POST'}))
 assert.equal(r.status,503);assert.equal((await r.json()).code,'SMOKE_UNCONFIRMED')
})
test('application origin/auth checks are unchanged; transport normalization is confined to inert smoke',async()=>{
 const handler=createEdgeHandler('matching',{get:()=>undefined})
 const r=await handler(new Request('http://runtime.invalid/functions/v1/beyuno-matching',{method:'POST',headers}))
 assert.equal(r.status,403);assert.equal((await r.json()).code,'EDGE_DENIED')
 const old=await readFile('.local/beta-readiness/free-smoke-reviewed-20261110/supabase/functions/_shared/smoke.mjs','utf8')
 const current=await readFile('scripts/supabase-edge/smoke.mjs','utf8'),marker='export function createSolverSmoke('
 assert.equal(old.slice(old.indexOf(marker)),current.slice(current.indexOf(marker)))
})
test('Supabase-only candidate pins unchanged dependencies and matching-first approval, and runs in real Deno offline',{timeout:60000},async()=>{
 const temp=await mkdtemp(join(tmpdir(),'beyuno-origin-fix-'))
 try{
  const r=await prepareOriginFix(join(temp,'candidate')),root=r.root,manifest=JSON.parse(await readFile(join(root,'manifest.json')))
  const sha=b=>createHash('sha256').update(b).digest('hex')
  for(const [p,digest]of Object.entries(manifest.hashes))assert.equal(sha(await readFile(join(root,p))),digest)
  assert.equal(manifest.netlifyIncluded,false);assert.ok(!(await readdir(root)).includes('netlify'))
  const plan=JSON.parse(await readFile(join(root,'operations.json')))
  assert.equal(plan.netlifyOperations,0);assert.equal(plan.secretChanges,0);assert.equal(plan.schemaChanges,0);assert.equal(plan.schedules,0)
  assert.equal(plan.operations.length,5);assert.equal(plan.operations[0].expectedExisting.version,1)
  assert.ok(plan.operations.slice(1).every(op=>op.expectedExisting==='absent'&&op.authorization==='not_authorized_until_matching_passes_and_owner_approves'))
  const old=JSON.parse(await readFile('.local/beta-readiness/free-smoke-reviewed-20261110/requests/beyuno-smoke-matching.json'))
  const fresh=JSON.parse(await readFile(join(root,'requests/beyuno-smoke-matching.json')))
  assert.equal(fresh.project_id,old.project_id);assert.equal(fresh.entrypoint_path,old.entrypoint_path)
  for(const f of fresh.files)if(f.name!=='_shared/smoke.mjs')assert.deepEqual(f,old.files.find(x=>x.name===f.name))
  await assert.rejects(prepareOriginFix(root),/ORIGIN_FIX_OUTPUT_EXISTS/)
  if(process.env.RUN_SUPABASE_EDGE==='1'){
   const script=join(temp,'verify.mjs'),entryRoot=join(root,'supabase/functions')
   await writeFile(script,`let captured;Deno.serve=h=>{captured=h;return {}};globalThis.fetch=()=>{throw Error('NETWORK_FORBIDDEN')};\nfor(const kind of ${JSON.stringify(kinds)}){await import(${JSON.stringify(pathToFileURL(entryRoot+'/').href)}+'beyuno-smoke-'+kind+'/index.ts');for(const prefix of ['/functions/v1/','/']){const base='http://runtime.invalid:9999'+prefix+'beyuno-smoke-'+kind;const r=await captured(new Request(base+'/health',{headers:{Origin:'https://attacker.invalid','X-Forwarded-Host':'exampleprojectrefabc.supabase.co'}}));if(r.status!==200)throw Error('HEALTH');const d=await captured(new Request(base,{method:'POST',body:'{}'}));if(d.status!==503||(await d.json()).code!=='EDGE_DISABLED')throw Error('DISABLED');}}console.log(JSON.stringify({code:'ORIGIN_FIX_DENO_OFFLINE_VERIFIED',runtime:Deno.version}));`)
   const deno=resolve('.local/beta-readiness/free-edge-tools-deno214-20261109/node_modules/@deno/linux-x64-glibc/deno')
   const run=spawnSync(deno,['run','--cached-only','--frozen','--config='+join(entryRoot,'beyuno-smoke-matching/deno.json'),'--allow-read='+temp,'--allow-env',script],{env:{PATH:process.env.PATH,DENO_DIR:resolve('.local/beta-readiness/free-edge-tools-20261109/cache')},encoding:'utf8',timeout:30000})
   assert.equal(run.status,0,run.stderr);assert.equal(JSON.parse(run.stdout).code,'ORIGIN_FIX_DENO_OFFLINE_VERIFIED')
  }
 }finally{await rm(temp,{recursive:true})}
})
