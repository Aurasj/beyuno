import test from 'node:test'
import assert from 'node:assert/strict'
import {loadTs} from './load-ts.mjs'
import {createIngressHandler} from '../scripts/photo-ingress/handler.mjs'
import {ingressFixture,user,session,id} from './fixtures/photo-ingress-fakes.mjs'
const {createPhotoService}=await loadTs('../src/profile/photo-service.ts')
const {createEncryptedUpload}=await loadTs('../src/profile/photo-ingress-client.ts')
const token=s=>'e30.'+Buffer.from(JSON.stringify({sub:user,session_id:s,role:'authenticated'})).toString('base64url')+'.signature'
class Memory{
  values=new Map()
  getItem(k){return this.values.get(k)??null}
  setItem(k,v){this.values.set(k,v)}
  removeItem(k){this.values.delete(k)}
}
function fixture(t){
  const f=ingressFixture({processor:async()=>Buffer.from('normalized JPEG fixture')});t.after(()=>f.keys.destroy())
  let sid=session,identity=user,after=async()=>{}
  const auth=f.deps.authenticate;f.deps.authenticate=t=>t===token(sid)?auth('valid'):null
  const photo=f.deps.journal.photo
  f.deps.journal.photo=async(...args)=>{const r=await photo(...args);if(args[3]==='photo_apply')f.photoOps.get(id).result.photos=[{slot:1,position:1,primary:true}];return r}
  const handler=createIngressHandler(f.create()),calls=[],storage=new Memory()
  const client={auth:{getSession:async()=>({data:{session:{user:{id:identity},access_token:token(sid)}}}),getUser:async()=>({data:{user:{id:identity}}})}}
  const request=async(path,o)=>{
    const original=o.body,c={path,method:o.method,bytes:original instanceof Uint8Array?original.byteLength:0};calls.push(c)
    const response=await handler(new Request('https://beyuno.example.invalid'+path,{...o,headers:{...o.headers,Origin:'https://beyuno.example.invalid'}}))
    await after(c,response);return response
  }
  const service=()=>createPhotoService(client,user,request,{encrypted:true,storage})
  return {f,calls,storage,client,request,service,upload:()=>createEncryptedUpload(client,user,request,storage),
    after(fn){after=fn},newSession(){sid='00000000-0000-4000-8000-000000000099'},switchAccount(){identity=id}}
}
const signal=()=>new AbortController().signal,file=(size=10)=>new File([new Uint8Array(size)],'fictional.png'),spec={id,revision:0,action:'add',slot:1}
test('production gallery add supports exact 5 MB in two chunks with confirmed progress and no persisted bytes/tokens',async t=>{
  const f=fixture(t),progress=[]
  await f.service().change({...spec,file:file(5_000_000)},signal(),p=>progress.push(p))
  assert.deepEqual(f.calls.filter(c=>c.bytes).map(c=>c.bytes),[2_500_000,2_500_000])
  assert.equal(f.f.events.filter(e=>e==='put').length,2);assert.equal(f.storage.values.size,0)
  assert.ok(progress.some(p=>p.confirmed===2_500_000));assert.equal(progress.at(-1).confirmed,5_000_000)
  assert.equal(f.f.processed.size,1);assert.equal(f.f.objects.size,0)
})
test('lost chunk acknowledgment survives service recreation and never causes another provider PUT for that chunk',async t=>{
  const f=fixture(t);let lost=true
  f.after(async c=>{if(c.path.endsWith('/chunks/0')&&lost){lost=false;throw Error('offline')}})
  const original=file(5_000_000)
  await assert.rejects(f.service().change({...spec,file:original},signal()))
  const record=[...f.storage.values.values()][0]
  assert.doesNotMatch(record,/signature|normalized|filename|\.bin|access_token/)
  assert.equal((await f.service().inspectUpload(signal())).needsFile,true)
  await f.service().resumeUpload(original,signal())
  assert.equal(f.f.events.filter(e=>e==='put').length,2);assert.equal(f.f.events.filter(e=>e==='photo_apply').length,1)
  assert.equal(f.storage.values.size,0)
})
test('a lost reservation acknowledgment is recovered with the same UUID; a different original cannot replace it',async t=>{
  const f=fixture(t);let lost=true
  f.after(async c=>{if(c.path.endsWith('/reserve')&&lost){lost=false;throw Error('network')}})
  await assert.rejects(f.service().change({...spec,file:file()},signal()))
  assert.equal(f.f.objects.size,0);assert.equal((await f.service().inspectUpload(signal())).id,id)
  const count=f.calls.length
  await assert.rejects(f.service().resumeUpload(new File(['different'],'other.jpg'),signal()),/same original/)
  assert.equal(f.calls.length,count)
  await f.service().resumeUpload(file(),signal());assert.equal(f.f.rows.size,1)
})
test('stopping the request does not claim cancellation; status recovers an already committed exact receipt',async t=>{
  const f=fixture(t),c=new AbortController()
  f.after(async call=>{if(call.path.endsWith('/complete'))c.abort()})
  await assert.rejects(f.service().change({...spec,file:file()},c.signal))
  assert.equal(f.f.rows.get(id).state,'committed');assert.equal(f.storage.values.size,1)
  f.after(async()=>{});await f.service().resumeUpload(undefined,signal())
  assert.equal(f.f.events.filter(e=>e==='photo_apply').length,1);assert.equal(f.storage.values.size,0)
})
test('explicit cancellation cleans a confirmed chunk but never reports physical erasure',async t=>{
  const f=fixture(t);let lost=true
  f.after(async c=>{if(c.path.endsWith('/chunks/0')&&lost){lost=false;throw Error('offline')}})
  await assert.rejects(f.service().change({...spec,file:file()},signal()))
  await f.service().cancelUpload(signal())
  assert.equal(f.storage.values.size,0);assert.equal(f.f.rows.get(id).state,'cancelled');assert.equal(f.f.objects.size,0)
})
test('cleanup debt keeps upload metadata and prevents fresh operations even after the photo committed',async t=>{
  const f=fixture(t);f.f.failCleanup()
  await f.service().change({...spec,file:file()},signal())
  const state=await f.service().inspectUpload(signal());assert.equal(state.state,'committed');assert.equal(state.cleanup,'uncertain')
  const count=f.calls.length
  await assert.rejects(f.service().change({...spec,id:session,file:file()},signal()))
  assert.equal(f.calls.length,count);await assert.rejects(f.service().cancelUpload(signal()))
  assert.equal(f.storage.values.size,1)
})
test('new verified session discards only local retry authority; it never mutates the old reservation',async t=>{
  const f=fixture(t);f.after(async c=>{if(c.path.endsWith('/reserve'))throw Error('offline')})
  await assert.rejects(f.service().change({...spec,file:file()},signal()))
  const count=f.calls.length;f.newSession()
  assert.equal(await f.service().inspectUpload(signal()),null)
  assert.equal(f.calls.length,count);assert.equal(f.f.rows.get(id).state,'uploading');assert.equal(f.storage.values.size,0)
})
test('account switches and unavailable metadata storage stop before upload dispatch',async t=>{
  const f=fixture(t);f.switchAccount();await assert.rejects(f.service().change({...spec,file:file()},signal()));assert.equal(f.calls.length,0)
  const g=fixture(t);g.storage.setItem=()=>{throw Error('storage denied')}
  await assert.rejects(g.service().change({...spec,file:file()},signal()));assert.equal(g.calls.length,0)
})
test('oversize input, bad slot and malformed operation UUID never dispatch or persist a reservation',async t=>{
  const f=fixture(t)
  for(const op of [{...spec,file:file(5_000_001)},{...spec,slot:4,file:file()},{...spec,id:'bad',file:file()}])await assert.rejects(f.service().change(op,signal()))
  assert.equal(f.calls.length,0);assert.equal(f.storage.values.size,0)
})
test('Stop waiting interrupts pending Auth verification without a later reservation dispatch',async t=>{
  const f=fixture(t),c=new AbortController();let finish,entered
  const reached=new Promise(r=>{entered=r})
  f.client.auth.getUser=()=>{entered();return new Promise(r=>{finish=r})}
  const operation=f.service().change({...spec,file:file()},c.signal)
  await reached;c.abort();await assert.rejects(operation)
  finish({data:{user:{id:user}}});await Promise.resolve()
  assert.equal(f.calls.length,0);assert.equal(f.storage.values.size,0)
})
