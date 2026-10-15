import test from 'node:test'
import assert from 'node:assert/strict'
import {loadTs} from './load-ts.mjs'
import {parseConnectionsAcceptance} from '../scripts/private-photo/connections-acceptance.mjs'
const {readDecision,readConnections,createRelationshipService}=await loadTs('../src/chat/relationship-service.ts')
const {createRelationshipController}=await loadTs('../src/chat/relationship-controller.ts')
const {createDemoTransport}=await loadTs('../src/chat/demo/demo-transport.ts')
const cid='00000000-0000-4000-8000-000000000001',signal=new AbortController().signal
const decision={kind:'temporary',choice:null,revision:0}
test('consolidated owner command accepts only the exact local synthetic invocation',()=>{
 assert.doesNotThrow(()=>parseConnectionsAcceptance(['--local-synthetic-photos-connections','acceptance']))
 for(const args of [[],['acceptance'],['--local-synthetic-photos-connections','acceptance','--user',cid],['--local-synthetic-photos-connections','acceptance','https://example.invalid']])assert.throws(()=>parseConnectionsAcceptance(args))
})
test('decision parser never retains peer choices, identity or timestamps',()=>{
 assert.deepEqual(readDecision({...decision,peer_choice:'let_go',peer_id:'hidden',accepted_at:'hidden'}),decision)
 for(const v of [null,{}, {...decision,revision:1},{...decision,choice:'keep'},{kind:'connection',choice:'keep',revision:1}])assert.throws(()=>readDecision(v))
})
test('Connection pages project navigation only and validate bounded cursor',()=>{
 const page={conversations:[{conversation_id:cid}],next_cursor:cid}
 assert.deepEqual(readConnections({...page,conversations:[{conversation_id:cid,email:'hidden'}]}),page)
 for(const v of [null,{conversations:[{}],next_cursor:null},{conversations:[],next_cursor:cid},{conversations:[{conversation_id:cid},{conversation_id:cid}],next_cursor:null}])assert.throws(()=>readConnections(v))
})
test('authenticated operations send only conversation-specific own intentions',async()=>{
 const calls=[],client={auth:{getUser:async()=>({data:{user:{id:cid}}})},rpc:(name,args)=>({abortSignal:async()=>{calls.push([name,args]);return{data:name==='list_my_connections'?{conversations:[],next_cursor:null}:decision}}})}
 const service=createRelationshipService(client,cid),t=service.conversation(cid)
 await t.state(signal);await t.act({action:'keep',revision:0,id:cid},signal);await t.act({action:'end',revision:0,id:cid},signal);await service.list(null,signal)
 assert.deepEqual(calls.map(c=>c[0]),['get_conversation_decision','set_conversation_decision','end_conversation_connection','list_my_connections'])
 assert.deepEqual(calls[1][1],{p_conversation:cid,p_request_id:cid,p_choice:'keep',p_expected_revision:0})
 assert.equal(calls[2][1].p_confirm,true);assert.doesNotMatch(JSON.stringify(calls),/p_user|peer_id|match_id|connection_id/)
 client.auth.getUser=async()=>({data:{user:null}});await assert.rejects(t.state(signal));assert.equal(calls.length,4)
})
test('transient Auth outage stays retryable; actual unauthorized Auth requires sign-in',async()=>{
 for(const [status,kind] of [[500,'network'],[401,'session']]){
  const client={auth:{getUser:async()=>({data:{user:null},error:{status}})}}
  await assert.rejects(createRelationshipService(client,cid).conversation(cid).state(signal),e=>e.kind===kind)
 }
})
function fixture(options={}){
 let value={...decision},count=0,closed=0,failure=false;const intents=[]
 const t={state:async()=>({...value}),act:async intent=>{intents.push({...intent});if(options.act)return options.act(intent);value={kind:'temporary',choice:intent.action,revision:value.revision+1};if(failure){failure=false;throw Error('lost_ack')}}}
 const c=createRelationshipController(t,()=>closed++,()=>`00000000-0000-4000-8000-${String(++count).padStart(12,'0')}`,options.timeout??1000)
 return{c,t,intents,set(v){value=v},lose(){failure=true},get closed(){return closed}}
}
test('one-sided Keep remains temporary; private choice can change to Let go',async()=>{
 const f=fixture();await f.c.refresh();await f.c.choose('keep');assert.equal(f.c.getSnapshot().value.kind,'temporary');await f.c.choose('let_go');assert.equal(f.c.getSnapshot().value.choice,'let_go');f.c.dispose()
})
test('lost vote acknowledgment retains identical request and blocks competing fresh action',async()=>{
 const f=fixture();await f.c.refresh();f.lose();await f.c.choose('keep');assert.equal(f.c.getSnapshot().value,null)
 await f.c.choose('let_go');assert.equal(f.intents.length,1);await f.c.retry();assert.deepEqual(f.intents[0],f.intents[1]);f.c.dispose()
})
test('unmount or conversation switch cannot restore stale decisions',async()=>{
 const f=fixture();let resolve;f.t.state=()=>new Promise(r=>{resolve=r});const pending=f.c.refresh();f.c.dispose();resolve({...decision});await pending;assert.equal(f.c.getSnapshot().value,null)
})
test('hung request times out safely; no permanent transition inferred',async()=>{
 const f=fixture({timeout:10,act:()=>new Promise(()=>{})});await f.c.refresh();await f.c.choose('keep');assert.equal(f.c.getSnapshot().value,null);assert.equal(f.c.getSnapshot().busy,false);assert.equal(f.c.getSnapshot().error,true);f.c.dispose()
})
test('End requires Connection state and hides access even on ambiguous response',async()=>{
 const f=fixture({act:async()=>{throw Error('lost_ack')}});await f.c.refresh();await f.c.choose('end');assert.equal(f.intents.length,0)
 f.set({kind:'connection',choice:null,revision:0});await f.c.refresh();await f.c.choose('end');assert.equal(f.closed,1);f.c.dispose()
})
test('relationship authorization failure preserves the session-specific chat state',async()=>{
 const {ChatError}=await loadTs('../src/chat/chat-contract.ts')
 let reason
 // Use the same compiled ChatError module instance as the controller import.
 const controller=createRelationshipController({state:async()=>{throw new ChatError('session')},act:async()=>{}},kind=>{reason=kind})
 await controller.refresh();assert.equal(reason,'session');controller.dispose()
})
test('DEV choices and photos remain independent; ended conversation cannot be reopened',async()=>{
 const demo=createDemoTransport('active',0,'level-4','enrolled',false,'keep','none')
 assert.equal((await demo.transport.relationship.state(signal)).kind,'temporary');assert.equal((await demo.transport.photos.state(signal)).access,false)
 const permanent=createDemoTransport('permanent',0,'level-4','enrolled',false,'none','both')
 assert.equal((await permanent.transport.relationship.state(signal)).kind,'connection');assert.equal((await permanent.transport.photos.state(signal)).access,true)
 await permanent.transport.relationship.act({action:'end',revision:0,id:cid},signal);await assert.rejects(permanent.transport.summary(signal))
})
