import test from 'node:test'
import assert from 'node:assert/strict'
import {loadTs} from './load-ts.mjs'
import {parsePhotoAcceptance} from '../scripts/private-photo/acceptance.mjs'
const {createPhotoService}=await loadTs('../src/profile/photo-service.ts')
const status={revision:1,has_photo:true,cleanup_pending:false},blob=new Blob(['synthetic'],{type:'image/jpeg'})
test('owner acceptance requires the exact local synthetic command with no arbitrary identities',()=>{
 assert.doesNotThrow(()=>parsePhotoAcceptance(['--local-synthetic-private-photo','acceptance']))
 for(const args of [[],['acceptance'],['--local-synthetic-private-photo','cleanup'],['--local-synthetic-private-photo','acceptance','account'],['--url','https://example.invalid']])assert.throws(()=>parsePhotoAcceptance(args))
})
function fixture(){
 let id='self',fail=false,serverError=false,denied=false,pending
 const calls=[]
 const client={auth:{async getUser(){return {data:{user:denied?null:{id}},error:fail?'private error':null}},async getSession(){return {data:{session:{user:{id},access_token:'synthetic-token'}},error:null}}}}
 const service=createPhotoService(client,'self',async(path,options)=>{
  calls.push({path,options});await pending
  if(serverError)return new Response('private-server-detail',{status:500})
  if(options.method)return new Response(JSON.stringify(status),{headers:{'Content-Type':'application/json'}})
  return path.endsWith('/status')?new Response(JSON.stringify(status)):new Response(blob,{headers:{'Content-Type':'image/jpeg'}})
 })
 return {service,calls,change(){id='other'},deny(){denied=true},error(){fail=true},serverError(){serverError=true},wait(p){pending=p}}
}
test('owner service only fetches authenticated local status/self and uses no-store',async()=>{
 const f=fixture(),r=await f.service.load(new AbortController().signal)
 assert.equal(r.blob.type,'image/jpeg');assert.deepEqual(r.status,status)
 assert.deepEqual(f.calls.map(c=>c.path),['/api/private-photo/status','/api/private-photo/self'])
 for(const c of f.calls){assert.equal(c.options.cache,'no-store');assert.equal(c.options.credentials,'omit');assert.equal(c.options.redirect,'error');assert.equal(c.options.headers.Authorization,'Bearer synthetic-token')}
})
test('anonymous/expired or changed identity fails before any request',async()=>{
 for(const method of ['deny','change','error']){
  const f=fixture();f[method]();await assert.rejects(f.service.load(new AbortController().signal),/Photo unavailable/);assert.equal(f.calls.length,0)
 }
})
test('auth loss while request is in flight denies all returned bytes',async()=>{
 const f=fixture();let release;f.wait(new Promise(r=>{release=r}))
 const request=f.service.load(new AbortController().signal)
 await new Promise(r=>setImmediate(r));f.deny();release();await assert.rejects(request)
})
test('canceled old requests never return a blob even if transport ignores cancellation',async()=>{
 const f=fixture();let release;f.wait(new Promise(r=>{release=r}))
 const c=new AbortController(),request=f.service.load(c.signal)
 await new Promise(r=>setImmediate(r));c.abort();release();await assert.rejects(request)
})
test('hung Auth verification is bounded by cancellation without sending media',async()=>{
 let sent=false
 const service=createPhotoService({auth:{getUser:()=>new Promise(()=>{})}},'self',async()=>{sent=true})
 const controller=new AbortController(),result=service.load(controller.signal)
 controller.abort();await assert.rejects(result);assert.equal(sent,false)
})
test('server errors are sanitized and no cached data is returned',async()=>{
 const f=fixture();await f.service.load(new AbortController().signal);f.serverError()
 await assert.rejects(f.service.load(new AbortController().signal),error=>error.message==='Photo unavailable.')
})
test('mutations send exact revision/idempotency and never client owner/path',async()=>{
 const f=fixture(),file=new File(['synthetic'],'not-a-path.png',{type:'image/png'})
 for(const choice of [file,null])await f.service.save({id:'request-retry',revision:1,file:choice},new AbortController().signal)
 assert.deepEqual(f.calls.map(c=>c.options.method),['PUT','DELETE'])
 for(const c of f.calls){assert.equal(c.options.headers['If-Match'],'1');assert.equal(c.options.headers['Idempotency-Key'],'request-retry');assert.equal(c.path,'/api/private-photo/self');assert.equal(c.options.headers['Content-Type'],'application/octet-stream')}
})
test('oversize file is blocked before authentication or transmission',async()=>{
 const f=fixture();await assert.rejects(f.service.save({id:'request',revision:1,file:new File([new Uint8Array(5_000_001)],'large.png')},new AbortController().signal));assert.equal(f.calls.length,0)
})
test('invalid status response and arbitrary image content type fail closed',async()=>{
 const client={auth:{async getUser(){return{data:{user:{id:'self'}}}},async getSession(){return{data:{session:{user:{id:'self'},access_token:'synthetic'}}}}}}
 for(const value of [{revision:-1,has_photo:true,cleanup_pending:false},{revision:1,has_photo:'yes',cleanup_pending:false}]){
  const s=createPhotoService(client,'self',async()=>new Response(JSON.stringify(value)))
  await assert.rejects(s.load(new AbortController().signal))
 }
 const s=createPhotoService(client,'self',async path=>path.endsWith('/status')?new Response(JSON.stringify(status)):new Response('<svg/>',{headers:{'Content-Type':'image/svg+xml'}}))
 await assert.rejects(s.load(new AbortController().signal))
})
