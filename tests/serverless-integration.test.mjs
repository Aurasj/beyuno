import {privacyReleaseLedgers} from '../scripts/serverless/ledger.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {mkdtemp,rm,readdir,writeFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import {zipFunctions} from '@netlify/zip-it-and-ship-it'
import {routeApi} from '../scripts/serverless/api.mjs'
import {createGalleryHandler,runGallery} from '../scripts/serverless/gallery.mjs'
import {runMatchingTick} from '../scripts/serverless/matching.mjs'
import {iterateMatching} from '../scripts/matching-iteration.mjs'
import {decodeOperationalManifest} from '../scripts/hosted-matching/manifest.mjs'
import {syntheticGraph} from '../scripts/netlify-proof/shared.mjs'
import {generatedImage} from '../scripts/netlify-proof/images.mjs'
import {hash} from '../scripts/matching-worker-core.mjs'
const user='00000000-0000-4000-8000-000000000001',sid='00000000-0000-4000-8000-000000000002',cid='00000000-0000-4000-8000-000000000003'
const headers={Origin:'https://beyuno.example.invalid',Authorization:'Bearer fake'}
const req=(path,options={})=>new Request('https://beyuno.example.invalid'+path,{...options,headers:{...headers,...options.headers}})
const matchingLedger=privacyReleaseLedgers().at(-1).map(([version,name,hash])=>({version,name,hash}))
test('one API router rejects unknown APIs, hostile origin and unsupported ingress paths before any backend dispatch',async()=>{
  const calls=[],deps={gallery:async()=>{calls.push('gallery');return new Response()},ingress:async()=>{calls.push('ingress');return new Response()}}
  assert.equal((await routeApi(req('/api/unknown'),{},deps)).status,404)
  assert.equal((await routeApi(req('/api/private-photo/gallery',{headers:{Origin:'https://evil.invalid'}}),{},deps)).status,403)
  assert.equal((await routeApi(req('/api/private-photo/ingress/'+cid+'/chunks/2'),{},deps)).status,404)
  assert.equal(calls.length,0)
  await routeApi(req('/api/private-photo/gallery'),{},deps);await routeApi(req('/api/private-photo/ingress/'+cid+'/complete'),{},deps)
  assert.deepEqual(calls,['gallery','ingress'])
})
function galleryFixture(){
  let allowed=true,revision=1,view='a'.repeat(64),peerHook=()=>{}
  const calls=[],management={
    async status(){return {revision,has_photo:true,cleanup_pending:false}},
    async gallery(){return {revision,photos:[{slot:1,position:1,primary:true}],cleanup_pending:false}},
    async read(u,slot){calls.push(['read',u,slot]);const b=Buffer.from('normalized');Object.defineProperty(b,'photoRevision',{value:revision});return b},
    async peerRead(u,c,h){calls.push(['peer',u,c,h]);const b=Buffer.from('normalized');Object.defineProperty(b,'peerVersion',{value:view});peerHook();return b},
    async peerGallery(){return {version:view,photos:[]}},
    async mutate(u,op){calls.push(['mutate',u,op]);return {revision:++revision}},
  }
  const authenticate=async()=>allowed?{user,session:sid}:null
  return {handler:createGalleryHandler({authenticate,management}),management,calls,revoke(){allowed=false},changeView(){view='b'.repeat(64)},peerHook(fn){peerHook=fn}}
}
test('gallery routes reuse authorized owner reads and stream only normalized bytes without caching',async()=>{
  const f=galleryFixture(),r=await f.handler(req('/api/private-photo/self',{headers:{'X-Photo-Slot':'1'}}))
  assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'image/jpeg');assert.match(r.headers.get('cache-control'),/no-store/)
  assert.equal(await r.text(),'normalized');assert.deepEqual(f.calls,[['read',user,1]])
})
test('peer revocation or gallery-version change during retrieval suppresses all response bytes',async()=>{
  for(const action of ['revoke','changeView']){
    const f=galleryFixture();f.peerHook(()=>f[action]())
    const r=await f.handler(req('/api/private-photo/peer',{headers:{'X-Conversation':cid,'X-Photo-Handle':sid}}))
    assert.equal(r.status,503);assert.doesNotMatch(await r.text(),/normalized/)
  }
})
test('legacy original uploads and path injection cannot enter gallery transport',async()=>{
  const f=galleryFixture()
  for(const method of ['POST','PUT'])assert.equal((await f.handler(req('/api/private-photo/self',{method,body:'original'}))).status,404)
  assert.equal((await f.handler(req('/api/private-photo/peer',{headers:{'X-Conversation':'../../secret','X-Photo-Handle':sid}}))).status,400)
  assert.equal(f.calls.length,0)
})
test('metadata/removal actions retain exact request id, revision and slot scope',async()=>{
  const f=galleryFixture()
  for(const [method,body] of [['DELETE',undefined],['PATCH',JSON.stringify({action:'primary',slot:1})]]){
    const r=await f.handler(req('/api/private-photo/self',{method,body,headers:{'Content-Type':'application/json','Idempotency-Key':cid,'If-Match':'1',...(method==='DELETE'?{'X-Photo-Slot':'1'}:{})}}))
    assert.equal(r.status,200)
  }
  const ops=f.calls.filter(c=>c[0]==='mutate');assert.ok(ops.every(([,u,o])=>u===user&&o.requestId===cid&&o.revision===1))
  assert.equal(ops[0][2].gallery.action,'remove');assert.equal(ops[1][2].gallery.action,'primary')
})
test('gallery and matching are inert with absent flags; no driver or provider can be invoked',async()=>{
  class Forbidden{constructor(){throw Error('must not connect')}}
  assert.equal((await runGallery(req('/api/private-photo/gallery'),{},{PoolClass:Forbidden})).status,503)
  assert.deepEqual(await runMatchingTick({},{ClientClass:Forbidden}),{status:'disabled',publication:'not_dispatched'})
})
test('matching wrapper binds production root/release false and uses only one bounded iteration',async()=>{
  const calls=[];let iterations=0
  class Fake extends EventEmitter{
    async connect(){}async end(){calls.push('end')}
    async query(sql){calls.push(sql);return sql.startsWith('select version,name,')?{rows:matchingLedger}:{command:sql,rows:[{verified:true}]}}
  }
  const r=await runMatchingTick({BEYUNO_MATCHING_ENABLED:'owner-approved'},{ClientClass:Fake,configure:async()=>({}),iterate:async options=>{
    iterations++;assert.equal(options.root,null);assert.equal(options.release,false);assert.equal(typeof options.decode,'function');return {status:'disabled'}
  }})
  assert.equal(r.publication,'not_dispatched');assert.equal(iterations,1);assert.equal(calls.at(-1),'end')
})
test('matching failures and expired local budgets never automatically replay work',async()=>{
  let tries=0
  class Fake extends EventEmitter{async connect(){}async end(){}async query(sql){return sql.startsWith('select version,name,')?{rows:matchingLedger}:{command:sql,rows:[{verified:true}]}}}
  const r=await runMatchingTick({BEYUNO_MATCHING_ENABLED:'owner-approved'},{ClientClass:Fake,configure:async()=>({}),iterate:async()=>{tries++;throw Error('secret candidate data')}})
  assert.equal(r.status,'unconfirmed');assert.equal(tries,1);assert.doesNotMatch(JSON.stringify(r),/secret|candidate data/)
})
test('shared iteration persists a solver result under database ownership without dispatching publication',async()=>{
  const data=syntheticGraph(4),claim={status:'leased',payload_text:JSON.stringify(data),digest:hash(JSON.stringify(data)),generation:1,fence:2},calls=[]
  let ticks=0
  const backend={tick:async()=>++ticks===1?{status:'prepare',round_id:data.round_id}:{status:'ready',admission_open:true},
    claim:async()=>claim,store:async(...args)=>calls.push(['store',...args]),failure:async()=>assert.fail('unexpected failure'),publish:async()=>assert.fail('must not publish')}
  const r=await iterateMatching({backend,release:false,decode:decodeOperationalManifest,identity:async()=>'a'.repeat(64)})
  assert.equal(r.status,'prepared');assert.equal(calls.length,1);assert.equal(calls[0][3],1);assert.equal(calls[0][4],2)
})
test('retained legacy adapters still package without local policy, secrets or migration SQL',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'beyuno-serverless-integration-'))
  try{
    const packaged=await zipFunctions(resolve('netlify/functions'),dir,{basePath:process.cwd(),archiveFormat:'none',config:{'*':{nodeBundler:'nft',nodeVersion:'24.x',includedFiles:['scripts/serverless/*.mjs','scripts/hosted-privacy.mjs','scripts/account-privacy/*.mjs','scripts/hosted-photo/*.mjs','scripts/hosted-matching/*.mjs','scripts/matching-*.mjs','scripts/photo-ingress/*.mjs','scripts/private-photo/*.mjs','scripts/push/{worker,delivery,restricted-candidate}.mjs','scripts/safety-email-boundary.mjs','src/matching/**','src/onboarding/profile.ts','src/preferences/preferences.ts','tests/load-ts.mjs','netlify/certs/supabase-prod-ca.pem','node_modules/sharp/**','node_modules/@img/**','node_modules/typescript/**']}}})
    assert.deepEqual(packaged.map(x=>x.name).sort(),['api','matching-tick','photo-cleanup','privacy-event','push-event','push-tick'])
    assert.equal(packaged.find(x=>x.name==='push-event').invocationMode,'background')
    assert.equal(packaged.find(x=>x.name==='privacy-event').invocationMode,'background')
    assert.ok(packaged.every(x=>x.runtimeAPIVersion===2&&x.bundler==='nft'))
    assert.deepEqual(packaged.find(x=>x.name==='api').trafficRules.action.config.aggregate.keys,[{type:'ip'},{type:'domain'}])
    for(const p of packaged)for(const path of p.inputs??[])assert.doesNotMatch(path,/(?:\/\.env|\/\.local\/|linux-fresh-policy|runtime-approval|dev-wall-time-scenario|supabase\/pending-migrations)/)
    const files=[];async function walk(p){for(const e of await readdir(p,{withFileTypes:true})){const f=join(p,e.name);if(e.isDirectory())await walk(f);else files.push(f)}}await walk(dir)
    assert.ok(files.some(p=>p.endsWith('decoder-child.mjs')));assert.ok(files.some(p=>p.endsWith('matching-worker-solver.mjs')));assert.ok(files.some(p=>p.endsWith('.node')))
    assert.ok(files.some(p=>p.endsWith('netlify/certs/supabase-prod-ca.pem')))
    const input=join(dir,'request.json');await writeFile(input,'{"kind":"api"}')
    for(const fn of packaged){
      const child=spawnSync(process.execPath,[resolve('scripts/netlify-proof/invoke.mjs'),fn.path,input],{cwd:dir,env:{PATH:process.env.PATH,BEYUNO_NETLIFY_PROOF:'local-only'},encoding:'utf8',timeout:15000,maxBuffer:100000})
      assert.equal(child.status,0,child.stderr);const result=JSON.parse(child.stdout)
      assert.equal(result.child_processes,0);assert.ok([200,403,503].includes(result.results[0].status))
    }
    // Run existing processors directly from their packaged locations, network off.
    const image=await generatedImage({bytes:5_000_000}),imagePath=join(dir,'synthetic.png');await writeFile(imagePath,image)
    const api=packaged.find(p=>p.name==='api').path,matching=packaged.find(p=>p.name==='matching-tick').path
    const locate=(root,suffix)=>files.find(p=>p.startsWith(root+'/')&&p.endsWith(suffix))
    const runner=join(dir,'exercise.mjs')
    await writeFile(runner,`import {readFile} from 'node:fs/promises';import {pathToFileURL} from 'node:url';globalThis.fetch=()=>{throw Error('network forbidden')};const {processPhoto}=await import(pathToFileURL(${JSON.stringify(locate(api,'scripts/private-photo/processor.mjs'))}));const out=await processPhoto(await readFile(${JSON.stringify(imagePath)}));if(!out.length)throw Error('photo');const {runBoundedSolver}=await import(pathToFileURL(${JSON.stringify(locate(matching,'scripts/matching-worker-core.mjs'))}));const result=await runBoundedSolver(${JSON.stringify(dataForPackage())});if(result.result.pairs.length!==2)throw Error('solver');
    const {galleryConfig}=await import(pathToFileURL(${JSON.stringify(locate(api,'scripts/serverless/gallery.mjs'))}));
    const config=await galleryConfig({BEYUNO_PHOTO_FUNCTIONS_ENABLED:'owner-approved',BEYUNO_PHOTO_DB_CONNECTION_MODE:'session',BEYUNO_PHOTO_DB_HOST:'aws-1-eu-central-1.pooler.supabase.com',BEYUNO_PHOTO_DB_USER:'beyuno_photo_login.exampleprojectrefabc',BEYUNO_PHOTO_DB_PASSWORD:'synthetic-password-only',BEYUNO_PHOTO_STORAGE_SECRET_KEY:'sb_secret_synthetic',BEYUNO_PHOTO_PUBLISHABLE_KEY:'sb_publishable_synthetic'});
    if(!config.db.ssl.rejectUnauthorized||!config.db.ssl.ca.includes('BEGIN CERTIFICATE'))throw Error('packaged CA');
    console.log('PACKAGED_SHARP_SOLVER_SESSION_CA_AND_RATE_LIMIT_PASSED')`)
    const child=spawnSync(process.execPath,[runner],{cwd:dir,env:{PATH:process.env.PATH},encoding:'utf8',timeout:20000,maxBuffer:100000})
    assert.equal(child.status,0,child.stderr);assert.match(child.stdout,/PACKAGED_SHARP_SOLVER_SESSION_CA_AND_RATE_LIMIT_PASSED/)
  }finally{await rm(dir,{recursive:true})}
})
function dataForPackage(){return syntheticGraph(4)}
