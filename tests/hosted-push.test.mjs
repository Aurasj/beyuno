import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {createECDH} from 'node:crypto'
import {runPushBatch} from '../scripts/serverless/push.mjs'
import {approvedBackendLedgers} from '../scripts/serverless/ledger.mjs'
const curve=createECDH('prime256v1');curve.setPrivateKey(Buffer.alloc(32,1))
const publicKey=curve.getPublicKey().toString('base64url'),privateKey=curve.getPrivateKey().toString('base64url')
const keys={publicKey,privateKey,subject:'https://example.invalid/synthetic-only'}
const id='00000000-0000-4000-8000-000000000001',lease='00000000-0000-4000-8000-000000000002'
function fixture({ledger=57,eligible=true,empty=false,failCommit=0,jobs=1,outcome='accepted',duplicate=false}={}){
 let commits=0,claimed=0;const calls=[],sent=[]
 class Pool extends EventEmitter{
  async connect(){const c=new EventEmitter();c.release=()=>{};c.query=async(sql,args)=>{
   calls.push([sql,args]);if(sql.startsWith('select count'))return {rows:[{count:ledger}]}
   if(sql.startsWith('select version,name,'))return {rows:approvedBackendLedgers().find(p=>p.length===ledger).map(([version,name,hash])=>({version,name,hash}))}
   if(sql.startsWith('select current_database')||sql.startsWith('select current_user'))return {rows:[{verified:true}]}
   if(sql.startsWith('select private.push_ready'))return {rows:[{value:{enabled:true,origin:'https://beyuno.example.invalid',public_key:publicKey}}]}
   if(sql.startsWith('select private.push_claim')){
    const next=claimed++;return {rows:[{value:empty||next>=jobs?null:{id:duplicate?id:'00000000-0000-4000-8000-'+(next+1).toString().padStart(12,'0'),lease,binding:id,endpoint:'https://fcm.googleapis.com/synthetic',p256dh:publicKey,auth:Buffer.alloc(16).toString('base64url'),attempts:1,expires_at:new Date(Date.now()+60000).toISOString()}}]}
   }
   if(sql.startsWith('select private.push_authorize'))return {rows:[{value:eligible}]}
   if(sql.startsWith('select private.push_result'))return {rows:[{value:true}]}
   if(sql==='COMMIT'&&++commits===failCommit)throw Error('SECRET')
   return {rows:[{value:null}],command:sql}
  };return c}
  async end(){calls.push(['END'])}
 }
 return {calls,sent,dependencies:{PoolClass:Pool,configure:async()=>({db:{},keys}),sender:()=>async job=>{sent.push(job);return {result:outcome,delay:30}}}}
}
test('disabled push does not instantiate credentials, provider or database',async()=>{
 class Forbidden{constructor(){assert.fail('no runtime dispatch')}}
 assert.deepEqual(await runPushBatch({},{PoolClass:Forbidden}),{status:'disabled',external_notifications:'not_dispatched'})
})
test('unpatched ledger 56 cannot dispatch even with worker flag',async()=>{
 const f=fixture({ledger:56}),r=await runPushBatch({BEYUNO_PUSH_ENABLED:'owner-approved'},f.dependencies)
 assert.equal(r.status,'unconfirmed');assert.equal(f.sent.length,0);assert.ok(!f.calls.some(([s])=>s.startsWith('select private.push_tick')))
})
test('one invocation reuses deliverOne and only five fixed SQL worker functions',async()=>{
 const f=fixture(),r=await runPushBatch({BEYUNO_PUSH_ENABLED:'owner-approved'},f.dependencies)
 assert.equal(r.status,'accepted');assert.equal(f.sent.length,1)
 assert.equal(f.calls.filter(([s])=>s.startsWith('select private.push_claim')).length,2)
 const authorize=f.calls.findIndex(([s])=>s.startsWith('select private.push_authorize')),record=f.calls.find(([s])=>s.startsWith('select private.push_result'))
 assert.ok(authorize>0);assert.deepEqual(record[1],[id,lease,'accepted',30]);assert.ok(f.calls.some(([s])=>s==='SET LOCAL ROLE push_delivery_backend'))
 assert.doesNotMatch(JSON.stringify(r),/fcm|SECRET|p256dh|privateKey/)
})
test('a two-device event sends both SQL-owned deliveries without waiting for the next cron tick',async()=>{
 const f=fixture({jobs:2}),r=await runPushBatch({BEYUNO_PUSH_ENABLED:'owner-approved'},f.dependencies)
 assert.equal(f.sent.length,2);assert.equal(new Set(f.sent.map(v=>v.id)).size,2);assert.equal(r.status,'accepted')
 assert.equal(f.calls.filter(([s])=>s.startsWith('select private.push_authorize')).length,2)
})
test('large fan-out stops at ten deliveries instead of draining the global queue',async()=>{
 const f=fixture({jobs:100}),r=await runPushBatch({BEYUNO_PUSH_ENABLED:'owner-approved'},f.dependencies)
 assert.equal(f.sent.length,10);assert.equal(r.limit_reached,true)
 assert.equal(f.calls.filter(([s])=>s.startsWith('select private.push_claim')).length,10)
})
test('elapsed background budget prevents another delivery claim',async()=>{
 const f=fixture({jobs:100});let calls=0
 const r=await runPushBatch({BEYUNO_PUSH_ENABLED:'owner-approved'},{...f.dependencies,now:()=>++calls<=2?0:60000})
 assert.equal(f.sent.length,1);assert.equal(r.limit_reached,true)
})
test('uncertain or retry outcomes stop the batch without immediate provider replay',async()=>{
 for(const outcome of ['uncertain','retry']){
  const f=fixture({jobs:10,outcome}),r=await runPushBatch({BEYUNO_PUSH_ENABLED:'owner-approved'},f.dependencies)
  assert.equal(f.sent.length,1);assert.equal(r.status,outcome)
 }
})
test('a repeated delivery identifier cannot cause a second provider request',async()=>{
 const f=fixture({jobs:2,duplicate:true}),r=await runPushBatch({BEYUNO_PUSH_ENABLED:'owner-approved'},f.dependencies)
 assert.equal(f.sent.length,1);assert.equal(r.status,'unconfirmed')
})
test('revocation and empty queues prevent provider dispatch',async()=>{
 for(const options of [{eligible:false},{empty:true}]){
  const f=fixture(options);await runPushBatch({BEYUNO_PUSH_ENABLED:'owner-approved'},f.dependencies);assert.equal(f.sent.length,0)
 }
})
test('claim/authorization commit uncertainty stops before send without automatic retry',async()=>{
 for(const failCommit of [2,3]){
  const f=fixture({failCommit}),r=await runPushBatch({BEYUNO_PUSH_ENABLED:'owner-approved'},f.dependencies)
  assert.equal(r.status,'unconfirmed');assert.equal(f.sent.length,0)
  assert.ok(f.calls.filter(([s])=>s.startsWith('select private.push_claim')).length<=1)
 }
})

test("push supports each source-pinned release and privacy prefix",async()=>{for(const ledger of [58,59,60,61,62]){const f=fixture({ledger}),r=await runPushBatch({BEYUNO_PUSH_ENABLED:"owner-approved"},f.dependencies);assert.equal(r.status,"accepted");assert.equal(f.sent.length,1)}})
