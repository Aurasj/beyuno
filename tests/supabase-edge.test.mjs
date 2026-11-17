import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {resolve,join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {generateKeyPairSync} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {createEdgeHandler} from '../scripts/supabase-edge/handlers.mjs'
import {edgeKinds,buildEdgeCandidate} from '../scripts/supabase-edge/build.mjs'
import {edgeSchedulePlan,prepareEdgeScheduleSql} from '../scripts/supabase-edge/schedule.mjs'
import {syntheticGraph} from '../scripts/netlify-proof/shared.mjs'
import {runPushBatch} from '../scripts/serverless/push.mjs'
const cloud='https://exampleprojectrefabc.supabase.co',origin='https://beyuno.example.invalid',token='a'.repeat(64)
const flags={matching:'BEYUNO_MATCHING_ENABLED',gallery:'BEYUNO_PHOTO_FUNCTIONS_ENABLED',cleanup:'BEYUNO_INGRESS_ENABLED',push:'BEYUNO_PUSH_ENABLED',privacy:'BEYUNO_PRIVACY_ENABLED'}
const prefixes={matching:'BEYUNO_MATCHING_',gallery:'BEYUNO_PHOTO_',cleanup:'BEYUNO_INGRESS_',push:'BEYUNO_PUSH_',privacy:'BEYUNO_PRIVACY_'}
const request=(kind,patch={})=>new Request(cloud+'/functions/v1/beyuno-'+kind,{method:'POST',headers:{Authorization:'Bearer '+token},...patch})
test('Edge candidate builder rejects every ledger except the installed production ledger 68 before touching the filesystem',()=>{
 for(const expectedLedger of [0,65,66,67,69,100])assert.throws(()=>buildEdgeCandidate('/this/path/must/not/be/created',{expectedLedger}),/EDGE_EXPECTED_LEDGER_REJECTED/)
})
const configured=kind=>({[flags[kind]]:'owner-approved',['BEYUNO_EDGE_'+kind.toUpperCase()+'_TOKEN']:token,[kind==='matching'?'BEYUNO_MATCHING_CONNECTION_MODE':prefixes[kind]+'DB_CONNECTION_MODE']:'session'})
for(const kind of edgeKinds)test(`Edge ${kind} stays inert and never reads credentials without activation`,async()=>{
 const reads=[],handler=createEdgeHandler(kind,{get:k=>{reads.push(k)},ports:{[kind](){assert.fail('no dispatch')}}})
 const r=await handler(request(kind));assert.equal(r.status,503);assert.deepEqual(reads,[flags[kind]])
})
test('operator auth rejects wrong host, token, browser origin, method, query or input before reading SQL credentials',async()=>{
 const env=configured('matching'),reads=[],handler=createEdgeHandler('matching',{get:k=>{reads.push(k);return env[k]},ports:{matching(){assert.fail('no dispatch')}}})
 for(const req of [request('matching',{headers:{}}),request('matching',{headers:{Authorization:'Bearer '+token,Origin:origin}}),request('matching',{method:'GET'}),new Request('https://evil.invalid/functions/v1/beyuno-matching',{method:'POST'}),new Request(cloud+'/functions/v1/beyuno-matching?run=1'),request('matching',{body:'{"publish":true}'})])assert.ok([400,403].includes((await handler(req)).status))
 assert.ok(!reads.some(k=>/PASSWORD|SERVICE_ROLE|DB_URL/.test(k)))
})
test('matching and push retain role/ledger ports and bounded execution without admin-key fallback',async()=>{
 for(const kind of ['matching','push']){
  const env=configured(kind);env.SUPABASE_SERVICE_ROLE_KEY='never-read';env.SUPABASE_DB_URL='never-read'
  const reads=[],calls=[],handler=createEdgeHandler(kind,{get:k=>{reads.push(k);return env[k]},solve:()=>{},identity:async()=>'pinned',ports:{[kind]:async(e,options)=>{calls.push(e);if(kind==='push'){assert.equal(options.maxDeliveries,1);assert.equal(options.budgetMs,15000)}return {status:'waiting'}}}})
  assert.equal((await handler(request(kind,{body:'{}'}))).status,200);assert.equal(calls.length,1)
  assert.ok(!reads.some(k=>k.startsWith('SUPABASE_')));assert.ok(!Object.hasOwn(calls[0],'SUPABASE_DB_URL'))
 }
})
test('session pooling is mandatory; transaction/direct fallback cannot dispatch',async()=>{
 for(const mode of [undefined,'transaction','direct']){
  const env=configured('cleanup');env.BEYUNO_INGRESS_DB_CONNECTION_MODE=mode
  const r=await createEdgeHandler('cleanup',{get:k=>env[k],ports:{cleanup(){assert.fail('no dispatch')}}})(request('cleanup'))
  assert.equal(r.status,503)
 }
})
test('ambient SQL/TLS overrides and an unready signed solver stop before a database port',async()=>{
 const env=configured('matching'),port=()=>assert.fail('no database dispatch')
 for(const [name,value]of [['PGOPTIONS','unsafe'],['NODE_TLS_REJECT_UNAUTHORIZED','0']]){
  const r=await createEdgeHandler('matching',{get:k=>({...env,[name]:value})[k],ports:{matching:port}})(request('matching'))
  assert.equal(r.status,503);assert.equal((await r.json()).code,'EDGE_AMBIENT_OVERRIDE_REJECTED')
 }
 const solve=()=>{};solve.ready=()=>{throw Error('missing signing key')}
 const r=await createEdgeHandler('matching',{get:k=>env[k],identity:async()=>'fixture',solve,ports:{matching:port}})(request('matching'))
 assert.equal(r.status,503);assert.equal((await r.json()).code,'EDGE_OUTCOME_UNCONFIRMED')
})
test('invalid serverless push bounds fail before configuring credentials or connecting',async()=>{
 for(const bounds of [{maxDeliveries:0},{maxDeliveries:11},{budgetMs:0},{budgetMs:60001}]){
  let configured=false
  const result=await runPushBatch({BEYUNO_PUSH_ENABLED:'owner-approved'},{...bounds,configure:()=>{configured=true;assert.fail('no credentials')}})
  assert.equal(result.status,'unconfirmed');assert.equal(result.external_notifications,'not_dispatched');assert.equal(configured,false)
 }
})
test('gallery maps only exact paths and preserves caller JWT/session headers for existing server authorization',async()=>{
 const env=configured('gallery'),calls=[],handler=createEdgeHandler('gallery',{get:k=>env[k],ports:{gallery:async(req)=>{calls.push(req);return new Response('authorized-fake')}}})
 const path=cloud+'/functions/v1/beyuno-gallery/api/private-photo/gallery'
 const r=await handler(new Request(path,{headers:{Origin:origin,Authorization:'Bearer synthetic-user-jwt'}}))
 assert.equal(r.status,200);assert.equal(calls[0].url,origin+'/api/private-photo/gallery');assert.equal(calls[0].headers.get('authorization'),'Bearer synthetic-user-jwt')
 assert.equal((await handler(new Request(path,{headers:{Origin:'https://evil.invalid',Authorization:'Bearer synthetic'}}))).status,403)
 assert.equal((await handler(request('gallery'))).status,404)
 assert.equal((await handler(new Request(path+'/extra'))).status,404);assert.equal(calls.length,1)
})
test('privacy accepts one request only and cannot transform uncertain or photo-blocked work into erasure success',async()=>{
 const env=configured('privacy'),calls=[],handler=createEdgeHandler('privacy',{get:k=>env[k],ports:{privacy:async args=>{calls.push(args);throw Error('CLOUD_ERASURE_EVIDENCE_UNAVAILABLE')}}})
 const r=await handler(request('privacy',{headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({request_id:'00000000-0000-4000-8000-000000000001'})}))
 assert.equal(r.status,503);assert.equal((await r.json()).erasure_complete,false);assert.equal(calls.length,1)
})
test('cron plan defaults to no jobs, bounds invocation quota and installs only inactive fixed-target jobs',()=>{
 assert.equal(edgeSchedulePlan().jobs.length,0)
 const plan=edgeSchedulePlan({matching:true,cleanup:true,push:true}),sql=prepareEdgeScheduleSql(plan)
 assert.equal(plan.maxMonthlyTicks,133920);assert.ok(plan.jobs.every(j=>j.enabled===false&&!j.automaticRetry))
 assert.equal((sql.match(/active:=false/g)||[]).length,3);assert.match(sql,/APPROVAL_REQUIRED/)
 assert.match(sql,/EDGE_SCHEDULE_SECRET_METADATA_EXPOSED/);assert.match(sql,/net\.http_request_queue/);assert.match(sql,/has_table_privilege/)
 assert.doesNotMatch(sql,/matching_automation_tick|operational_publish|postgres:\/\/|alter role|update private|create extension/i)
 assert.throws(()=>prepareEdgeScheduleSql({...plan,jobs:[{...plan.jobs[0],url:'https://evil.invalid'}]}))
})
test('actual Deno imports packaged handlers without network/run permissions and executes the unchanged exact solver', {skip:process.env.RUN_SUPABASE_EDGE!=='1',timeout:90000},async()=>{
 const temp=await mkdtemp(join(tmpdir(),'beyuno-free-edge-'))
 try{
  const artifact=await buildEdgeCandidate(join(temp,'candidate'))
  const shared=join(artifact.root,'supabase/functions/_shared'),solver=await import(pathToFileURL(join(shared,'solver.js')))
  for(const size of [0,4,12,26])assert.equal(solver.solveEdgeManifest(syntheticGraph(size)).result.pairs.length,size/2)
  assert.throws(()=>solver.solveEdgeManifest(syntheticGraph(4),{now:(()=>{let i=0;return()=>i++*2000})()}),/solver_budget/)
  const script=join(temp,'verify.mjs'),entryRoot=join(artifact.root,'supabase/functions')
  const keys=generateKeyPairSync('ed25519'),publicKey=keys.publicKey.export({format:'jwk'}),privateKey=keys.privateKey.export({format:'jwk'})
  const manifest=JSON.parse(await readFile(join(artifact.root,'manifest.json'),'utf8'))
  // Precompute the full-capacity Node response outside Deno. The Edge runtime
  // measures only graph construction, signing and result/oracle validation;
  // executing the delegated CPU work inside this request would test the wrong port.
  const {createSolverCompute}=await import(pathToFileURL(join(artifact.root,'netlify/functions/beyuno-solver.mjs')))
  const {createDelegatedSolver}=await import(pathToFileURL(join(shared,'delegated-solver.js')))
  const compute=createSolverCompute(k=>({BEYUNO_SOLVER_COMPUTE_ENABLED:'owner-approved',BEYUNO_SOLVER_PUBLIC_KEY:JSON.stringify(publicKey)})[k],{version:manifest.computeVersion})
  let graphResponse
  await createDelegatedSolver(k=>({BEYUNO_EDGE_SOLVER_MODE:'netlify-signed',BEYUNO_EDGE_SOLVER_PRIVATE_KEY:JSON.stringify(privateKey)})[k],manifest.computeVersion,{request:async(url,options)=>{
   const r=await compute(new Request(url,options));graphResponse=await r.clone().json();return r
  }})(syntheticGraph(128))
  await writeFile(script,`import {Buffer} from 'node:buffer';globalThis.Buffer=Buffer;let captured;Deno.serve=handler=>{captured=handler;return {}};
   globalThis.fetch=()=>{throw Error('network forbidden')};
   for(const kind of ${JSON.stringify(edgeKinds)}){await import(${JSON.stringify(pathToFileURL(entryRoot+'/').href)}+'beyuno-'+kind+'/index.ts');const r=await captured(new Request(${JSON.stringify(cloud)}+'/functions/v1/beyuno-'+kind,{method:'POST'}));if(r.status!==503)throw Error('disabled');}
   const {solveEdgeManifest}=await import(${JSON.stringify(pathToFileURL(join(shared,'solver.js')).href)});const reports=[];
   for(const data of ${JSON.stringify([0,4,12,26].map(syntheticGraph))}){const start=performance.now();const r=solveEdgeManifest(data);reports.push({size:data.candidates.length,pairs:r.result.pairs.length,elapsed_ms:performance.now()-start,rss:Deno.memoryUsage().rss});}
   const {createDelegatedSolver}=await import(${JSON.stringify(pathToFileURL(join(shared,'delegated-solver.js')).href)});
   const {createSolverCompute}=await import(${JSON.stringify(pathToFileURL(join(artifact.root,'netlify/functions/beyuno-solver.mjs')).href)});
   const env={BEYUNO_SOLVER_COMPUTE_ENABLED:'owner-approved',BEYUNO_SOLVER_PUBLIC_KEY:JSON.stringify(${JSON.stringify(publicKey)})};
   const privateEnv={BEYUNO_EDGE_SOLVER_MODE:'netlify-signed',BEYUNO_EDGE_SOLVER_PRIVATE_KEY:JSON.stringify(${JSON.stringify(privateKey)})};
   const compute=createSolverCompute(k=>env[k],{version:${JSON.stringify(manifest.computeVersion)}});
   const delegated=createDelegatedSolver(k=>privateEnv[k],${JSON.stringify(manifest.computeVersion)},{request:async(url,options)=>compute(new Request(url,options))});
   const result=await delegated(${JSON.stringify(syntheticGraph(4))});if(result.result.pairs.length!==2)throw Error('signed delegation');
   const full=createDelegatedSolver(k=>privateEnv[k],${JSON.stringify(manifest.computeVersion)},{request:async(url,options)=>new Response(JSON.stringify({...${JSON.stringify(graphResponse)},id:JSON.parse(options.body).id}))});
   const fullStart=performance.now(),fullResult=await full(${JSON.stringify(syntheticGraph(128))});
   reports.push({size:128,pairs:fullResult.result.pairs.length,elapsed_ms:performance.now()-fullStart,rss:Deno.memoryUsage().rss,mode:'delegated_result_validation'});
   const {createEdgeHandler}=await import(${JSON.stringify(pathToFileURL(join(shared,'handlers.js')).href)});
   const configuration={BEYUNO_PHOTO_FUNCTIONS_ENABLED:'owner-approved',BEYUNO_PHOTO_DB_CONNECTION_MODE:'session',BEYUNO_PHOTO_DB_HOST:'aws-1-eu-central-1.pooler.supabase.com',BEYUNO_PHOTO_DB_USER:'beyuno_photo_login.exampleprojectrefabc',BEYUNO_PHOTO_DB_PASSWORD:'synthetic-password-only-12345',BEYUNO_PHOTO_STORAGE_SECRET_KEY:'sb_secret_synthetic',BEYUNO_PHOTO_PUBLISHABLE_KEY:'sb_publishable_synthetic'};
   const publicCA=${JSON.stringify(await readFile('netlify/certs/supabase-prod-ca.pem','utf8'))};
   const configured=createEdgeHandler('gallery',{get:k=>configuration[k],ca:publicCA,ports:{gallery:async(req,env,options)=>{const c=await options.configure(env);if(!c.db.ssl.rejectUnauthorized||c.db.ssl.servername!==c.db.host)throw Error('TLS');return new Response('ok')}}});
   const configuredResult=await configured(new Request(${JSON.stringify(cloud+'/functions/v1/beyuno-gallery/api/private-photo/gallery')},{headers:{Origin:${JSON.stringify(origin)},Authorization:'Bearer fake'}}));if(configuredResult.status!==200)throw Error('TLS config');
   const {default:webpush}=await import('web-push');const {createECDH}=await import('node:crypto');const curve=createECDH('prime256v1');curve.setPrivateKey(Buffer.alloc(32,1));
   const publicKey=curve.getPublicKey().toString('base64url'),privateKey=curve.getPrivateKey().toString('base64url');
   const notification=webpush.generateRequestDetails({endpoint:'https://fcm.googleapis.com/send/synthetic',keys:{p256dh:publicKey,auth:Buffer.alloc(16,1).toString('base64url')}},'{"v":1}',{TTL:60,vapidDetails:{subject:'https://example.invalid/contact',publicKey,privateKey}});
   if(!notification.body.length||notification.body.includes(Buffer.from('{"v":1}')))throw Error('push encryption');
   console.log(JSON.stringify({code:'EDGE_DENO_OFFLINE_VERIFIED',runtime:Deno.version,reports,signed_compute:'verified_offline',push_encryption:'verified_offline',tls_config:'verified_offline'}));`)
  const executable=resolve(process.env.BEYUNO_TEST_DENO??'.local/beta-readiness/free-edge-tools-20261109/node_modules/@deno/linux-x64-glibc/deno')
  const child=spawnSync(executable,['run','--cached-only','--frozen','--config='+join(entryRoot,'beyuno-matching/deno.json'),'--allow-env','--allow-read='+temp,script],{env:{PATH:process.env.PATH,DENO_DIR:resolve('.local/beta-readiness/free-edge-tools-20261109/cache')},encoding:'utf8',timeout:45000,maxBuffer:1000000})
  assert.equal(child.status,0,child.stderr);const result=JSON.parse(child.stdout);assert.equal(result.code,'EDGE_DENO_OFFLINE_VERIFIED');console.log(JSON.stringify(result))
  for(const r of result.reports){assert.equal(r.pairs,r.size/2);assert.ok(r.rss<256*1024*1024)}
  assert.equal(manifest.activation,'disabled')
 }finally{await rm(temp,{recursive:true})}
})
