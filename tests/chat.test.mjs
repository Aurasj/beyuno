import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {loadTs} from './load-ts.mjs'
const contract=await loadTs('../src/chat/chat-contract.ts'),{createChatController}=await loadTs('../src/chat/chat-controller.ts')
const {createChatTransport}=await loadTs('../src/chat/chat-transport.ts'),{demoEnabled,demoExpiration}=await loadTs('../src/chat/demo/demo-transport.ts')
const {ChatError}=contract,id=randomUUID(),instant='2027-03-28T17:00:00.000Z'
const msg=(n,sender='self')=>({id:`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,body:`Synthetic ${n}`,created_at:instant,sender})
function fixture(options={}) {
 let rows=options.rows??[msg(1,'other'),msg(2)],fail=options.fail??null,kind=options.kind??'temporary',calls=[]
 const transport={
  async summary(signal){calls.push(['summary',signal]);if(options.wait)await options.wait;if(fail)throw fail;return{conversation_id:id,kind,expires_at:kind==='temporary'?instant:null}},
  async list(cursor,limit,signal){calls.push(['list',cursor,limit,signal]);if(fail)throw fail;const end=cursor===null?rows.length:rows.findIndex(m=>m.id===cursor),start=Math.max(0,end-limit);return{messages:rows.slice(start,end),next_cursor:start?rows[start].id:null}},
  async send(body,nonce,signal){calls.push(['send',body,nonce,signal]);if(options.sendError)throw options.sendError;const m=msg(rows.length+1);rows=[...rows,{...m,body}];return{id:m.id,created_at:m.created_at,sender:'self'}},
 }
 const controller=createChatController(transport,()=>randomUUID())
 return {controller,calls,transport,fail(value){fail=value},kind(value){kind=value}}
}
test('text validation mirrors code-point/UTF8 limits, Unicode whitespace and control rejection',()=>{
 for(const body of ['', ' \n\t', '\u00a0\u200b\ufeff','x'.repeat(4001),'😀'.repeat(4001),'bad\u0001'])assert.ok(contract.messageValidation(body))
 for(const body of ['😀'.repeat(4000),'Hello\nworld\t!',"<script>text only</script>"])assert.equal(contract.messageValidation(body),null)
})
test('Enter sends; Shift/IME/composition/control key combinations preserve text editing',()=>{
 assert.equal(contract.shouldSendOnEnter({key:'Enter',shiftKey:false}),true)
 for(const extra of [{shiftKey:true},{isComposing:true},{keyCode:229},{ctrlKey:true},{altKey:true},{metaKey:true}])assert.equal(contract.shouldSendOnEnter({key:'Enter',shiftKey:false,...extra}),false)
})
test('page decoding whitelists anonymous fields and rejects invalid, oversized, duplicate or foreign cursors',()=>{
 const p=contract.readPage({messages:[{...msg(1,'other'),email:'hidden',sender_id:'hidden'}],next_cursor:null},30)
 assert.deepEqual(Object.keys(p.messages[0]).sort(),['body','created_at','id','sender'])
 for(const value of [{messages:[msg(1),msg(1)],next_cursor:null},{messages:[{...msg(1),sender:'uuid'}],next_cursor:null},{messages:[msg(1)],next_cursor:msg(2).id},{messages:Array.from({length:31},(_,i)=>msg(i+1)),next_cursor:null}])assert.throws(()=>contract.readPage(value,30))
})
test('summary decoding accepts actual fixed/legacy instants and permanent null deadlines only',()=>{
 for(const expires_at of [instant,'2027-10-31T18:03:00.000Z'])assert.equal(contract.readConversation({conversation_id:id,kind:'temporary',expires_at},id).expires_at,expires_at)
 assert.equal(contract.readConversation({conversation_id:id,kind:'connection',expires_at:null,connection_id:'not exposed'},id).kind,'connection')
 for(const x of [{conversation_id:randomUUID(),kind:'temporary',expires_at:instant},{conversation_id:id,kind:'unknown',expires_at:null},{conversation_id:id,kind:'temporary',expires_at:null}])assert.throws(()=>contract.readConversation(x,id))
})
test('countdown is advisory, uses actual daily/legacy deadline and never invents tomorrow 20:00',()=>{
 assert.equal(contract.countdown(instant,Date.parse(instant)-60000),'0h 1m remaining')
 assert.equal(contract.countdown(instant,Date.parse(instant)),'Checking availability')
 assert.equal(contract.countdown(null,Date.now()),'Permanent connection')
})
test('controller without discovery has accurate no-conversation state and makes no request',async()=>{
 const c=createChatController(null);await c.refresh();assert.equal(c.getSnapshot().status,'none');assert.deepEqual(c.getSnapshot().messages,[])
})
test('initial bounded newest page and older pages maintain authoritative same-time order without gaps',async()=>{
 const f=fixture({rows:Array.from({length:66},(_,i)=>msg(i+1,i%2?'self':'other'))});await f.controller.refresh()
 assert.deepEqual(f.controller.getSnapshot().messages.map(m=>m.body),Array.from({length:30},(_,i)=>`Synthetic ${i+37}`))
 await f.controller.loadOlder();await f.controller.loadOlder()
 assert.deepEqual(f.controller.getSnapshot().messages.map(m=>m.body),Array.from({length:66},(_,i)=>`Synthetic ${i+1}`))
 assert.equal(f.controller.getSnapshot().older,null);assert.equal(f.controller.getSnapshot().change,'prepend')
})
test('refresh overlaps merge by ID in server order; no timestamp sorting or duplicate insertion',async()=>{
 const f=fixture();await f.controller.refresh();await f.controller.refresh();assert.equal(f.controller.getSnapshot().messages.length,2)
 f.controller.setDraft('Synthetic new send');await f.controller.send()
 assert.deepEqual(f.controller.getSnapshot().messages.map(m=>m.id),[msg(1).id,msg(2).id,msg(3).id]);assert.equal(f.controller.getSnapshot().draft,'');assert.equal(f.controller.getSnapshot().change,'sent')
})
test('manual history is capped and no unbounded automatic download occurs',async()=>{
 const f=fixture({rows:Array.from({length:330},(_,i)=>msg(i+1))});await f.controller.refresh()
 assert.equal(f.calls.filter(x=>x[0]==='list').length,1)
 for(let i=0;i<15;i++)await f.controller.loadOlder()
 assert.equal(f.controller.getSnapshot().messages.length,300)
 assert.equal(f.calls.filter(x=>x[0]==='list').length,10)
 await f.controller.refresh();assert.equal(f.controller.getSnapshot().messages.length,30)
})
test('ambiguous send retries exact body and stable nonce; no speculative delivered bubble',async()=>{
 const f=fixture({sendError:new ChatError('network')});await f.controller.refresh();f.controller.setDraft('Synthetic intended message')
 await f.controller.send();const first=f.calls.find(x=>x[0]==='send');f.controller.setDraft('Attempted edit')
 await f.controller.send();const second=f.calls.filter(x=>x[0]==='send')[1]
 assert.equal(first[1],second[1]);assert.equal(first[2],second[2]);assert.equal(f.controller.getSnapshot().messages.length,2)
 assert.equal(f.controller.getSnapshot().draft,'Synthetic intended message');assert.match(f.controller.getSnapshot().notice,/not be confirmed/)
})
test('distinct acknowledged sends use new nonces and canonical messages only',async()=>{
 const f=fixture();await f.controller.refresh()
 for(const body of ['Synthetic first','Synthetic second']){f.controller.setDraft(body);await f.controller.send()}
 const keys=f.calls.filter(x=>x[0]==='send').map(x=>x[2]);assert.equal(new Set(keys).size,2)
 assert.equal(f.controller.getSnapshot().messages.length,4)
})
test('conflicting nonce never auto-substitutes a new request key',async()=>{
 const f=fixture({sendError:new ChatError('invalid')});await f.controller.refresh();f.controller.setDraft('Synthetic conflict');await f.controller.send();await f.controller.send()
 assert.equal(f.calls.filter(x=>x[0]==='send').length,1);assert.equal(f.controller.getSnapshot().retryBlocked,true)
})
test('network load failure is recoverable without raw sensitive errors',async()=>{
 const f=fixture({fail:new Error('private secret raw database error')});await f.controller.refresh()
 assert.equal(f.controller.getSnapshot().status,'error');assert.doesNotMatch(f.controller.getSnapshot().notice,/secret|database/)
 f.fail(null);await f.controller.refresh();assert.equal(f.controller.getSnapshot().status,'active')
})
for(const status of ['scheduled','expired','unavailable','session'])test(`${status} clears message bodies, drafts, retries and disables further operations`,async()=>{
 const f=fixture();await f.controller.refresh();f.controller.setDraft('Synthetic draft');f.fail(new ChatError(status));await f.controller.refresh()
 const s=f.controller.getSnapshot();assert.equal(s.status,status);assert.equal(s.messages.length,0);assert.equal(s.draft,'');assert.equal(s.retry,null)
 const calls=f.calls.length;await f.controller.send();await f.controller.loadOlder();await f.controller.refresh();assert.equal(f.calls.length,calls)
})
test('deadline probe does not grant access from client clock and handles permanent conversion',async()=>{
 const f=fixture();await f.controller.refresh();await f.controller.refresh(true);assert.equal(f.controller.getSnapshot().deadlinePending,true)
 f.controller.setDraft('Cannot send');await f.controller.send();assert.equal(f.calls.filter(x=>x[0]==='send').length,0)
 f.kind('connection');await f.controller.refresh();assert.equal(f.controller.getSnapshot().conversation.expires_at,null);assert.equal(f.controller.getSnapshot().deadlinePending,false)
})
test('overlapping focus/manual requests coalesce while pending',async()=>{
 let done;const f=fixture({wait:new Promise(r=>{done=r})});const a=f.controller.refresh(),b=f.controller.refresh();assert.equal(f.calls.length,1);done();await Promise.all([a,b]);assert.equal(f.calls.filter(x=>x[0]==='list').length,1)
})
test('disposal aborts in-flight load and stale conversation/account responses never populate new controller',async()=>{
 let done;const f=fixture({wait:new Promise(r=>{done=r})});const load=f.controller.refresh();f.controller.dispose();done();await load
 assert.equal(f.controller.getSnapshot().messages.length,0);assert.equal(f.calls[0][1].aborted,true)
 const other=fixture({rows:[msg(9)]});await other.controller.refresh();assert.deepEqual(other.controller.getSnapshot().messages.map(m=>m.id),[msg(9).id])
})
test('StrictMode cleanup/reconnect starts clean and ignores previous aborted work',async()=>{
 const f=fixture();await f.controller.refresh();f.controller.setDraft('Synthetic old draft');f.controller.dispose();f.controller.connect();assert.equal(f.controller.getSnapshot().draft,'');await f.controller.refresh();assert.equal(f.controller.getSnapshot().status,'active')
})
test('request budget frees a hanging load and discards late uncancellable transport work',async()=>{
 let done;const f=fixture({wait:new Promise(r=>{done=r})}),c=createChatController(f.transport,()=>randomUUID(),10)
 await c.refresh();assert.equal(c.getSnapshot().status,'error');assert.equal(c.getSnapshot().busy,null)
 done();await new Promise(r=>setImmediate(r));assert.equal(c.getSnapshot().messages.length,0);assert.equal(f.calls.filter(x=>x[0]==='list').length,0)
 c.dispose()
})
function client(options={}) {
 const calls=[],user={id:'current'},data={get_conversation_summary:{conversation_id:id,kind:'temporary',expires_at:instant},list_messages:{messages:[msg(1,'other')],next_cursor:null},send_message:{id:msg(2).id,created_at:instant,sender:'self'}}
 return {calls,user,auth:{async getUser(){if(options.switchAfter&&calls.length)user.id='different';return{data:{user},error:options.authError??null}}},rpc(name,args){calls.push([name,args]);return{async abortSignal(){return{data:data[name],error:options.error??null}}}}}
}
test('real transport uses only exact authenticated summary/list/send RPCs, no sender ID or private table requests',async()=>{
 const c=client(),t=createChatTransport(c,'current',id),signal=new AbortController().signal
 await t.summary(signal);await t.list(null,30,signal);await t.send('Synthetic body',msg(4).id,signal)
 assert.deepEqual(c.calls.map(x=>x[0]),['get_conversation_summary','list_messages','send_message'])
 assert.deepEqual(c.calls[1][1],{p_conversation:id,p_cursor:null,p_limit:30,p_direction:'older'})
 assert.deepEqual(c.calls[2][1],{p_conversation:id,p_body:'Synthetic body',p_request_id:msg(4).id})
})
test('real transport verifies identity before and after RPC; mismatched account invalidates data',async()=>{
 const c=client({switchAfter:true}),t=createChatTransport(c,'current',id)
 await assert.rejects(t.list(null,30,new AbortController().signal),e=>e.kind==='session')
 const d=client();d.user.id='different';await assert.rejects(createChatTransport(d,'current',id).summary(new AbortController().signal),e=>e.kind==='session');assert.equal(d.calls.length,0)
})
test('opaque conversation UUIDs canonicalize case before summary validation',async()=>{
 const c=client(),t=createChatTransport(c,'current',id.toUpperCase())
 assert.equal((await t.summary(new AbortController().signal)).conversation_id,id)
 assert.equal(c.calls[0][1].p_conversation,id)
})
for(const [code,kind] of [['42501','unavailable'],['PGRST301','session'],['22023','invalid'],['XX000','network']])test(`transport sanitizes ${code} into ${kind}`,async()=>{
 const c=client({error:{code,message:'hidden peer details and SQL'}})
 await assert.rejects(createChatTransport(c,'current',id).list(null,30,new AbortController().signal),e=>e.kind===kind&&!e.message.includes('hidden'))
})
test('dev demo requires development build, loopback host and explicit activation',()=>{
 assert.equal(demoEnabled(true,'127.0.0.1','1'),true)
 for(const [dev,host,activation] of [[false,'127.0.0.1','1'],[true,'cloud.invalid','1'],[true,'localhost',null],[true,'localhost','true']])assert.equal(demoEnabled(dev,host,activation),false)
})
test('mock server deadline follows next Bucharest calendar day 20:00 across DST; real UI receives metadata',()=>{
 assert.equal(demoExpiration(Date.parse('2027-03-27T18:03:00Z')),'2027-03-28T17:00:00.000Z')
 assert.equal(demoExpiration(Date.parse('2027-10-30T17:03:00Z')),'2027-10-31T18:00:00.000Z')
})
test('routes remain centrally protected and demo lazy import lives only in DEV branch',async()=>{
 const route=await readFile(new URL('../src/app/router.tsx',import.meta.url),'utf8')
 assert.match(route,/import\.meta\.env\.DEV \? \[\{ path: '\/__dev\/chat'/)
 assert.match(route,/ProtectedRoute destination="\/app\/today" layout="chat"/)
 assert.match(route,/path: '\/app\/chat\/:conversationId'/)
})
test('chat style has mobile/dynamic viewport, wrap, keyboard safe area and reduced-motion guards',async()=>{
 const css=await readFile(new URL('../src/chat/chat.css',import.meta.url),'utf8')
 for(const pattern of [/100dvh/,/max-width: 540px/,/overflow-wrap: anywhere/,/safe-area-inset-bottom/,/prefers-reduced-motion/,/focus-visible/])assert.match(css,pattern)
})
test('chat login return paths accept only internal UUID routes and never override onboarding',async()=>{
 const paths=await loadTs('../src/auth/return-path.ts')
 assert.equal(paths.safeReturnPath('/app/chat'),'/app/chat')
 assert.equal(paths.safeReturnPath('/app/chat/'+id),'/app/chat/'+id)
 for(const p of ['//cloud.invalid/app/chat','/app/chat/not-a-conversation','/app/chat/'+id+'?token=secret','/app/chat/'+id+'/extra','/__dev/chat?demo=1'])assert.equal(paths.safeReturnPath(p),null)
 assert.equal(paths.destinationWithReturnPath('/onboarding','/app/chat/'+id),'/onboarding')
})
