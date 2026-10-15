import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {runInNewContext} from 'node:vm'
import {renderToStaticMarkup} from 'react-dom/server'
import {createElement} from 'react'
import ts from 'typescript'
import {loadTs} from './load-ts.mjs'
const {ChatError,readPeerDisclosure}=await loadTs('../src/chat/chat-contract.ts')
const {createChatController}=await loadTs('../src/chat/chat-controller.ts')
const {createChatTransport}=await loadTs('../src/chat/chat-transport.ts')
const {demoRevealProgress}=await loadTs('../src/chat/demo/demo-transport.ts')
const cid='00000000-0000-4000-8000-000000000001',expires='2099-01-01T00:00:00Z'
const payload=(level=3,fields=level<2?{}:{first_name:'Demo Test',age:30,...(level>=3?{bio:'A fictional biography.'}:{})})=>({authorized:true,disclosure_enabled:true,policy_version:'automatic-profile-disclosure-v1',unlocked_level:level,fields,photo_access:false})
const tick=()=>new Promise(r=>setImmediate(r))
const defer=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return{promise,resolve,reject}}
const compiled={exports:{}}
const interests=await loadTs('../src/profile/interests.ts'),require=createRequire(import.meta.url)
runInNewContext(ts.transpileModule(await readFile(new URL('../src/chat/PeerDisclosurePanel.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports:compiled.exports,require:name=>name==='../profile/interests'?interests:name.endsWith('.css')?{}:require(name)})
const render=(disclosure,status='ready')=>renderToStaticMarkup(createElement(compiled.exports.PeerDisclosurePanel,{status,disclosure,onRetry(){}}))
function fixture(options={}){
 let value=payload(),failure=null,calls=0,summaryFailure=null,sends=0
 const transport={
  async summary(){if(summaryFailure)throw summaryFailure;return{conversation_id:cid,kind:'temporary',expires_at:expires}},
  async list(){return{messages:[],next_cursor:null}},
  async send(){sends++;return{id:cid,created_at:expires,sender:'self'}},
  async progress(){return demoRevealProgress(12,8)},
  async disclosure(signal){calls++;if(failure)throw failure;return options.read?options.read(signal,calls):readPeerDisclosure(value)},
 }
 const controller=createChatController(transport,()=>cid,options.timeout??1000)
 return{controller,transport,set(v){value=v},deny(e){failure=e},denySummary(e){summaryFailure=e},get calls(){return calls},get sends(){return sends}}
}
for(let level=0;level<=4;level++)test(`peer fields at level ${level} use only the disclosure response`,()=>{
 const html=render(readPeerDisclosure(payload(level)))
 assert.equal(html.includes('Demo Test'),level>=2);assert.equal(html.includes('A fictional biography.'),level>=3)
 if(level===0)assert.match(html,/Anonymous for now/)
 if(level===1)assert.match(html,/No interests shared yet/)
 assert.match(html,/Photos stay locked/);assert.doesNotMatch(html,/<img|<picture|src=|href=|birth_date|email|peer_id/)
})
test('projection strips forbidden columns at every nesting level without keeping the raw payload',()=>{
 const source=payload(4,{first_name:'Demo Test',age:30,bio:'A fictional biography.',birth_date:'hidden',city:'hidden',email:'hidden',user_id:'hidden',photo_url:'hidden',photos:['hidden']})
 const result=readPeerDisclosure({...source,access_token:'hidden',user_id:'hidden',photo_url:'hidden'})
 assert.deepEqual(result,payload(4));assert.doesNotMatch(JSON.stringify(result),/hidden|photo_url|email|birth_date|city|user_id/)
 assert.doesNotMatch(render(result),/>hidden<|="hidden"|<img|src=/)
})
test('parser fails closed for disabled enrollment, bad versions, early fields or invalid photo permissions',()=>{
 for(const v of [null,{}, {...payload(),authorized:false},{...payload(),disclosure_enabled:false},{...payload(),policy_version:'old'},{...payload(),photo_access:true},{...payload(),unlocked_level:5},payload(0,{first_name:'Early'}),payload(1,{age:30}),payload(2,{bio:'Early'}),payload(3,{age:17}),payload(3,{first_name:''}),payload(3,{bio:'x'.repeat(501)})])assert.throws(()=>readPeerDisclosure(v))
})
test('empty and individually absent fields never produce a fabricated identity',()=>{
 const empty=render(readPeerDisclosure(payload(4,{})));assert.match(empty,/No profile details to share yet/);assert.doesNotMatch(empty,/Demo Test|years old/)
 const age=render(readPeerDisclosure(payload(2,{age:30})));assert.match(age,/30/);assert.doesNotMatch(age,/Demo Test/)
 const name=render(readPeerDisclosure(payload(2,{first_name:'Demo Only'})));assert.match(name,/Demo Only/);assert.doesNotMatch(name,/years old/)
})
for(const status of ['idle','loading','unavailable','undisclosed'])test(`${status} never renders previously available personal fields`,()=>{
 const html=render(payload(4),status);assert.doesNotMatch(html,/Demo Test|fictional biography|years old|<img/)
 if(status==='undisclosed')assert.match(html,/keep chatting anonymously/)
 if(status==='unavailable')assert.match(html,/Retry details/)
})
test('profile text is escaped, never rendered as HTML, image or link',()=>{
 const html=render(readPeerDisclosure(payload(3,{first_name:'<b>Demo</b>',age:30,bio:'<img src="hidden" onerror="bad()">'})))
 assert.match(html,/&lt;img/);assert.doesNotMatch(html,/<img|<b>|<a |onerror="bad/)
})
test('high message progress cannot grant fields and 9+1 remains anonymous',async()=>{
 const f=fixture();f.set(payload(0));await f.controller.refresh();await tick()
 assert.equal(f.controller.getSnapshot().progress.unlocked_level,4);assert.deepEqual(f.controller.getSnapshot().disclosure.fields,{})
 f.transport.progress=async()=>demoRevealProgress(9,1);await f.controller.refresh();await tick()
 assert.equal(f.controller.getSnapshot().progress.unlocked_level,0);assert.deepEqual(f.controller.getSnapshot().disclosure.fields,{});f.controller.dispose()
})
for(const label of ['missing','revoked'])test(`${label} enrollment hides details but preserves independently authorized chat`,async()=>{
 const f=fixture();await f.controller.refresh();await tick();f.deny(new ChatError('unavailable'))
 await f.controller.refreshDisclosure();const s=f.controller.getSnapshot()
 assert.equal(s.disclosure,null);assert.equal(s.disclosureStatus,'undisclosed');assert.equal(s.status,'active');assert.equal(s.progress.unlocked_level,4);f.controller.dispose()
})
test('send acknowledgement and manual/focus refresh reload both projections without optimistic disclosure',async()=>{
 const wait=defer(),f=fixture({read:(_s,n)=>n===1?payload(0):wait.promise})
 await f.controller.refresh();await tick();f.controller.setDraft('Hello');await f.controller.send()
 assert.equal(f.sends,1);assert.equal(f.calls,2);assert.equal(f.controller.getSnapshot().disclosure,null)
 wait.resolve(payload(2));await tick();assert.equal(f.controller.getSnapshot().disclosure.fields.first_name,'Demo Test')
 await f.controller.refresh();await tick();assert.equal(f.calls,3);f.controller.dispose()
})
test('ambiguous send retains nonce and no data until retry is acknowledged; pagination does not refetch',async()=>{
 const f=fixture(),nonces=[];let first=true
 f.transport.send=async(_b,nonce)=>{nonces.push(nonce);if(first){first=false;throw new ChatError('network')}return{id:cid,created_at:expires,sender:'self'}}
 await f.controller.refresh();await tick();f.controller.setDraft('Hello');await f.controller.send()
 assert.equal(f.controller.getSnapshot().disclosure,null);assert.equal(f.calls,1)
 await f.controller.send();await tick();assert.deepEqual(nonces,[cid,cid]);assert.equal(f.calls,2)
 await f.controller.loadOlder();assert.equal(f.calls,2);f.controller.dispose()
})
test('offline/server errors remove stale data, do not reveal errors, and permit narrow retry',async()=>{
 const f=fixture();await f.controller.refresh();await tick();f.deny(new Error('private details'))
 await f.controller.refreshDisclosure();assert.equal(f.controller.getSnapshot().disclosure,null);assert.equal(f.controller.getSnapshot().disclosureStatus,'unavailable');assert.equal(f.controller.getSnapshot().status,'active')
 assert.doesNotMatch(JSON.stringify(f.controller.getSnapshot()),/private details/)
 f.deny(null);await f.controller.refreshDisclosure();assert.equal(f.controller.getSnapshot().disclosureStatus,'ready');f.controller.dispose()
})
test('latest request wins even when old disclosure transport ignores cancellation',async()=>{
 const a=defer(),b=defer(),f=fixture({read:(_s,n)=>n===1?a.promise:b.promise})
 await f.controller.refresh();const newer=f.controller.refreshDisclosure();b.resolve(payload(0));await newer
 a.resolve(payload(4));await tick();assert.deepEqual(f.controller.getSnapshot().disclosure.fields,{});f.controller.dispose()
})
test('conversation switching, logout disposal and reconnect cannot restore old personal fields',async()=>{
 const a=defer(),f=fixture({read:()=>a.promise});await f.controller.refresh();f.controller.dispose()
 const other=fixture();other.set(payload(0));await other.controller.refresh();await tick();a.resolve(payload(4));await tick()
 assert.equal(f.controller.getSnapshot().disclosure,null);assert.deepEqual(other.controller.getSnapshot().disclosure.fields,{})
 f.controller.connect();assert.equal(f.controller.getSnapshot().disclosure,null);f.controller.dispose();other.controller.dispose()
})
for(const kind of ['unavailable','expired','session','scheduled'])test(`${kind} access loss clears both projections and cancels stale message work`,async()=>{
 const f=fixture();await f.controller.refresh();await tick();const pending=defer();f.transport.list=async()=>pending.promise
 const refresh=f.controller.refresh();await tick();f.deny(new ChatError(kind));f.denySummary(new ChatError(kind));await f.controller.refreshDisclosure()
 pending.resolve({messages:[{id:cid,body:'Old',created_at:expires,sender:'other'}],next_cursor:null});await refresh;await tick()
 assert.equal(f.controller.getSnapshot().status,kind);assert.equal(f.controller.getSnapshot().disclosure,null);assert.equal(f.controller.getSnapshot().progress,null);assert.deepEqual(f.controller.getSnapshot().messages,[]);f.controller.dispose()
})
test('deadline probe hides personal fields until the server confirms a permanent Connection',async()=>{
 const f=fixture();await f.controller.refresh();await tick();await f.controller.refresh(true)
 assert.equal(f.controller.getSnapshot().disclosure,null);assert.equal(f.controller.getSnapshot().deadlinePending,true)
 f.transport.summary=async()=>({conversation_id:cid,kind:'connection',expires_at:null});await f.controller.refresh();await tick();assert.equal(f.controller.getSnapshot().disclosureStatus,'ready');f.controller.dispose()
})
test('hung disclosure times out, clears personal state and leaves composer usable',async()=>{
 const f=fixture({read:()=>new Promise(()=>{}),timeout:15});await f.controller.refresh();await new Promise(r=>setTimeout(r,40))
 assert.equal(f.controller.getSnapshot().disclosure,null);assert.equal(f.controller.getSnapshot().disclosureStatus,'unavailable');assert.equal(f.controller.getSnapshot().busy,null);assert.equal(f.controller.getSnapshot().status,'active');f.controller.dispose()
})
test('transport uses only exact disclosure RPC, verifies caller twice and drops all extra fields',async()=>{
 const calls=[];let checks=0
 const client={auth:{async getUser(){checks++;return{data:{user:{id:'caller'}},error:null}}},rpc(name,args){calls.push([name,args]);return{async abortSignal(){return{data:{...payload(),email:'hidden'},error:null}}}}}
 const transport=createChatTransport(client,'caller',cid),d=await transport.disclosure(new AbortController().signal)
 assert.deepEqual(calls,[['get_conversation_disclosure',{p_conversation:cid}]]);assert.equal(checks,2);assert.deepEqual(d,payload())
 client.auth.getUser=async()=>({data:{user:null},error:null});await assert.rejects(transport.disclosure(new AbortController().signal),e=>e.kind==='session')
})
for(const [code,kind] of [['42501','unavailable'],['PGRST301','session'],['XX000','network']])test(`disclosure transport sanitizes ${code}`,async()=>{
 const client={auth:{async getUser(){return{data:{user:{id:'caller'}},error:null}}},rpc(){return{async abortSignal(){return{data:null,error:{code,message:'secret'}}}}}}
 await assert.rejects(createChatTransport(client,'caller',cid).disclosure(new AbortController().signal),e=>e.kind===kind&&!e.message.includes('secret'))
})
