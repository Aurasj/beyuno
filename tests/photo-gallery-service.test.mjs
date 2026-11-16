import test from 'node:test'
import assert from 'node:assert/strict'
import {loadTs} from './load-ts.mjs'
import {parseGalleryAcceptance} from '../scripts/private-photo/gallery-acceptance.mjs'
const {createPhotoService,readGallery}=await loadTs('../src/profile/photo-service.ts')
const photo=(slot,position=slot,primary=slot===1)=>({slot,position,primary})
const gallery=(photos=[])=>({revision:5,photos,cleanup_pending:false})
const signal=()=>new AbortController().signal
test('owner command denies implicit runs, arbitrary accounts and remote endpoints',()=>{
 assert.doesNotThrow(()=>parseGalleryAcceptance(['--local-synthetic-private-gallery','acceptance']))
 for(const args of [[],['acceptance'],['--local-synthetic-private-gallery','acceptance','account'],['--url','https://example.invalid']])assert.throws(()=>parseGalleryAcceptance(args))
})
test('gallery parser accepts zero through three; strips unknown data',()=>{
 for(let n=0;n<=3;n++){
  const g=gallery(Array.from({length:n},(_,i)=>({...photo(i+1),key:'hidden',owner:'hidden'})))
  const parsed=readGallery({...g,url:'hidden'});assert.equal(parsed.photos.length,n)
  assert.equal(JSON.stringify(parsed).includes('hidden'),false)
 }
})
test('gallery parser denies ambiguous primary, duplicates, fourth slots and order holes',()=>{
 const invalid=[gallery([photo(1,1,false)]),gallery([photo(1),photo(2,2,true)]),gallery([photo(1),photo(1,2,false)]),gallery([photo(4,1,true)]),gallery([photo(1,2)]),gallery([photo(1),photo(2),photo(3),photo(4)])]
 for(const g of invalid)assert.throws(()=>readGallery(g))
})
function fixture(){
 let value=gallery([photo(1),photo(2),photo(3)]),reads=0,changed=false,failSlot=0,id='self',wait
 const calls=[]
 const client={auth:{getUser:async()=>({data:{user:{id}}}),getSession:async()=>({data:{session:{user:{id},access_token:'synthetic'}}})}}
 const service=createPhotoService(client,'self',async(path,options)=>{
  calls.push({path,options});await wait
  if(options.method)return new Response(JSON.stringify(value))
  if(path.endsWith('gallery')){reads++;return new Response(JSON.stringify({...value,revision:value.revision+(changed&&reads%2===0?1:0)}))}
  if(Number(options.headers['X-Photo-Slot'])===failSlot)return new Response('private error',{status:403})
  return new Response('synthetic',{headers:{'Content-Type':'image/jpeg'}})
 })
 return {service,calls,set(v){value=v},change(){changed=true},deny(slot){failSlot=slot},account(){id='other'},wait(p){wait=p}}
}
test('owner gallery uses sequential slot headers, exact paths and final revision check',async()=>{
 const f=fixture(),result=await f.service.gallery(signal())
 assert.equal(result.blobs.length,3)
 assert.deepEqual(f.calls.map(c=>c.path),['/api/private-photo/gallery','/api/private-photo/self','/api/private-photo/self','/api/private-photo/self','/api/private-photo/gallery'])
 assert.deepEqual(f.calls.slice(1,4).map(c=>c.options.headers['X-Photo-Slot']),['1','2','3'])
 for(const c of f.calls){assert.equal(c.options.cache,'no-store');assert.equal(c.options.credentials,'omit');assert.equal(c.options.headers.Authorization,'Bearer synthetic')}
})
test('mid-load revision change or one denied image returns no partial gallery',async()=>{
 for(const change of [f=>f.change(),f=>f.deny(2)]){const f=fixture();change(f);await assert.rejects(f.service.gallery(signal()))}
})
test('intentional photo-disabled response is identified without exposing backend details',async()=>{
 const client={auth:{async getUser(){return{data:{user:{id:'self'}}}},async getSession(){return{data:{session:{user:{id:'self'},access_token:'synthetic'}}}}}}
 const disabled=createPhotoService(client,'self',async()=>new Response(JSON.stringify({code:'PHOTO_EDGE_DISABLED',business_dispatch:'not_reached',physical_erasure_verified:false}),{status:503,headers:{'Content-Type':'application/json'}}))
 await assert.rejects(disabled.gallery(signal()),error=>error.message==='PHOTO_FEATURE_UNAVAILABLE')
 const unrelated=createPhotoService(client,'self',async()=>new Response(JSON.stringify({code:'DATABASE_ERROR',detail:'private'}),{status:503,headers:{'Content-Type':'application/json'}}))
 await assert.rejects(unrelated.gallery(signal()),error=>error.message==='Photo unavailable.')
})
test('account switch and stale canceled responses fail closed',async()=>{
 for(const action of ['account','cancel']){
  const f=fixture(),c=new AbortController();let release;f.wait(new Promise(r=>{release=r}))
  const promise=f.service.gallery(c.signal);await new Promise(r=>setImmediate(r))
  if(action==='account')f.account();else c.abort();release();await assert.rejects(promise)
 }
})
test('all five actions bind slot/order, revision and stable idempotency without ownership claims',async()=>{
 const f=fixture(),file=new File(['synthetic'],'not-a-path.png')
 for(const action of ['add','replace','remove','primary','reorder'])await f.service.change({id:'synthetic-request',revision:5,action,slot:2,order:[3,1,2],file},signal())
 assert.deepEqual(f.calls.map(c=>c.options.method),['POST','PUT','DELETE','PATCH','PATCH'])
 for(const c of f.calls){assert.equal(c.path,'/api/private-photo/self');assert.equal(c.options.headers['If-Match'],'5');assert.equal(c.options.headers['Idempotency-Key'],'synthetic-request')}
 assert.deepEqual(JSON.parse(f.calls[3].options.body),{action:'primary',slot:2})
 assert.deepEqual(JSON.parse(f.calls[4].options.body),{action:'reorder',order:[3,1,2]})
})
test('oversize or absent binary uploads never transmit',async()=>{
 const f=fixture()
 for(const file of [undefined,new File([new Uint8Array(5_000_001)],'oversize.png')])await assert.rejects(f.service.change({id:'synthetic-request',revision:5,action:'add',slot:1,file},signal()))
 assert.equal(f.calls.length,0)
})
