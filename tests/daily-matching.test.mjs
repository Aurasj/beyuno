import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {loadTs} from './load-ts.mjs'
import {decodeOperationalManifest} from '../scripts/matching-operational.mjs'
import {hash} from '../scripts/matching-worker-core.mjs'
const {readDailyStatus,createDailyService,dailyCopy}=await loadTs('../src/daily/daily-service.ts')
const status=()=>({state:'scheduled',enabled:true,revision:1,next_round:'2026-10-20',round_date:'2026-10-19',conversation_id:null,publication_enabled:false})
test('daily states require server truth; personal fields are discarded',()=>{
 for(const state of Object.keys(dailyCopy)){
  const value={...status(),state,conversation_id:state==='matched'?randomUUID():null,email:'PRIVATE'}
  assert.equal(readDailyStatus(value).state,state);assert.equal(readDailyStatus(value).email,undefined)
 }
 for(const patch of [{state:'invented'},{state:'matched'},{revision:-1},{publication_enabled:'yes'},{conversation_id:randomUUID()}])assert.throws(()=>readDailyStatus({...status(),...patch}))
 assert.equal(dailyCopy.unmatched,'Not today. Maybe tomorrow.')
 assert.match(dailyCopy.delayed,/taking a little longer/)
})
function client(){
 const state={id:'caller',calls:[],reply:status(),error:null}
 return {state,auth:{async getUser(){return {data:{user:state.id?{id:state.id}:null},error:null}}},
 rpc(name,args){state.calls.push({name,args});const promise=Promise.resolve().then(()=>({data:state.reply,error:state.error}));promise.abortSignal=()=>promise;return promise}}
}
test('self-scoped status verifies identity before and after requests and fails closed',async()=>{
 const c=client(),s=createDailyService(c,'caller');assert.deepEqual(await s.load(),status())
 c.state.id=null;await assert.rejects(s.load());assert.equal(c.state.calls.length,1)
 c.state.id='caller';c.state.error={message:'SECRET'};await assert.rejects(s.load(),e=>!e.message.includes('SECRET'))
})
test('Pause/Resume use existing revision/idempotency RPCs and no caller-supplied user ID',async()=>{
 const c=client(),s=createDailyService(c,'caller'),request=randomUUID()
 await s.change(false,3,request);assert.deepEqual(c.state.calls[0],{name:'pause_matching',args:{expected_revision:3,request_id:request}})
 await s.change(true,4,randomUUID());assert.equal(c.state.calls[1].name,'resume_matching')
 await assert.rejects(s.change(true,-1,request));assert.equal(c.state.calls.length,2)
})
test('match route resolves only a backend-authorized conversation UUID',async()=>{
 const c=client(),s=createDailyService(c,'caller'),id=randomUUID();c.state.reply=id
 assert.equal(await s.resolveMatch(randomUUID()),id)
 c.state.reply={conversation_id:id,email:'PRIVATE'};await assert.rejects(s.resolveMatch(randomUUID()))
 await assert.rejects(s.resolveMatch('bad'));assert.equal(c.state.calls.length,2)
})
test('cancelled or superseded daily requests cannot outlive a stalled identity read',async()=>{
 const c=client(),signal=new AbortController(),service=createDailyService(c,'caller')
 c.auth.getUser=()=>new Promise(()=>{})
 const pending=service.load(signal.signal);signal.abort()
 await assert.rejects(pending);assert.equal(c.state.calls.length,0)
 await assert.rejects(service.load(AbortSignal.abort()));assert.equal(c.state.calls.length,0)
})
test('historical exclusions are not constrained by the per-execution participant guard',()=>{
 const id=randomUUID(),candidate={id,age:30,gender:'non_binary',preferred_genders:['non_binary'],min_age:18,max_age:99,intention:'figuring_out',flex:false,excluded_ids:Array.from({length:200},()=>randomUUID()),waitingDays:0,recentMatchCount:0}
 const d={schema:'operational-v1',policy:'phase-4.0-operational',deadline_policy:'daily-fixed-expiration-v2',capacity:128,round_id:randomUUID(),round_date:'2026-10-20',roster_count:1,eligible_count:1,candidates:[candidate],edges:[]}
 const payload_text=JSON.stringify(d);assert.equal(decodeOperationalManifest({payload_text,digest:hash(payload_text)}).candidates.length,1)
})
