import test from 'node:test'
import assert from 'node:assert/strict'
import {runPrivacyRequest} from '../scripts/serverless/privacy.mjs'
const id='00000000-0000-4000-8000-000000000001',token='a'.repeat(64)
const env={BEYUNO_PRIVACY_ENABLED:'owner-approved',BEYUNO_PRIVACY_TRIGGER_TOKEN:token}
const request=(patch={})=>new Request('https://beyuno.example.invalid/.netlify/functions/privacy-event',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({request_id:id}),...patch})
test('disabled, anonymous, browser-origin and draft requests cannot load privacy credentials',async()=>{
 const forbidden={process(){assert.fail('no dispatch')}}
 for(const [req,config]of [[request(),{}],[request({headers:{}}),env],[request({headers:{Authorization:'Bearer '+token,Origin:'https://beyuno.example.invalid'}}),env],[new Request('https://draft--beyuno.netlify.invalid/.netlify/functions/privacy-event',{method:'POST'}),env]])assert.equal((await runPrivacyRequest(req,config,forbidden)).status,403)
})
test('exact one request reuses privacy processing without accepting users, object keys or proof overrides',async()=>{
 const calls=[],deps={process:async(...args)=>{calls.push(args);return {state:'retention_review',erasure_complete:false}}}
 const result=await runPrivacyRequest(request(),env,deps);assert.equal(result.status,200)
 assert.deepEqual(calls[0],[['--process',id],env]);assert.match(result.headers.get('cache-control'),/no-store/)
 assert.doesNotMatch(JSON.stringify(await result.json()),new RegExp(id+'|'+token))
 for(const body of [{request_id:id,force:true},{user:id},{request_id:id,physical_proof:true},{request_id:'bad'},Array(100).fill(id)])assert.equal((await runPrivacyRequest(request({body:JSON.stringify(body)}),env,deps)).status,400)
 assert.equal(calls.length,1)
})
test('photo/quarantine evidence blockers and uncertain outcomes remain blocked without retry or private errors',async()=>{
 for(const error of ['CLOUD_ERASURE_EVIDENCE_UNAVAILABLE','privacy_quarantine_erasure_unconfirmed','PRIVATE_DATABASE_DETAILS']){
  let calls=0
  const r=await runPrivacyRequest(request(),env,{process:async()=>{calls++;throw Error(error)}})
  assert.equal(calls,1);assert.equal(r.status,503);const result=await r.json();assert.equal(result.erasure_complete,false)
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE_DATABASE_DETAILS/)
  assert.equal(result.code,error==='PRIVATE_DATABASE_DETAILS'?'PRIVACY_OUTCOME_UNCONFIRMED':'PRIVACY_EVIDENCE_BLOCKED')
 }
})
