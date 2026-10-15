import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {runInNewContext} from 'node:vm'
import {renderToStaticMarkup} from 'react-dom/server'
import {createElement} from 'react'
import ts from 'typescript'
import {loadTs} from './load-ts.mjs'

const contract=await loadTs('../src/chat/chat-contract.ts')
const {createChatController}=await loadTs('../src/chat/chat-controller.ts')
const {createChatTransport}=await loadTs('../src/chat/chat-transport.ts')
const {demoRevealProgress,progressExamples}=await loadTs('../src/chat/demo/demo-transport.ts')
const {ChatError,readRevealProgress}=contract
const cid='00000000-0000-4000-8000-000000000001',instant='2099-01-01T00:00:00Z'
const tick=()=>new Promise(r=>setImmediate(r))
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}}
function fixture(options={}){
 let progress=demoRevealProgress(1,1),error=null,summaryError=null,calls=0,sends=0
 const transport={
  async summary(){if(summaryError)throw summaryError;return {conversation_id:cid,kind:'temporary',expires_at:instant}},
  async list(){return {messages:[],next_cursor:null}},
  async send(){sends++;return {id:cid,created_at:instant,sender:'self'}},
  async progress(signal){calls++;if(error)throw error;return options.read?options.read(signal,calls):progress},
 }
 const controller=createChatController(transport,()=>cid,options.timeout??1000)
 return {controller,transport,set(value){progress=value},deny(value){error=value},denySummary(value){summaryError=value},get calls(){return calls},get sends(){return sends}}
}
const require=createRequire(import.meta.url),compiled={exports:{}}
const componentSource=await readFile(new URL('../src/chat/RevealProgressPanel.tsx',import.meta.url),'utf8')
runInNewContext(ts.transpileModule(componentSource,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports:compiled.exports,require})
const render=(progress,status='ready')=>renderToStaticMarkup(createElement(compiled.exports.RevealProgressPanel,{progress,status,onRetry(){}}))

for(const [name,item] of Object.entries(progressExamples))test(`anonymous milestone display: ${name}`,()=>{
 const p=demoRevealProgress(...item.counts),html=render(p)
 const expected=name==='unequal'||name==='level-0'?0:name==='history'?4:Number(name.at(-1))
 assert.equal(p.unlocked_level,expected)
 assert.match(html,new RegExp(`Level ${expected} of 4`))
 assert.match(html,/Together/);assert.match(html,/You/);assert.match(html,/Them/)
 if(expected<4){assert.equal((html.match(/<progress /g)??[]).length,3);assert.match(html,new RegExp(`at least ${(expected+1)*2} each`))}
 else {assert.match(html,/All conversation milestones unlocked/);assert.doesNotMatch(html,/<progress /)}
 assert.match(html,/Shared details appear below\. Photos stay locked/)
})
test('9 + 1 meets total but cannot unlock level 1 or fill the peer contribution bar',()=>{
 const p=readRevealProgress(demoRevealProgress(9,1)),html=render(p)
 assert.equal(p.unlocked_level,0);assert.deepEqual(p.next_level,{level:1,total_remaining:0,self_remaining:0,other_remaining:1})
 assert.match(html,/Them: qualifying messages toward level 1/);assert.match(html,/value="1"/)
 assert.doesNotMatch(html,/Level 1 of 4|All conversation milestones unlocked/)
})
test('versioned parser strips all unapproved fields, identifiers and disclosure data',()=>{
 const p=demoRevealProgress(3,2)
 const safe=readRevealProgress({...p,first_name:'hidden',email:'hidden',peer_id:cid,photos:['hidden'],qualifying_messages:{...p.qualifying_messages,birth_date:'hidden'}})
 assert.deepEqual(safe,p);assert.doesNotMatch(JSON.stringify(safe),/hidden|peer_id|photo|birth_date|email/)
})
test('malformed, unsafe and inconsistent backend progress fails closed',()=>{
 const p=demoRevealProgress(9,1)
 for(const value of [null,{}, {...p,authorized:false},{...p,policy_version:'unknown'}, {...p,unlocked_level:1}, {...p,qualifying_messages:{total:10,self:10,other:1}}, {...p,qualifying_messages:{total:Infinity,self:Infinity,other:0}}, {...p,next_level:null}, {...p,next_level:{...p.next_level,other_remaining:0}}, {...p,milestones:[]}])assert.throws(()=>readRevealProgress(value))
})
test('explicit authorization denial needs no counts and is terminal',()=>{
 assert.throws(()=>readRevealProgress({authorized:false}),e=>e.kind==='unavailable')
})
test('loading and unavailable rendering never fabricate counts or retain ready values',()=>{
 const p=demoRevealProgress(12,8)
 const loading=render(p,'loading'),unavailable=render(p,'unavailable')
 assert.match(loading,/Checking conversation progress/);assert.match(loading,/aria-busy="true"/)
 assert.match(unavailable,/progress is unavailable/);assert.match(unavailable,/Retry progress/)
 for(const html of [loading,unavailable])assert.doesNotMatch(html,/Level 4|<progress |Together|All conversation milestones unlocked/)
})
test('progress starts only after authorized summary and messages, and reads the backend result',async()=>{
 const f=fixture();assert.equal(f.calls,0);assert.equal(f.controller.getSnapshot().progress,null)
 await f.controller.refresh();await tick();assert.equal(f.calls,1);assert.equal(f.controller.getSnapshot().progressStatus,'ready')
 assert.equal(f.controller.getSnapshot().progress.unlocked_level,0);f.controller.dispose()
 const denied=fixture();denied.denySummary(new ChatError('unavailable'));await denied.controller.refresh()
 assert.equal(denied.calls,0);assert.equal(denied.controller.getSnapshot().progress,null)
})
test('successful send refreshes progress without optimistic unlock; pagination does not download progress again',async()=>{
 const next=deferred(),f=fixture({read:(_signal,n)=>n===1?demoRevealProgress(1,1):next.promise})
 await f.controller.refresh();await tick();f.controller.setDraft('Hello');await f.controller.send()
 assert.equal(f.sends,1);assert.equal(f.calls,2);assert.equal(f.controller.getSnapshot().progress,null)
 assert.equal(f.controller.getSnapshot().progressStatus,'loading');next.resolve(demoRevealProgress(3,2));await tick()
 assert.equal(f.controller.getSnapshot().progress.unlocked_level,1)
 await f.controller.loadOlder();assert.equal(f.calls,2);f.controller.dispose()
})
test('failed send cannot grant progress; retry keeps nonce and refreshes only after acknowledgment',async()=>{
 const f=fixture(),nonces=[];let fail=true
 f.transport.send=async(_body,nonce)=>{nonces.push(nonce);if(fail)throw new ChatError('network');return {id:cid,created_at:instant,sender:'self'}}
 await f.controller.refresh();await tick();f.controller.setDraft('Hello');await f.controller.send()
 assert.equal(f.calls,1);assert.equal(f.controller.getSnapshot().progressStatus,'unavailable')
 fail=false;f.set(demoRevealProgress(3,2));await f.controller.send();await tick()
 assert.deepEqual(nonces,[cid,cid]);assert.equal(f.calls,2);assert.equal(f.controller.getSnapshot().progress.unlocked_level,1);f.controller.dispose()
})
test('manual/focus refresh clears previous counts and obtains new authoritative progress',async()=>{
 const later=deferred(),f=fixture({read:(_s,n)=>n===1?demoRevealProgress(3,2):later.promise})
 await f.controller.refresh();await tick();await f.controller.refresh()
 assert.equal(f.controller.getSnapshot().progress,null);assert.equal(f.calls,2)
 later.resolve(demoRevealProgress(6,4));await tick();assert.equal(f.controller.getSnapshot().progress.unlocked_level,2);f.controller.dispose()
})
test('network failure affects only progress; a narrow retry recovers safely',async()=>{
 const f=fixture();await f.controller.refresh();await tick();f.deny(new Error('private SQL details'))
 await f.controller.refreshProgress();assert.equal(f.controller.getSnapshot().status,'active');assert.equal(f.controller.getSnapshot().progressStatus,'unavailable')
 assert.equal(f.controller.getSnapshot().progress,null);assert.doesNotMatch(JSON.stringify(f.controller.getSnapshot()),/private SQL/)
 f.deny(null);await f.controller.refreshProgress();assert.equal(f.controller.getSnapshot().progressStatus,'ready');f.controller.dispose()
})
test('latest progress request wins even when old transport ignores abort',async()=>{
 const a=deferred(),b=deferred(),f=fixture({read:(_signal,n)=>n===1?a.promise:b.promise})
 await f.controller.refresh();const newer=f.controller.refreshProgress();b.resolve(demoRevealProgress(6,4));await newer
 a.resolve(demoRevealProgress(3,2));await tick();assert.equal(f.controller.getSnapshot().progress.unlocked_level,2);f.controller.dispose()
})
test('disposal, conversation switching and StrictMode reconnect discard old progress',async()=>{
 const a=deferred(),f=fixture({read:()=>a.promise});await f.controller.refresh();f.controller.dispose()
 const other=fixture();await other.controller.refresh();await tick();a.resolve(demoRevealProgress(12,8));await tick()
 assert.equal(f.controller.getSnapshot().progress,null);assert.equal(other.controller.getSnapshot().progress.unlocked_level,0)
 f.controller.connect();assert.equal(f.controller.getSnapshot().progress,null);f.controller.dispose();other.controller.dispose()
})
for(const kind of ['unavailable','expired','session'])test(`${kind} progress denial clears conversation and cancels concurrent message work`,async()=>{
 const wait=deferred(),f=fixture();await f.controller.refresh();await tick()
 f.transport.list=async()=>wait.promise
 const refresh=f.controller.refresh();await tick();f.deny(new ChatError(kind));await f.controller.refreshProgress()
 wait.resolve({messages:[{id:cid,body:'must not reappear',sender:'self',created_at:instant}],next_cursor:null});await refresh;await tick()
 assert.equal(f.controller.getSnapshot().status,kind);assert.equal(f.controller.getSnapshot().progress,null);assert.equal(f.controller.getSnapshot().messages.length,0);assert.equal(f.controller.getSnapshot().busy,null)
})
test('deadline probe hides and clears counts until server confirms a permanent Connection',async()=>{
 const f=fixture();await f.controller.refresh();await tick();await f.controller.refresh(true)
 assert.equal(f.controller.getSnapshot().deadlinePending,true);assert.equal(f.controller.getSnapshot().progress,null)
 f.transport.summary=async()=>({conversation_id:cid,kind:'connection',expires_at:null});await f.controller.refresh();await tick()
 assert.equal(f.controller.getSnapshot().progressStatus,'ready');f.controller.dispose()
})
test('hanging progress request times out without disabling the composer or granting an unlock',async()=>{
 const f=fixture({read:()=>new Promise(()=>{}),timeout:15});await f.controller.refresh();await new Promise(r=>setTimeout(r,40))
 assert.equal(f.controller.getSnapshot().status,'active');assert.equal(f.controller.getSnapshot().busy,null);assert.equal(f.controller.getSnapshot().progressStatus,'unavailable');f.controller.dispose()
})
test('authenticated transport uses the exact progress RPC signature and verifies identity twice',async()=>{
 const calls=[];let checks=0
 const client={auth:{async getUser(){checks++;return {data:{user:{id:'current'}},error:null}}},rpc(name,args){calls.push([name,args]);return {async abortSignal(){return {data:demoRevealProgress(9,1),error:null}}}}}
 const t=createChatTransport(client,'current',cid),p=await t.progress(new AbortController().signal)
 assert.deepEqual(calls,[['get_conversation_reveal_progress',{p_conversation:cid}]]);assert.equal(checks,2);assert.equal(p.unlocked_level,0)
 client.auth.getUser=async()=>({data:{user:{id:'different'}},error:null});await assert.rejects(t.progress(new AbortController().signal),e=>e.kind==='session')
})
test('progress RPC denies unauthorized and signed-out callers without exposing sensitive errors',async()=>{
 for(const [code,kind] of [['42501','unavailable'],['PGRST301','session']]){
  const client={auth:{async getUser(){return {data:{user:{id:'current'}},error:null}}},rpc(){return {async abortSignal(){return {data:null,error:{code,message:'private user details'}}}}}}
  await assert.rejects(createChatTransport(client,'current',cid).progress(new AbortController().signal),e=>e.kind===kind&&!e.message.includes('private'))
 }
})
test('progress stays outside the scrolling message list, is authorized-only, and has mobile/reduced-motion styles',async()=>{
 const window=await readFile(new URL('../src/chat/ChatWindow.tsx',import.meta.url),'utf8'),css=await readFile(new URL('../src/chat/chat.css',import.meta.url),'utf8')
 assert.match(window,/active && !state\.deadlinePending && <RevealProgressPanel/)
 assert.match(window,/window\.addEventListener\('focus', focus\)/)
 assert.match(window,/document\.addEventListener\('visibilitychange', focus\)/)
 assert.ok(window.indexOf('<RevealProgressPanel')<window.indexOf('className="chat-messages"'))
 assert.match(css,/grid-template-columns: repeat\(3,minmax\(0,1fr\)\)/);assert.match(css,/max-width: 540px/);assert.match(css,/prefers-reduced-motion/)
 assert.doesNotMatch(componentSource,/first_name|birth_date|peer_id|<img|photo_access|dangerouslySetInnerHTML/)
})
