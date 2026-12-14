import test from 'node:test'
import assert from 'node:assert/strict'
import {generateKeyPairSync,randomBytes} from 'node:crypto'
import sharp from 'sharp'
import {ingressFixture,id,user,session} from './fixtures/photo-ingress-fakes.mjs'
import {generatedImage} from '../scripts/netlify-proof/images.mjs'
import {createProcessingBroker} from '../scripts/photo-ingress/processing-broker.mjs'
import {createDelegatedPhotoProcessor} from '../scripts/photo-ingress/delegated-processor.mjs'
import {createPhotoCompute} from '../scripts/serverless/photo-compute.mjs'
import {createIngressKeys} from '../scripts/photo-ingress/crypto.mjs'
import {createPhotoEdgeHandler} from '../scripts/supabase-edge/photo-handlers.mjs'
import {processingBroker} from '../scripts/photo-ingress/processing-contract.mjs'
const version='offline-photo-v1'
function delegatedFixture({computePatch={},requestHook,brokerHook}={}){
 const f=ingressFixture(),pair=generateKeyPairSync('ed25519'),pub=pair.publicKey.export({format:'jwk'}),priv=pair.privateKey.export({format:'jwk'}),reads=[],calls=[]
 const now=()=>1000000
 const broker=createProcessingBroker({...f.deps,dispatchAllowed:true})
 const compute=createPhotoCompute(k=>{reads.push(k);return {BEYUNO_PHOTO_COMPUTE_ENABLED:'owner-approved',BEYUNO_PHOTO_COMPUTE_PUBLIC_KEY:JSON.stringify(pub)}[k]},
  {version,dispatchAllowed:true,now,...computePatch,request:async(url,options)=>{calls.push({kind:'broker',url});return brokerHook?brokerHook(url,options,broker):broker(new Request(url,options))}})
 f.deps.processor=createDelegatedPhotoProcessor({keys:f.keys,get:k=>k==='BEYUNO_EDGE_PHOTO_PRIVATE_KEY'?JSON.stringify(priv):undefined,version,now,request:async(url,options)=>{
  calls.push({kind:'compute',url,bytes:options.body.length,job:JSON.parse(options.body.toString())})
  return requestHook?requestHook(url,options,compute):compute(new Request(url,options))
 }})
 return {f,compute,broker,reads,calls,pair}
}
async function upload(f,bytes){const api=f.create();await api.reserve('valid',f.spec(bytes));for(let i=0;i<Math.ceil(bytes.length/2500000);i++)await api.chunk('valid',id,i,bytes.subarray(i*2500000,(i+1)*2500000));return api}
test('processing tickets are opaque, purpose-separated, expiring and bound to the existing processing generation',()=>{
 let at=1000000;const keys=createIngressKeys(randomBytes(32),{now:()=>at}),other=createIngressKeys(randomBytes(32),{now:()=>at})
 const job={id,user,session,state:'processing',fence:1,expires:at+600000,processingUntil:at+30000}
 const token=keys.processingTicket(job,at+25000),scope=keys.readProcessingTicket(token)
 assert.deepEqual(scope,{id,user,session,fence:1,expires:at+25000});assert.ok(!token.includes(user));assert.throws(()=>other.readProcessingTicket(token))
 assert.throws(()=>keys.readProcessingTicket(token.slice(0,-5)+'xxxxx'));assert.throws(()=>keys.processingTicket(job,at+30001));assert.throws(()=>keys.processingTicket({...job,state:'uploading'},at+25000))
 at+=25000;assert.throws(()=>keys.readProcessingTicket(token));keys.destroy();assert.throws(()=>keys.readProcessingTicket(token));other.destroy()
})
test('full 5MB upload uses two authorized pulls, existing native Sharp, metadata stripping and exact gallery commit',{timeout:20000},async()=>{
 const {f,calls,reads}=delegatedFixture(),bytes=await generatedImage({bytes:5000000}),api=await upload(f,bytes)
 const result=await api.finalize('valid',id);assert.equal(result.state,'committed');assert.equal(result.physical_erasure_verified,false)
 assert.equal(calls.filter(c=>c.kind==='compute').length,1);assert.equal(calls.filter(c=>c.kind==='broker').length,2)
 const call=calls.find(c=>c.kind==='compute');assert.ok(call.bytes<4096);assert.equal(call.url,photoComputeEndpoint);assert.equal(call.job.total,5000000)
 assert.ok(!JSON.stringify(call.job).includes(user)&&!JSON.stringify(call.job).includes(session));assert.ok(!Object.hasOwn(call.job,'key'));assert.ok(!Object.hasOwn(call.job,'url'))
 assert.deepEqual(calls.filter(c=>c.kind==='broker').map(c=>c.url),[processingBroker+'0',processingBroker+'1'])
 assert.ok(reads.every(k=>['BEYUNO_PHOTO_COMPUTE_ENABLED','BEYUNO_PHOTO_COMPUTE_PUBLIC_KEY'].includes(k)))
 assert.equal(f.objects.size,0);assert.equal(f.processed.size,1)
 const image=[...f.processed.values()][0],m=await sharp(image).metadata();assert.equal(m.format,'jpeg');for(const key of ['exif','icc','xmp','iptc'])assert.equal(m[key],undefined)
 f.keys.destroy();bytes.fill(0)
})
test('the full 16MP input remains supported and an over-limit decoded image cannot commit',{timeout:25000},async()=>{
 for(const [width,height,allowed]of [[4000,4000,true],[4001,4000,false]]){
  const {f}=delegatedFixture(),bytes=await generatedImage({width,height,format:'jpeg'}),api=await upload(f,bytes)
  if(allowed){const r=await api.finalize('valid',id);assert.equal(r.state,'committed');const m=await sharp([...f.processed.values()][0]).metadata();assert.ok(m.width<=2048&&m.height<=2048)}
  else{await assert.rejects(api.finalize('valid',id));assert.equal(f.processed.size,0)}f.keys.destroy()
 }
})
test('photo pixels are normalized in the same Frankfurt Edge isolate through the injected processor factory',async()=>{
 const {createWasmPhotoProcessor,photoWasmLimits}=await import('../scripts/photo-ingress/wasm-processor.mjs')
 const limits=photoWasmLimits();assert.equal(limits.region,'eu-central-1');assert.equal(limits.runtime,'supabase-edge-wasm')
 assert.equal(limits.memoryBytes,160*1024*1024);assert.equal(limits.diskBytes,0);assert.equal(limits.timeSeconds,2)
 assert.equal(limits.concurrencyPerIsolate,1);assert.equal(limits.maxPixels,16_000_000)
 assert.equal(typeof createWasmPhotoProcessor(),'function')
})

test('signature, Origin and method validation reject outsiders before any broker/network operation',async()=>{
 let calls=0;const pair=generateKeyPairSync('ed25519'),pub=pair.publicKey.export({format:'jwk'})
 const compute=createPhotoCompute(k=>({BEYUNO_PHOTO_COMPUTE_ENABLED:'owner-approved',BEYUNO_PHOTO_COMPUTE_PUBLIC_KEY:JSON.stringify(pub)})[k],{version,dispatchAllowed:true,request:()=>{calls++;assert.fail('no network')}})
 for(const req of [new Request(photoComputeEndpoint),new Request(photoComputeEndpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}),new Request(photoComputeEndpoint,{method:'POST',headers:{Origin:'https://beyuno.example.invalid','Content-Type':'application/json'},body:'{}'})])assert.equal((await compute(req)).status,403)
 assert.equal(calls,0)
})
test('broker authorization rechecks revocation, deletion and gallery revision after provider reads',async()=>{
 for(const action of ['revoke','changeRevision','deleteAccount']){
  const {f,broker}=delegatedFixture(),bytes=await generatedImage(),api=await upload(f,bytes),claim=await f.deps.journal.claim(id,{user,session},1000000),ticket=f.keys.processingTicket(claim,1025000)
  const get=f.deps.quarantine.get;f.deps.quarantine.get=async key=>{const p=await get(key);await f[action]();return p}
  const r=await broker(new Request(processingBroker+'0',{headers:{Authorization:'Bearer '+ticket}}));assert.equal(r.status,403);assert.equal(f.processed.size,0);assert.ok(api);f.keys.destroy()
 }
})
test('broker refuses expired/cross-job tickets, unknown paths, browser requests and tampered ciphertext',async()=>{
 const {f,broker}=delegatedFixture(),api=await upload(f,await generatedImage()),claim=await f.deps.journal.claim(id,{user,session},1000000),ticket=f.keys.processingTicket(claim,1025000)
 for(const req of [new Request(processingBroker+'0'),new Request(processingBroker+'2',{headers:{Authorization:'Bearer '+ticket}}),new Request(processingBroker+'0',{headers:{Origin:'https://evil.invalid',Authorization:'Bearer '+ticket}})])assert.equal((await broker(req)).status,403)
 const packet=f.objects.values().next().value;packet[20]^=255;assert.equal((await broker(new Request(processingBroker+'0',{headers:{Authorization:'Bearer '+ticket}}))).status,403)
 assert.equal(f.processed.size,0);assert.ok(api);f.keys.destroy()
})
test('concurrent finalizers retain one durable claim and never send a second compute request',async()=>{
 const {f,calls}=delegatedFixture(),api=await upload(f,await generatedImage())
 const results=await Promise.allSettled([api.finalize('valid',id),api.finalize('valid',id)])
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(calls.filter(c=>c.kind==='compute').length,1);f.keys.destroy()
})
test('uncertain compute, invalid results and session loss cannot publish or retry automatically',async()=>{
 for(const kind of ['lost','wrong-result','revoked']){
  const {f,calls}=delegatedFixture({requestHook:async(url,options,compute)=>{
   if(kind==='lost')throw Error('PRIVATE_PROVIDER_DATA')
   if(kind==='wrong-result')return new Response('private',{headers:{'Content-Type':'image/jpeg'}})
   const r=await compute(new Request(url,options));f.revoke();return r
  }}),api=await upload(f,await generatedImage());await assert.rejects(api.finalize('valid',id),/INGRESS_PROCESSING_REJECTED/)
  assert.equal(calls.filter(c=>c.kind==='compute').length,1);assert.equal(f.processed.size,0);assert.equal(f.photoOps.size,0);f.keys.destroy()
 }
})
test('cancellation and cleanup uncertainty preserve fail-closed gallery and explicit debt',async()=>{
 const {f}=delegatedFixture(),api=await upload(f,await generatedImage());f.failCleanup()
 const r=await api.finalize('valid',id);assert.equal(r.state,'committed');assert.equal(r.cleanup,'uncertain');assert.equal(r.physical_erasure_verified,false);f.keys.destroy()
 const next=delegatedFixture(),other=await upload(next.f,await generatedImage()),abort=new AbortController();abort.abort();await assert.rejects(other.finalize('valid',id,{signal:abort.signal}));assert.equal(next.f.processed.size,0);next.f.keys.destroy()
})
test('deployed photo factories have an independent compile-time fuse and cannot read privileged keys',async()=>{
 const denied=()=>assert.fail('no credentials or dispatch')
 const compute=createPhotoCompute(denied,{dispatchAllowed:false});assert.equal((await compute(new Request(photoComputeEndpoint,{method:'POST'}))).status,503)
 for(const kind of ['photo-ingress','photo-processing']){const h=createPhotoEdgeHandler(kind,{get:denied,dispatchAllowed:false});assert.equal((await h(new Request('https://exampleprojectrefabc.supabase.co/functions/v1/beyuno-'+kind))).status,503)}
})
test('the processor accepts the exact installed56 claim contract without inventing a client-side lease timestamp',async()=>{
 const {f}=delegatedFixture(),original=f.deps.processor
 f.deps.processor=(input,options)=>{const claim={...options.claim};delete claim.processingUntil;return original(input,{...options,claim})}
 const api=await upload(f,await generatedImage());assert.equal((await api.finalize('valid',id)).state,'committed');f.keys.destroy()
})
test('active factory rejects unauthenticated browser requests and invalid tickets before database construction',async()=>{
 const {readFile}=await import('node:fs/promises'),ca=await readFile('netlify/certs/supabase-prod-ca.pem','utf8')
 const env={BEYUNO_INGRESS_ENABLED:'owner-approved',BEYUNO_INGRESS_DB_HOST:'aws-1-eu-central-1.pooler.supabase.com',BEYUNO_INGRESS_DB_USER:'beyuno_ingress_login.exampleprojectrefabc',BEYUNO_INGRESS_DB_PASSWORD:'synthetic-only-password-123456',BEYUNO_INGRESS_DB_PORT:'5432',BEYUNO_INGRESS_DB_CONNECTION_MODE:'session',BEYUNO_INGRESS_KEK:'a'.repeat(64),BEYUNO_INGRESS_STORAGE_SECRET_KEY:'sb_secret_synthetic',BEYUNO_INGRESS_PUBLISHABLE_KEY:'sb_publishable_synthetic'},reads=[]
 class Pool{constructor(){assert.fail('invalid caller must not construct database client')}}
 const opts={get:k=>{reads.push(k);return env[k]},ca,dispatchAllowed:true,PoolClass:Pool,request:()=>assert.fail('no network')}
 const h=createPhotoEdgeHandler('photo-processing',opts)
 assert.equal((await h(new Request(processingBroker+'0',{headers:{Authorization:'Bearer '+'a'.repeat(100)}}))).status,503)
 const browser=createPhotoEdgeHandler('photo-ingress',{...opts,ports:{verify:async()=>null,ingress:()=>assert.fail('no ingress')}})
 assert.equal((await browser(new Request('https://exampleprojectrefabc.supabase.co/functions/v1/beyuno-photo-ingress/api/private-photo/ingress/reserve',{method:'POST',headers:{Origin:'https://beyuno.example.invalid',Authorization:'Bearer synthetic'}}))).status,403)
 assert.ok(!reads.some(k=>k.startsWith('SUPABASE_')||k.startsWith('BEYUNO_MATCHING_')))
})
