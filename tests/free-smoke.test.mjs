import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,rm,writeFile,cp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {zipFunctions} from '@netlify/zip-it-and-ship-it'
import {createEdgeSmoke,createSolverSmoke} from '../scripts/supabase-edge/smoke.mjs'
import {createEdgeHandler} from '../scripts/supabase-edge/handlers.mjs'
import {prepareSmoke} from '../scripts/supabase-edge/prepare-smoke.mjs'
const cloud='https://exampleprojectrefabc.supabase.co',site='00000000-0000-4000-8000-000000000018',id='0123456789abcdef01234567'
const draft='https://'+id+'--beyuno.netlify.invalid',path='/.netlify/functions/beyuno-solver'
const ctx={site:{id:site},deploy:{id,published:false}}
for(const kind of ['matching','gallery','cleanup','push','privacy'])test('hard-disabled '+kind+' smoke cannot acquire a credential reader or dispatch a port',async()=>{
 const h=createEdgeSmoke(kind,{createHandler:createEdgeHandler,runtime:()=>({deno:'2.1.4',v8:'fake-v8'})}),base=cloud+'/functions/v1/beyuno-smoke-'+kind
 const health=await h(new Request(base+'/health'));assert.equal(health.status,200);assert.equal((await health.json()).activation,'hard_disabled')
 for(const method of ['GET','POST']){
  const r=await h(new Request(base,{method,headers:{Authorization:'Bearer arbitrary-input'},...(method==='POST'?{body:'{"enabled":true}'}:{})}))
  assert.equal(r.status,503);const value=await r.json();assert.equal(value.code,'EDGE_DISABLED');assert.equal(value.sql,'not_reached')
 }
 for(const target of [base+'?enabled=1',base+'/health?secret=1'])assert.equal((await h(new Request(target))).status,403)
 // The inert public diagnostic does not use a transport host for authorization.
 assert.equal((await h(new Request('https://evil.invalid/functions/v1/beyuno-smoke-'+kind))).status,503)
 assert.equal((await h(new Request(base+'/other'))).status,404)
})
test('solver smoke refuses production, unrelated sites, unknown deployment identity and request-selected activation',async()=>{
 const h=createSolverSmoke({createCompute:()=>async()=>Response.json({code:'SOLVER_DISABLED'},{status:503}),publicKey:{},version:'fixture',runtime:()=>({node:'24.22.2'})})
 for(const context of [undefined,{...ctx,site:{id:'wrong'}},{...ctx,deploy:{id,published:true}},{...ctx,deploy:{id}}])assert.equal((await h(new Request(draft+path+'/health'),context)).status,403)
 assert.equal((await h(new Request('https://beyuno.example.invalid'+path+'/health'),ctx)).status,403)
 assert.equal((await h(new Request(draft+path+'?enabled=1'),ctx)).status,403)
 assert.equal((await h(new Request(draft+path+'/health'),ctx)).status,200)
 assert.equal((await h(new Request(draft+path,{method:'POST',body:'{"enabled":true}'}),ctx)).status,503)
})
test('smoke packaging preserves reviewed hashes, creates exactly one inert Netlify function and five explicit Edge requests', {timeout:60000},async()=>{
 const temp=await mkdtemp(join(tmpdir(),'beyuno-free-smoke-'))
 try{
  // Historic smoke source pins must refuse the intentionally changed real adapters.
  await assert.rejects(prepareSmoke(join(temp,'candidate')),/SMOKE_REVIEWED_SOURCE_CHANGED/)
  const root=join(temp,'candidate')
  await cp(resolve('.local/beta-readiness/free-smoke-reviewed-20261110'),root,{recursive:true})
  const sha=b=>createHash('sha256').update(b).digest('hex'),manifest=JSON.parse(await readFile(join(root,'manifest.json')))
  for(const [p,hash]of Object.entries(manifest.hashes))assert.equal(sha(await readFile(join(root,p))),hash)
  const plan=JSON.parse(await readFile(join(root,'operations.json')))
  assert.equal(plan.operations.length,6);assert.equal(plan.secretChanges,0);assert.equal(plan.scheduledJobs,0)
  for(const op of plan.operations.filter(x=>x.provider==='supabase')){
   const payload=JSON.parse(await readFile(join(root,op.payload)))
   assert.equal(payload.project_id,'exampleprojectrefabc');assert.match(payload.name,/^beyuno-smoke-/);assert.equal(payload.verify_jwt,false)
   assert.equal(payload.files.length,5);assert.ok(payload.files.some(f=>f.name==='deno.lock'))
   const entry=payload.files.find(f=>f.name===payload.entrypoint_path).content
   assert.doesNotMatch(entry,/Deno\.env|process\.env|createDelegatedSolver|CA_FILE/)
  }
  const functions=await zipFunctions(join(root,'netlify/functions'),join(temp,'packaged'),{archiveFormat:'none',config:{'*':{nodeBundler:'nft',nodeVersion:'24.x'}}})
  assert.deepEqual(functions.map(f=>f.name),['beyuno-solver']);assert.equal(functions[0].schedule,undefined)
  const {default:handler}=await import(pathToFileURL(join(root,'netlify/functions/beyuno-solver.mjs')))
  const check=await handler(new Request(draft+path+'/signature-rejection'),ctx)
  assert.equal(check.status,200);assert.equal((await check.json()).solver_dispatch,'not_reached')
  assert.equal((await handler(new Request(draft+path),ctx)).status,503)
  assert.doesNotMatch(await readFile(join(root,'netlify/functions/beyuno-solver.mjs'),'utf8'),/"d"\s*:|PASSWORD|SECRET|PRIVATE_KEY|process\.env/)
  await assert.rejects(prepareSmoke(root),/SMOKE_REVIEWED_SOURCE_CHANGED/)
  if(process.env.RUN_SUPABASE_EDGE==='1'){
   const script=join(temp,'verify.mjs')
   await writeFile(script,`let captured;Deno.serve=h=>{captured=h;return {}};globalThis.fetch=()=>{throw Error('NETWORK_FORBIDDEN')};\nfor(const kind of ['matching','gallery','cleanup','push','privacy']){await import(${JSON.stringify(pathToFileURL(join(root,'supabase/functions/')).href)}+'beyuno-smoke-'+kind+'/index.ts');const base=${JSON.stringify(cloud)}+'/functions/v1/beyuno-smoke-'+kind;const health=await captured(new Request(base+'/health'));if(health.status!==200)throw Error('HEALTH');const disabled=await captured(new Request(base,{method:'POST',body:'{}'}));if(disabled.status!==503)throw Error('DISABLED');}console.log('FREE_SMOKE_DENO_OFFLINE_VERIFIED');`)
   const executable=resolve('.local/beta-readiness/free-edge-tools-deno214-20261109/node_modules/@deno/linux-x64-glibc/deno')
   const r=spawnSync(executable,['run','--cached-only','--frozen','--config='+join(root,'supabase/functions/beyuno-smoke-matching/deno.json'),'--allow-read='+temp,'--allow-env',script],{env:{PATH:process.env.PATH,DENO_DIR:resolve('.local/beta-readiness/free-edge-tools-20261109/cache')},encoding:'utf8',timeout:30000})
   assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/FREE_SMOKE_DENO_OFFLINE_VERIFIED/)
  }
 }finally{await rm(temp,{recursive:true})}
})
