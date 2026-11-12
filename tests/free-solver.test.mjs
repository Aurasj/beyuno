import test from 'node:test'
import assert from 'node:assert/strict'
import {generateKeyPairSync,sign} from 'node:crypto'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {buildEdgeCandidate} from '../scripts/supabase-edge/build.mjs'
import {syntheticGraph} from '../scripts/netlify-proof/shared.mjs'
import {runBoundedSolver} from '../scripts/matching-worker-core.mjs'
import {zipFunctions} from '@netlify/zip-it-and-ship-it'
test('signed credential-free Netlify solver preserves the real algorithm through capacity 128', {timeout:60000},async t=>{
 const temp=await mkdtemp(join(tmpdir(),'beyuno-free-solver-'))
 try{
  const candidate=await buildEdgeCandidate(join(temp,'bundle')),manifest=JSON.parse(await readFile(join(candidate.root,'manifest.json'),'utf8'))
  const {createSolverCompute}=await import(pathToFileURL(join(candidate.root,'netlify/functions/beyuno-solver.mjs')))
  const {createDelegatedSolver}=await import(pathToFileURL(join(candidate.root,'supabase/functions/_shared/delegated-solver.js')))
  const pair=generateKeyPairSync('ed25519'),pub=pair.publicKey.export({format:'jwk'}),priv=pair.privateKey.export({format:'jwk'})
  const env={BEYUNO_SOLVER_COMPUTE_ENABLED:'owner-approved',BEYUNO_SOLVER_PUBLIC_KEY:JSON.stringify(pub)}
  const source={BEYUNO_EDGE_SOLVER_MODE:'netlify-signed',BEYUNO_EDGE_SOLVER_PRIVATE_KEY:JSON.stringify(priv)}
  const calls=[],reads=[],handler=createSolverCompute(k=>{reads.push(k);return env[k]},{version:manifest.computeVersion})
  const solve=createDelegatedSolver(k=>source[k],manifest.computeVersion,{request:async(url,options)=>{calls.push({url,options});return handler(new Request(url,options))}})
  await t.test('zero to full-capacity rounds match the existing independently launched solver exactly',async()=>{
   for(const size of [0,4,12,26,64,128]){
    const data=syntheticGraph(size),start=performance.now(),result=await solve(data),reference=await runBoundedSolver(data,{timeoutMs:20000})
    assert.deepEqual(result.result,reference.result)
    console.log(JSON.stringify({component:'free_solver',size,pairs:result.result.pairs.length,roundtrip_local_ms:performance.now()-start}))
   }
   for(const {options}of calls){assert.doesNotMatch(options.body,/user_id|session_id|gender|preferred_genders|birth_date|00000000-0000/);assert.ok(!options.body.includes(priv.d))}
   assert.ok(reads.every(k=>['BEYUNO_SOLVER_COMPUTE_ENABLED','BEYUNO_SOLVER_PUBLIC_KEY'].includes(k)))
  })
  await t.test('missing signature, expired work, mutation and public requests cannot invoke compute',async()=>{
   const last=calls.at(-1),req=(body=last.options.body,headers=last.options.headers)=>new Request(last.url,{method:'POST',headers,body})
   assert.equal((await handler(req(last.options.body,{'Content-Type':'application/json'}))).status,403)
   assert.equal((await handler(req(last.options.body.replace('v0000','forged')))).status,403)
   const expired=createSolverCompute(k=>env[k],{version:manifest.computeVersion,now:()=>Date.now()+60000,solve(){assert.fail('no compute')}})
   assert.equal((await expired(req())).status,400)
   assert.equal((await handler(new Request(last.url))).status,403)
  })
  await t.test('signed drafts require trusted deploy context; replay and malformed graphs cannot compute',async()=>{
   const id='0123456789abcdef01234567',endpoint='https://'+id+'--beyuno.netlify.invalid/.netlify/functions/beyuno-solver'
   const context={site:{id:'00000000-0000-4000-8000-000000000018'},deploy:{id,published:false}}
   const compute=createSolverCompute(k=>env[k],{version:manifest.computeVersion,allowDraft:true})
   let captured
   const delegated=createDelegatedSolver(k=>source[k],manifest.computeVersion,{endpoint,request:async(url,options)=>{captured={url,options};return compute(new Request(url,options),context)}})
   assert.equal((await delegated(syntheticGraph(4))).result.pairs.length,2)
   assert.equal((await compute(new Request(captured.url,captured.options),context)).status,409)
   for(const ctx of [undefined,{...context,deploy:{id,published:true}},{...context,site:{id:'other'}}])assert.equal((await compute(new Request(captured.url,captured.options),ctx)).status,403)
   let count=0
   const strict=createSolverCompute(k=>env[k],{version:manifest.computeVersion,solve:()=>{count++;assert.fail('invalid graph')}})
   for(const edges of [[['v0000','v0000']],[['v0000','v9999']],[['v0000','v0001'],['v0001','v0000']]]){
    const job=JSON.parse(captured.options.body);job.graph.edges=edges
    const body=JSON.stringify(job),signature=sign(null,Buffer.from(body),pair.privateKey).toString('base64url')
    const r=await strict(new Request(calls[0].url,{method:'POST',headers:{'Content-Type':'application/json','X-Beyuno-Signature':signature},body}));assert.equal(r.status,400)
   }
   assert.equal(count,0)
   assert.throws(()=>createDelegatedSolver(k=>source[k],manifest.computeVersion,{endpoint:'https://evil.invalid'}).ready(),/ENDPOINT_REJECTED/)
  })
  await t.test('private keys are rejected in Netlify config and uncertain transport is not retried',async()=>{
   env.BEYUNO_SOLVER_PUBLIC_KEY=JSON.stringify(priv)
   assert.equal((await handler(new Request(calls[0].url,calls[0].options))).status,503)
   let attempts=0;const fail=createDelegatedSolver(k=>source[k],manifest.computeVersion,{request:async()=>{attempts++;throw Error('connection lost')}})
   await assert.rejects(fail(syntheticGraph(4)));assert.equal(attempts,1)
  })
  await t.test('wrong or invalid responses cannot reach SQL storage/publication',async()=>{
   const malformed=createDelegatedSolver(k=>source[k],manifest.computeVersion,{request:async()=>new Response('{"code":"SOLVER_COMPUTED","result":{"pairs":[]}}')})
   await assert.rejects(malformed(syntheticGraph(4)))
  })
  await t.test('official Netlify packaging contains only the credential-free compute function with no schedules',async()=>{
   const packaged=await zipFunctions(join(candidate.root,'netlify/functions'),join(temp,'packaged'),{archiveFormat:'none',config:{'*':{nodeBundler:'nft',nodeVersion:'24.x'}}})
   assert.deepEqual(packaged.map(p=>p.name),['beyuno-solver']);assert.equal(packaged[0].runtimeAPIVersion,2)
   assert.equal(packaged[0].schedule,undefined)
   for(const input of packaged[0].inputs??[])assert.doesNotMatch(input,/pg\/|web-push|sharp|\.env|credentials|\/\.local\/beta-readiness\/(?:login|auth)/)
   const config=await readFile(join(candidate.root,'netlify.toml'),'utf8')
   assert.doesNotMatch(config,/matching-tick|photo-cleanup|privacy-event|push-event|push-tick|BEYUNO_.*(?:PASSWORD|PRIVATE_KEY)/)
   assert.match(config,/beyuno-gallery\/api\/private-photo\/self/)
   assert.ok(config.indexOf('beyuno-gallery/api/private-photo/self')<config.indexOf('from = "/api/*"'))
   assert.ok(config.indexOf('from = "/api/*"')<config.indexOf('from = "/*"'))
  })
 }finally{await rm(temp,{recursive:true})}
})
