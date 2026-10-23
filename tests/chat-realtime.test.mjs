// Focused offline fakes only: no Docker, SQL, Auth HTTP or browser services.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {loadTs} from './load-ts.mjs'
const {watchChat,startChatUpdates}=await loadTs('../src/chat/chat-realtime.ts')
const {createChatController}=await loadTs('../src/chat/chat-controller.ts')
const {createChatTransport}=await loadTs('../src/chat/chat-transport.ts')
const {readPage,ChatError}=await loadTs('../src/chat/chat-contract.ts')
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const cid=id(1),uid=id(2),sid=id(3),instant='2099-01-01T00:00:00Z'
const message=n=>({id:id(100+n),body:`Fictional ${n}`,created_at:instant,sender:'other'})
const tick=()=>new Promise(r=>setImmediate(r))
function realtimeClient({user=uid,claims={sub:uid,session_id:sid},wait=null}={}) {
 const calls=[],handlers={}
 const channel={on(kind,filter,callback){calls.push(['on',kind,filter]);handlers.event=callback;return this},subscribe(callback){handlers.status=callback;return this}}
 return {calls,handlers,client:{auth:{async getUser(){if(wait)await wait;return{data:{user:{id:user}},error:null}},async getSession(){return{data:{session:{user:{id:user},access_token:'header.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.signature'}},error:null}}},
  channel(topic,config){calls.push(['channel',topic,config]);return channel},async removeChannel(value){assert.equal(value,channel);calls.push(['removed'])},
  from(){assert.fail('No direct table access')},rpc(){assert.fail('Subscription never queries message content')},realtime:{setAuth(){assert.fail('Never override global client JWT')}}}}
}
test('private session-scoped subscription ignores payloads, rejoins and cleans up',async()=>{
 const f=realtimeClient();const hints=[];const stop=watchChat(f.client,uid,cid,recovery=>hints.push(recovery))
 await tick()
 assert.equal(f.calls[0][1],`beyuno:chat:${cid}:${uid}:${sid}`)
 assert.equal(f.calls[0][2].config.private,true);assert.equal(f.calls[0][2].config.presence.enabled,false)
 assert.deepEqual(f.calls[1],['on','broadcast',{event:'changed'}])
 f.handlers.event({body:'not trusted',sender_id:id(8)});f.handlers.status('SUBSCRIBED');f.handlers.status('SUBSCRIBED')
 assert.deepEqual(hints,[undefined,true,true]);stop();await tick()
 f.handlers.event({});f.handlers.status('SUBSCRIBED');assert.equal(hints.length,3)
 assert.equal(f.calls.at(-1)[0],'removed')
})
test('wrong identity, malformed session, interrupted setup and account switches never join',async()=>{
 for(const options of [{user:id(9)},{claims:{sub:id(9),session_id:sid}},{claims:{sub:uid,session_id:'bad'}},{claims:{sub:uid}}]){
  const f=realtimeClient(options);const stop=watchChat(f.client,uid,cid,()=>assert.fail('No hints'));await tick();assert.equal(f.calls.length,0);stop()
 }
 let finish;const f=realtimeClient({wait:new Promise(r=>{finish=r})})
 const stop=watchChat(f.client,uid,cid,()=>assert.fail('Disposed'));stop();finish();await tick();assert.equal(f.calls.length,0)
})
test('newer page decoder uses last server cursor and transport keeps reads behind verified RPCs',async()=>{
 assert.equal(readPage({messages:[message(1),message(2)],next_cursor:message(2).id},30,'newer').next_cursor,message(2).id)
 assert.throws(()=>readPage({messages:[message(1),message(2)],next_cursor:message(1).id},30,'newer'))
 const calls=[];let verifies=0
 const transport=createChatTransport({auth:{async getUser(){verifies++;return{data:{user:{id:uid}},error:null}}},rpc(name,args){calls.push([name,args]);return{async abortSignal(){return{data:{messages:[message(2)],next_cursor:null},error:null}}}},from(){assert.fail('RPC only')}},uid,cid)
 await transport.newer(message(1).id,30,new AbortController().signal)
 assert.deepEqual(calls,[['list_messages',{p_conversation:cid,p_cursor:message(1).id,p_limit:30,p_direction:'newer'}]])
 assert.equal(verifies,2)
})
function fixture(count=2) {
 let rows=Array.from({length:count},(_,i)=>message(i+1)),waiting=null,denied=false,fail=false,olderWait=null
 const calls=[]
 const transport={
  async summary(){calls.push('summary');if(denied)throw new ChatError('unavailable');if(fail)throw new ChatError('network');return{conversation_id:cid,kind:'connection',expires_at:null}},
  async list(cursor,limit){calls.push('older');if(olderWait)await olderWait;const end=cursor?rows.findIndex(r=>r.id===cursor):rows.length,start=Math.max(0,end-limit);return{messages:rows.slice(start,end),next_cursor:start?rows[start].id:null}},
  async newer(cursor,limit){calls.push(cursor);if(waiting)await waiting;const start=rows.findIndex(r=>r.id===cursor)+1;const messages=rows.slice(start,start+limit);return{messages,next_cursor:start+limit<rows.length?messages.at(-1).id:null}},
  async send(){calls.push('send');if(waiting)await waiting;const m=message(rows.length+1);rows.push(m);return{id:m.id,created_at:m.created_at,sender:'self'}},
  async progress(){return{}},async disclosure(){return{}},
 }
 const c=createChatController(transport)
 return {c,transport,calls,append(n){for(let i=0;i<n;i++)rows.push(message(rows.length+1))},wait(p){waiting=p},olderWait(p){olderWait=p},deny(){denied=true},fail(value){fail=value}}
}
test('cursor catch-up repairs multiple missed pages in server order without duplicates',async()=>{
 const f=fixture();await f.c.refresh();f.append(75)
 assert.equal(await f.c.reconcile(),true)
 assert.deepEqual(f.c.getSnapshot().messages.map(m=>m.id),Array.from({length:77},(_,i)=>message(i+1).id))
 await Promise.all([f.c.reconcile(),f.c.reconcile(),f.c.reconcile()])
 assert.equal(new Set(f.c.getSnapshot().messages.map(m=>m.id)).size,77)
 f.c.dispose()
})
test('catch-up keeps a bounded contiguous window, repairs large gaps, and preserves older access',async()=>{
 const f=fixture();await f.c.refresh();f.append(640);assert.equal(await f.c.reconcile(),true)
 const s=f.c.getSnapshot();assert.equal(s.messages.length,300)
 assert.deepEqual(s.messages.map(m=>m.id),Array.from({length:300},(_,i)=>message(343+i).id));assert.equal(s.older,s.messages[0].id)
 await f.c.refresh();assert.equal(f.c.getSnapshot().messages.length,30)
 await f.c.loadOlder();assert.equal(f.c.getSnapshot().messages.length,60);f.c.dispose()
})
test('notifications queue behind sending and history operations without losing arrivals',async()=>{
 const f=fixture(40);await f.c.refresh();f.c.setDraft('Fictional reply')
 let release;f.wait(new Promise(r=>{release=r}));const send=f.c.send();await tick()
 f.append(45);const catchup=f.c.reconcile();f.wait(null);release();await send;assert.equal(await catchup,true)
 assert.equal(f.c.getSnapshot().messages.at(-1).id,message(86).id)
 let releaseOlder;f.olderWait(new Promise(r=>{releaseOlder=r}));const older=f.c.loadOlder();await tick();f.append(2)
 const queued=f.c.reconcile();releaseOlder();await older;assert.equal(await queued,true)
 assert.equal(f.c.getSnapshot().messages.at(-1).id,message(88).id);f.c.dispose()
})
test('revocation and disposal clear content and queued requests; failed reads never advance synchronization',async()=>{
 const f=fixture();await f.c.refresh();const rev=f.c.getSynchronization();f.fail(true)
 assert.equal(await f.c.reconcile(),false);assert.equal(f.c.getSynchronization(),rev)
 f.fail(false);f.deny();assert.equal(await f.c.reconcile(),false);assert.equal(f.c.getSnapshot().messages.length,0)
 assert.equal(f.c.getSnapshot().status,'unavailable');f.c.dispose()
 const g=fixture();await g.c.refresh();let release;g.wait(new Promise(r=>{release=r}));g.append(1)
 const a=g.c.reconcile(),b=g.c.reconcile();g.c.dispose();release();assert.deepEqual(await Promise.all([a,b]),[false,false]);assert.equal(g.c.getSnapshot().messages.length,0)
})
function scheduler() {
 let now=0,visible=true,wake,observer,hint,revision=0,status='active',calls=0,ok=true,removed=0
 const timers=new Map();let next=0
 const controller={subscribe(fn){observer=fn;return()=>{observer=null}},getSnapshot:()=>({status}),getSynchronization:()=>revision,
  async reconcile(){calls++;if(ok){revision++;observer?.()}return ok}}
 const env={now:()=>now,available:()=>visible,later(fn,ms){timers.set(++next,{fn,at:now+ms});return next},cancel(id){timers.delete(id)},wake(fn){wake=fn;return()=>{wake=null}}}
 const stop=startChatUpdates(controller,fn=>{hint=fn;return()=>{removed++}},env)
 return {stop,get calls(){return calls},get removed(){return removed},get nextDelay(){return Math.min(...[...timers.values()].map(t=>t.at-now))},
  async advance(ms){now+=ms;for(const [id,t] of [...timers])if(t.at<=now){timers.delete(id);t.fn()}await tick()},
  async hint(){hint();await tick()},async wake(){wake();await tick()},available(v){visible=v},ok(v){ok=v},
  sync(){revision++;observer()},close(){status='unavailable';observer()}}
}
test('lost final notification is repaired after 30s idle; only successful sync resets the deadline',async()=>{
 const f=scheduler();await f.advance(29999);assert.equal(f.calls,0);f.sync();await f.advance(29999);assert.equal(f.calls,0)
 await f.advance(1);assert.equal(f.calls,1);assert.equal(f.nextDelay,30000);f.stop()
})
test('network failures back off 30/60/120s; Broadcast cannot defeat backoff; wake recovers immediately',async()=>{
 const f=scheduler();f.ok(false);await f.advance(30000);assert.equal(f.nextDelay,30000)
 await f.hint();assert.equal(f.calls,1);await f.advance(30000);assert.equal(f.nextDelay,60000)
 await f.advance(60000);assert.equal(f.nextDelay,120000);await f.advance(120000);assert.equal(f.nextDelay,120000)
 f.ok(true);await f.wake();assert.equal(f.calls,5);assert.equal(f.nextDelay,30000);f.stop()
})
test('hidden/offline chats pause reconciliation; closure and unmount remove timers/subscriptions',async()=>{
 const f=scheduler();f.available(false);await f.wake();await f.advance(60000);assert.equal(f.calls,0)
 f.available(true);await f.wake();assert.equal(f.calls,1)
 f.close();await f.advance(60000);assert.equal(f.calls,1);assert.equal(f.removed,1)
 f.stop();assert.equal(f.nextDelay,Infinity)
})
const sql=readFileSync(new URL('../supabase/pending-migrations/20261022030000_chat_realtime_notifications.sql',import.meta.url),'utf8')
test('pending SQL requires current session, account, membership, safety, expiry and release provenance at every dispatch',()=>{
 for(const condition of ['s.id=sid and s.user_id=u','s.not_after','private.privacy_available(u)','u not in(c.user_low,c.user_high)',"c.state<>'active'",'private.lifecycle_pair_safe','private.lifecycle_effective_now','t>=m.expires_at','private.connections','private.operational_member','private.synthetic_publication_provenance'])assert.ok(sql.includes(condition),condition)
 assert.match(sql,/for s in[\s\S]*?if private.chat_notification_eligible\(cid,s.user_id,s.id\) then[\s\S]*?realtime.send/)
 assert.match(sql,/sid is distinct from nullif\(auth.jwt\(\)->>'session_id'/)
 assert.match(sql,/u is distinct from auth.uid\(\)/)
 assert.match(sql,/exception when others then return false/)
})
test('Broadcast authorization stays narrow; no message grants, sensitive payloads, browser publishing or Presence',()=>{
 assert.match(sql,/realtime.send\('\{\}'::jsonb,'changed',[^\n]+,true\)/)
 assert.match(sql,/as restrictive for insert to anon,authenticated\s+with check\(topic not like 'beyuno:chat:%'\)/)
 assert.match(sql,/using\(extension='broadcast' and private.chat_notification_receive\(topic\)\)/)
 assert.doesNotMatch(sql,/private and extension='broadcast'/)
 assert.match(sql,/grant execute on function private.chat_notification_receive\(text\) to authenticated/)
 assert.doesNotMatch(sql,/grant\s+(?:select|all|insert|update|delete).*private.messages|alter publication|broadcast_changes|new.body|new.sender_id|beta_initialize_clean|production_enabled\s*=/i)
 const eligible=sql.slice(sql.indexOf('create function private.chat_notification_eligible'),sql.indexOf('-- Topic:'))
 assert.doesNotMatch(eligible,/for update|lifecycle_gate|synthetic_publication_admit|insert into|update private/i)
})

test('tabs and distinct Auth sessions keep independent subscriptions and cleanup',async()=>{
 const a=realtimeClient(),b=realtimeClient({claims:{sub:uid,session_id:id(4)}});let hintsA=0,hintsB=0
 const stopA=watchChat(a.client,uid,cid,()=>hintsA++),stopB=watchChat(b.client,uid,cid,()=>hintsB++)
 await tick();assert.notEqual(a.calls[0][1],b.calls[0][1])
 a.handlers.event({});b.handlers.event({});stopA();a.handlers.event({});b.handlers.event({})
 assert.equal(hintsA,1);assert.equal(hintsB,2);assert.equal(b.calls.some(c=>c[0]==='removed'),false);stopB()
})
test('repeated notifications during a pending authorized read coalesce behind it',async()=>{
 let observer,callback,release,calls=0,revision=0
 const controller={subscribe(fn){observer=fn;return()=>{}},getSnapshot:()=>({status:'active'}),getSynchronization:()=>revision,
  async reconcile(){calls++;if(calls===1)await new Promise(r=>{release=r});revision++;observer();return true}}
 const env={now:()=>0,available:()=>true,later:()=>0,cancel(){},wake:()=>()=>{}}
 const stop=startChatUpdates(controller,fn=>{callback=fn;return()=>{}},env)
 callback();for(let i=0;i<50;i++)callback();assert.equal(calls,1)
 release();await tick();assert.equal(calls,2);stop()
})

test('background synchronization preserves editing and the unsent draft',async()=>{
 const f=fixture();await f.c.refresh();f.c.setDraft('A fictional draft')
 let release;f.wait(new Promise(r=>{release=r}));f.append(1)
 const sync=f.c.reconcile();await tick();assert.equal(f.c.getSnapshot().busy,'sync')
 f.c.setDraft('A fictional draft being typed');release();assert.equal(await sync,true)
 assert.equal(f.c.getSnapshot().draft,'A fictional draft being typed');f.c.dispose()
})

test('an explicit successful synchronization clears a previous network backoff',async()=>{
 const f=scheduler();f.ok(false);await f.advance(30000);await f.advance(30000)
 assert.equal(f.nextDelay,60000);f.ok(true);f.sync();assert.equal(f.nextDelay,30000)
 await f.advance(30000);assert.equal(f.calls,3);assert.equal(f.nextDelay,30000);f.stop()
})

test('a failed initial Auth check retries setup on browser network/focus recovery',async()=>{
 const previous=globalThis.window,events=new Map()
 globalThis.window={addEventListener(name,fn){events.set(name,fn)},removeEventListener(name){events.delete(name)}}
 try {
  const f=realtimeClient();let bad=true
  f.client.auth.getUser=async()=>({data:{user:{id:uid}},error:bad?{status:503}:null})
  const stop=watchChat(f.client,uid,cid,()=>{});await tick();assert.equal(f.calls.length,0)
  bad=false;events.get('online')();await tick();assert.equal(f.calls[0][0],'channel')
  events.get('focus')();await tick();assert.equal(f.calls.filter(c=>c[0]==='channel').length,1)
  stop();assert.equal(events.size,0)
 } finally { if(previous===undefined)delete globalThis.window;else globalThis.window=previous }
})

test('token/transport replacement waits for removal of the previous same-topic channel',async()=>{
 const f=realtimeClient();let release
 f.client.removeChannel=()=>new Promise(resolve=>{release=resolve})
 const first=watchChat(f.client,uid,cid,()=>{});await tick();first();await tick()
 const second=watchChat(f.client,uid,cid,()=>{});await tick()
 assert.equal(f.calls.filter(c=>c[0]==='channel').length,1)
 release('ok');await tick();assert.equal(f.calls.filter(c=>c[0]==='channel').length,2)
 f.client.removeChannel=async()=>{};second();await tick()
})
