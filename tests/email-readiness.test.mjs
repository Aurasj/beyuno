import test from 'node:test'
import assert from 'node:assert/strict'
import {validateAuthEmailReadiness,resendAuthEmailContract} from '../scripts/serverless/email-readiness.mjs'
import {deliverSafetyEmails} from '../scripts/safety-email-boundary.mjs'
const origin='https://beyuno.example.invalid'
test('Resend Auth contract uses verified SMTP/TLS with no credentials or fake delivery success',()=>{
 const c=resendAuthEmailContract();assert.equal(c.host,'smtp.resend.com');assert.equal(c.port,465);assert.equal(c.tls,'implicit');assert.equal(c.username,'resend');assert.equal(c.credentialsConfigured,false);assert.equal(c.deliveryVerified,false)
 assert.doesNotMatch(JSON.stringify(c),/re_[A-Za-z0-9_-]{20,}|sb_secret_/)
})
const config={siteUrl:origin,signupEnabled:false,anonymousEnabled:false,emailConfirmationRequired:true,
 redirects:[origin+'/auth/callback',origin+'/reset-password'],smtp:{host:'smtp.example.com',port:587,tls:'starttls-required',rejectUnauthorized:true,username:'synthetic-only',password:'not-a-live-password',sender:'test@example.com',domainVerified:true,linkTracking:false}}
const job=n=>({id:`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,token:'00000000-0000-4000-8000-000000000100',to:'synthetic@example.invalid',template:'account_update',path:'/app/safety'})
test('SMTP validation is local, closed-registration, strict TLS and returns no credentials',()=>{
 const r=validateAuthEmailReadiness(config);assert.equal(r.code,'AUTH_EMAIL_LOCAL_CONFIG_VERIFIED');assert.equal(r.externalDelivery,'not_tested')
 assert.doesNotMatch(JSON.stringify(r),/synthetic-only|not-a-live-password|test@example.com/)
 assert.equal(validateAuthEmailReadiness({...config,smtp:{...config.smtp,port:465,tls:'implicit'}}).code,r.code)
})
test('unsafe redirects, unverified sender, tracking, cleartext SMTP and open signup fail closed',()=>{
 for(const patch of [{siteUrl:'http://localhost:5173'},{signupEnabled:true},{anonymousEnabled:true},{emailConfirmationRequired:false},{redirects:[origin+'/*',origin+'/reset-password']}])assert.throws(()=>validateAuthEmailReadiness({...config,...patch}),/CONFIGURATION_REJECTED/)
 for(const patch of [{host:'127.0.0.1'},{host:'localhost'},{port:25},{tls:'optional'},{rejectUnauthorized:false},{domainVerified:false},{linkTracking:true},{sender:'x@example.com\r\nBcc: victim@example.com'},{password:''}])assert.throws(()=>validateAuthEmailReadiness({...config,smtp:{...config.smtp,...patch}}),/CONFIGURATION_REJECTED/)
})
test('duplicate outbox jobs fail before any provider/acknowledgment',async()=>{
 await assert.rejects(deliverSafetyEmails({claim:async()=>[job(1),job(1)],provider:{send(){assert.fail('no send')}},finish(){assert.fail('no finish')}}),/invalid_private_delivery_batch/)
})
test('uncertain provider response stops at the first job and leaves leases untouched',async()=>{
 const sent=[],finished=[]
 const result=await deliverSafetyEmails({claim:async()=>[job(1),job(2)],provider:{send:async j=>{sent.push(j);throw Object.assign(Error('PRIVATE_ENDPOINT'),{deliveryUncertain:true})}},finish:async(...args)=>finished.push(args)})
 assert.equal(sent.length,1);assert.equal(finished.length,0);assert.equal(result.unconfirmed,1);assert.doesNotMatch(JSON.stringify(result),/PRIVATE|example.invalid/)
})
test('lost SQL acknowledgment never proceeds to another provider job',async()=>{
 let sent=0
 const result=await deliverSafetyEmails({claim:async()=>[job(1),job(2)],provider:{send:async()=>{sent++}},finish:async()=>{throw Error('PRIVATE_SQL')}})
 assert.equal(sent,1);assert.equal(result.unconfirmed,1)
})
test('mock durable provider deduplicates a reclaimed job across invocations',async()=>{
 const accepted=new Set(),messages=[];let lost=true
 const provider={async send(mail){if(!accepted.has(mail.idempotencyKey)){accepted.add(mail.idempotencyKey);messages.push(mail)}}}
 const deps={claim:async()=>[job(1)],provider,finish:async()=>{if(lost)throw Error('lost ack')}}
 assert.equal((await deliverSafetyEmails(deps)).unconfirmed,1);lost=false
 assert.equal((await deliverSafetyEmails(deps)).delivered,1);assert.equal(messages.length,1)
 assert.doesNotMatch(messages[0].text,/message|match|reporter|photo|decision/i)
})
