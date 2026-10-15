import test from 'node:test'
import assert from 'node:assert/strict'
import {loadTs} from './load-ts.mjs'
const {readPhotoApproval,readPeerGallery,createPeerPhotoTransport}=await loadTs('../src/chat/peer-photo-service.ts')
const cid='00000000-0000-4000-8000-000000000001',version='a'.repeat(64)
test('photo state projects only own approval and reciprocal access',()=>{
 assert.deepEqual(readPhotoApproval({eligible:true,approved:false,access:false,revision:0,version,peer_id:'hidden'}),{eligible:true,approved:false,access:false,revision:0,version})
 for(const v of [null,{}, {eligible:false,approved:true,access:false,revision:1,version},{eligible:true,approved:false,access:true,revision:1,version},{eligible:true,approved:true,access:true,revision:-1,version},{eligible:true,approved:true,access:true,revision:1,version:'bad'}])assert.throws(()=>readPhotoApproval(v))
})
test('gallery projection rejects malformed, duplicate, unordered and unversioned handles',()=>{
 const p={handle:cid,position:1,primary:true}
 assert.deepEqual(readPeerGallery({version,photos:[{...p,owner:'hidden',key:'hidden'}]}),{version,photos:[p]})
 for(const v of [{version,photos:[p,p]},{version,photos:[{...p,position:2}]},{version,photos:[{...p,primary:false}]},{version:'bad',photos:[]},{version,photos:[{...p,handle:'path.jpg'}]}])assert.throws(()=>readPeerGallery(v))
})
function fixture(){
 let denied=false,calls=0,changed=false
 const client={auth:{getUser:async()=>({data:{user:{id:cid}},error:null}),getSession:async()=>({data:{session:{user:{id:cid},access_token:'synthetic'}},error:null})},rpc:()=>({abortSignal:async()=>({data:{eligible:true,approved:true,access:true,revision:1,version}})})}
 const request=async(path,options)=>{
  assert.equal(options.credentials,'omit');assert.equal(options.cache,'no-store');assert.equal(options.headers['X-Conversation'],cid)
  if(denied)return new Response('{}',{status:403})
  if(path.endsWith('peer-gallery'))return Response.json({version:changed&&++calls>1?'b'.repeat(64):version,photos:[{handle:cid,position:1,primary:true}]})
  assert.equal(options.headers['X-Photo-Handle'],cid);return new Response(new Blob(['fake'],{type:'image/jpeg'}),{headers:{'Content-Type':'image/jpeg'}})
 }
 return{client,transport:createPeerPhotoTransport(client,cid,cid,request),deny(){denied=true},change(){changed=true}}
}
test('gallery is all-or-nothing with authorization checks on metadata and each byte request',async()=>{
 const f=fixture(),signal=new AbortController().signal
 assert.equal((await f.transport.gallery(signal)).length,1)
 f.deny();await assert.rejects(f.transport.gallery(signal))
})
test('changed grant version cannot return partly loaded gallery',async()=>{
 const f=fixture();f.change();await assert.rejects(f.transport.gallery(new AbortController().signal))
})
test('logout or pre-aborted request never returns photo data',async()=>{
 const f=fixture();f.client.auth.getUser=async()=>({data:{user:null}})
 await assert.rejects(f.transport.gallery(new AbortController().signal))
 const abort=new AbortController();abort.abort();await assert.rejects(f.transport.state(abort.signal))
})
test('approval request binds the exact observed version; receipt never grants access',async()=>{
 const f=fixture();let called
 f.client.rpc=(name,args)=>({abortSignal:async()=>{called={name,args};return{data:{approved:true,revision:1}}}})
 assert.equal(await f.transport.choose({approve:true,revision:0,id:cid,version},new AbortController().signal),undefined)
 assert.deepEqual(called,{name:'set_conversation_photo_approval',args:{p_conversation:cid,p_approve:true,p_expected_revision:0,p_request_id:cid,p_version:version}})
})
