// A bounded HTTPS transport, NOT a durable provider. Existing email worker
// rejects its window-only idempotency until a reviewed durable fence exists.
export const resendWindowMs=24*60*60*1000
import {createHash} from 'node:crypto'
const address=v=>typeof v==='string'&&v.length<=254&&/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,}$/.test(v)
export function createFreeEmailTransport(env,{request=fetch}={}){
 if(env.BEYUNO_RESEND_ENABLED!=='owner-approved')return {idempotency:'disabled',send:async()=>{throw Error('EMAIL_DISABLED')}}
 const key=env.BEYUNO_RESEND_API_KEY,from=env.BEYUNO_EMAIL_FROM
 if(typeof key!=='string'||!/^re_[A-Za-z0-9_-]{20,200}$/.test(key)||!address(from)||env.BEYUNO_EMAIL_DOMAIN_VERIFIED!=='owner-approved'
  ||env.BEYUNO_EMAIL_TRACKING_DISABLED!=='owner-approved'||env.NODE_TLS_REJECT_UNAUTHORIZED==='0')throw Error('EMAIL_TRANSPORT_CONFIG_REJECTED')
 const payload=job=>{
  if(!job||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(job.idempotencyKey)||!address(job.to)
   ||job.subject!=='An update to your Beyuno account'
   ||job.text!=='There is a community safety update for your account. Sign in and open Safety and support to review it or send an appeal.')throw Error('EMAIL_CONTENT_REJECTED')
  return JSON.stringify({from,to:[job.to],subject:job.subject,text:job.text})
 }
 return {idempotency:'provider-window-only',idempotencyWindowMs:resendWindowMs,payloadDigest:job=>createHash('sha256').update(payload(job)).digest('hex'),async send(job){
  const body=payload(job)
  let response
  try{
   response=await request('https://api.resend.com/emails',{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','Idempotency-Key':job.idempotencyKey},body,signal:job.signal??AbortSignal.timeout(8000)})
   if(![200,201].includes(response.status)){await response.body?.cancel();throw Error()}
   const parts=[];let size=0
   for await(const p of response.body??[]){size+=p.length;if(size>2048)throw Error();parts.push(p)}
   const value=JSON.parse(Buffer.concat(parts).toString())
   if(typeof value.id!=='string'||!/^[a-f0-9-]{36}$/.test(value.id))throw Error()
   return {accepted:true}
  }catch{await response?.body?.cancel().catch(()=>{});throw Object.assign(Error('EMAIL_PROVIDER_UNCONFIRMED'),{deliveryUncertain:true})}
 }}
}
export function freeEmailReadiness(provider){
 if(provider?.idempotency!=='durable-job-id')return {code:'FREE_EMAIL_DURABLE_FENCE_REQUIRED',dispatch:'blocked',
  reason:'provider_window_does_not_cover_recovery_after_24_hours',required:'atomic_persistent_attempt_fence_and_operator_reconciliation'}
 return {code:'FREE_EMAIL_PROVIDER_REQUIRES_INDEPENDENT_REVIEW',dispatch:'blocked'}
}
