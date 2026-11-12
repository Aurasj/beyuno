import test from 'node:test'
import assert from 'node:assert/strict'
import {createFreeEmailTransport,freeEmailReadiness,resendWindowMs} from '../scripts/serverless/free-email.mjs'
import {runSafetyEmailBatch} from '../scripts/serverless/safety-email.mjs'
const env={BEYUNO_RESEND_ENABLED:'owner-approved',BEYUNO_RESEND_API_KEY:'re_synthetic_only_not_a_real_key',BEYUNO_EMAIL_FROM:'synthetic@example.invalid',BEYUNO_EMAIL_DOMAIN_VERIFIED:'owner-approved',BEYUNO_EMAIL_TRACKING_DISABLED:'owner-approved'}
const job={idempotencyKey:'00000000-0000-4000-8000-000000000001',to:'fixture@example.invalid',subject:'An update to your Beyuno account',text:'There is a community safety update for your account. Sign in and open Safety and support to review it or send an appeal.'}
test('free provider transport stays disabled without an explicit flag',async()=>{
 const p=createFreeEmailTransport({},{request:()=>assert.fail('no network')});await assert.rejects(p.send(job),/EMAIL_DISABLED/)
})
test('HTTPS transport has a fixed endpoint, one request, generic content and stable job id',async()=>{
 const calls=[],p=createFreeEmailTransport(env,{request:async(...args)=>{calls.push(args);return Response.json({id:'00000000-0000-4000-8000-000000000002'})}})
 assert.deepEqual(await p.send(job),{accepted:true});assert.equal(calls.length,1);assert.equal(calls[0][0],'https://api.resend.com/emails')
 assert.equal(calls[0][1].redirect,'error');assert.equal(calls[0][1].headers['Idempotency-Key'],job.idempotencyKey)
 assert.equal(p.idempotencyWindowMs,resendWindowMs);assert.equal(p.idempotency,'provider-window-only')
})
test('timeouts, rejection, oversized or malformed response never retry or expose provider text',async()=>{
 for(const response of [()=>{throw Error('sensitive')},()=>new Response('sensitive',{status:429}),()=>new Response('invalid'),()=>new Response('x'.repeat(2100))]){
  let calls=0;const p=createFreeEmailTransport(env,{request:async()=>{calls++;return response()}})
  await assert.rejects(p.send(job),e=>e.message==='EMAIL_PROVIDER_UNCONFIRMED'&&e.deliveryUncertain===true);assert.equal(calls,1)
 }
})
test('unapproved senders, tracking, TLS downgrade and sensitive content are rejected locally',async()=>{
 for(const patch of [{BEYUNO_EMAIL_DOMAIN_VERIFIED:undefined},{BEYUNO_EMAIL_TRACKING_DISABLED:undefined},{NODE_TLS_REJECT_UNAUTHORIZED:'0'},{BEYUNO_EMAIL_FROM:'bad\r\nBcc: victim@example.invalid'}])assert.throws(()=>createFreeEmailTransport({...env,...patch}))
 const p=createFreeEmailTransport(env,{request:()=>assert.fail('no network')});await assert.rejects(p.send({...job,text:'private message'}),/EMAIL_CONTENT_REJECTED/)
})
test('24-hour provider deduplication cannot masquerade as durable or dispatch through the existing worker',async()=>{
 const provider=createFreeEmailTransport(env,{request:()=>assert.fail('no delivery')})
 assert.equal(freeEmailReadiness(provider).dispatch,'blocked')
 let configured=false
 const r=await runSafetyEmailBatch({BEYUNO_SAFETY_EMAIL_ENABLED:'owner-approved'},{provider,configure:()=>{configured=true;assert.fail('no SQL')}})
 assert.equal(r.status,'unconfirmed');assert.equal(configured,false);assert.equal(r.external_notifications,'not_dispatched')
})
