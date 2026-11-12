import test from 'node:test'
import assert from 'node:assert/strict'
import {runSafetyEmailBatch} from '../scripts/serverless/safety-email.mjs'
import {approvedBackendLedgers} from '../scripts/serverless/ledger.mjs'
const job={id:'00000000-0000-4000-8000-000000000001',token:'00000000-0000-4000-8000-000000000002',to:'synthetic@example.invalid',template:'account_update',path:'/app/safety'},digest='a'.repeat(64)
function fixture({permit='dispatch',sendFails=false,commitFails,ledger=58,finishFails=false}={}){
 const calls=[];let pending='',commits=0,sends=0
 class Pool{
  on(){}async end(){calls.push('end')}
  async connect(){return {on(){},removeListener(){},release(){},async query(sql,args){calls.push([sql,args])
   if(sql==='COMMIT'){commits++;if(commits===commitFails)throw Error('secret commit uncertainty');return {command:'COMMIT'}}
   if(sql.includes('count(*)::int'))return {rows:[{count:ledger}]}
   if(sql.includes('order by version'))return {rows:approvedBackendLedgers().find(p=>p.length===ledger).map(([version,name,hash])=>({version,name,hash}))}
   if(sql.includes('as verified'))return {rows:[{verified:true}]}
   if(sql.includes('private.safety_email_claim() as value'))return {rows:[{value:[job]}]}
   if(sql.includes('private.safety_email_attempt(')){pending='attempt';return {rows:[{value:{status:permit,idempotency_key:job.id}}]}}
   if(sql.includes('private.safety_email_attempt_result(')){pending='result';return {rows:[{value:{status:'recorded'}}]}}
   if(sql.includes('private.safety_email_finish(')){pending='finish';if(finishFails)throw Error('secret finish uncertainty');return {rows:[{value:{}}]}}
   return {rows:[]}
  }}}
 }
 const provider={idempotency:'provider-window-only',idempotencyWindowMs:86400000,payloadDigest:()=>digest,async send(mail){sends++;assert.equal(pending,'attempt');assert.equal(mail.idempotencyKey,job.id);if(sendFails)throw Error('secret provider uncertainty')}}
 return {calls,provider,Pool,get sends(){return sends}}
}
const run=f=>runSafetyEmailBatch({BEYUNO_SAFETY_EMAIL_ENABLED:'owner-approved'},{provider:f.provider,PoolClass:f.Pool,configure:async()=>({}),useAttemptFence:true})
test('free email commits its payload-bound permit before one provider request and records acceptance before finish',async()=>{
 const f=fixture(),r=await run(f);assert.equal(r.status,'completed');assert.equal(r.delivered,1);assert.equal(f.sends,1)
 const sql=f.calls.filter(Array.isArray).map(x=>x[0]);assert.ok(sql.findIndex(s=>s.includes('safety_email_attempt_result('))<sql.findIndex(s=>s.includes('safety_email_finish(')))
})
test('already accepted persistent attempts recover without another provider request',async()=>{
 const f=fixture({permit:'already_accepted'}),r=await run(f);assert.equal(r.delivered,1);assert.equal(f.sends,0);assert.equal(r.external_notifications,'not_dispatched')
})
test('expired/review attempts and uncertain permit commits never dispatch or reset the attempt',async()=>{
 for(const options of [{permit:'operator_review'},{commitFails:2}]){const f=fixture(options),r=await run(f);assert.equal(r.status,'unconfirmed');assert.equal(f.sends,0);assert.equal(f.calls.filter(Array.isArray).filter(x=>x[0].includes('safety_email_finish(')).length,0)}
})
test('provider failures retain uncertainty and record only a bounded uncertain-result RPC',async()=>{
 const f=fixture({sendFails:true}),r=await run(f);assert.equal(r.status,'unconfirmed');assert.equal(f.sends,1)
 const results=f.calls.filter(Array.isArray).filter(x=>x[0].includes('safety_email_attempt_result('));assert.equal(results.length,1);assert.equal(results[0][1][3],false)
 assert.doesNotMatch(JSON.stringify(r),/secret|example.invalid/)
})
test('lost accepted-result commit and failed final acknowledgment never resend automatically',async()=>{
 for(const options of [{commitFails:3},{finishFails:true}]){const f=fixture(options),r=await run(f);assert.equal(r.status,'unconfirmed');assert.equal(f.sends,1)}
})
test('free transport cannot claim jobs before the exact additive fence ledger',async()=>{
 const f=fixture({ledger:57}),r=await run(f);assert.equal(r.status,'unconfirmed');assert.equal(f.sends,0);assert.ok(!f.calls.filter(Array.isArray).some(x=>x[0].includes('private.safety_email_claim() as value')))
})
test('reviewed matching59 extension retains the58 email fence instead of disabling operational email',async()=>{
 const f=fixture({ledger:59}),r=await run(f);assert.equal(r.status,'completed');assert.equal(f.sends,1)
})

test("email fence remains compatible with every exact reviewed privacy prefix",async()=>{for(const ledger of [60,61,62]){const f=fixture({ledger}),r=await run(f);assert.equal(r.status,"completed");assert.equal(f.sends,1)}})
