// Server only. No logs, redirects, caller-supplied payloads or arbitrary endpoints.
import assert from 'node:assert/strict'
import {createECDH} from 'node:crypto'
import webpush from 'web-push'
export const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v)
export function validateEndpoint(value){
 assert.ok(typeof value==='string'&&value.length<=2048)
 const u=new URL(value)
 assert.ok(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.hash&&u.pathname!=='/')
 assert.ok(['fcm.googleapis.com','updates.push.services.mozilla.com'].includes(u.hostname)||/^[a-z0-9-]+\.push\.apple\.com$/.test(u.hostname),'PUSH_PROVIDER_REJECTED')
 assert.equal(u.href,value,'PUSH_ENDPOINT_NONCANONICAL')
 return value
}
export function validateKeys(keys){
 assert.deepEqual(Object.keys(keys).sort(),['privateKey','publicKey','subject'])
 assert.match(keys.privateKey,/^[A-Za-z0-9_-]{43}$/);assert.match(keys.publicKey,/^B[A-Za-z0-9_-]{86}$/)
 const curve=createECDH('prime256v1');curve.setPrivateKey(Buffer.from(keys.privateKey,'base64url'))
 assert.equal(curve.getPublicKey().toString('base64url'),keys.publicKey)
 const subject=new URL(keys.subject);assert.ok(['https:','mailto:'].includes(subject.protocol)&&subject.hostname!=='localhost'&&!subject.username&&!subject.password&&!subject.hash&&subject.href===keys.subject,'PUSH_CONTACT_REQUIRED')
 return keys
}
export function validateJob(job){
 assert.deepEqual(Object.keys(job).sort(),['attempts','auth','binding','endpoint','expires_at','id','lease','p256dh'])
 for(const field of ['id','lease','binding'])assert.ok(uuid(job[field]))
 validateEndpoint(job.endpoint);assert.match(job.p256dh,/^B[A-Za-z0-9_-]{86}$/);assert.match(job.auth,/^[A-Za-z0-9_-]{22}$/)
 const curve=createECDH('prime256v1');curve.generateKeys();curve.computeSecret(Buffer.from(job.p256dh,'base64url'))
 assert.ok(Number.isFinite(Date.parse(job.expires_at))&&Number.isInteger(job.attempts)&&job.attempts>=1&&job.attempts<=4)
 return job
}
export function createSender(keys,{send=webpush.sendNotification,now=Date.now}={}){
 validateKeys(keys)
 return async job=>{
  validateJob(job)
  const ttl=Math.min(300,Math.floor((Date.parse(job.expires_at)-now())/1000))
  if(ttl<1)return {result:'failed',delay:30}
  try{
   const response=await send({endpoint:job.endpoint,keys:{p256dh:job.p256dh,auth:job.auth}},JSON.stringify({v:1,id:job.id,binding:job.binding}),
    {TTL:ttl,timeout:8000,contentEncoding:'aes128gcm',urgency:'normal',vapidDetails:keys})
   if(response.statusCode!==201)return {result:'uncertain',delay:30}
   return {result:'accepted',delay:30}
  }catch(error){
   const status=error?.statusCode
   if(status===404||status===410)return {result:'invalid',delay:30}
   if(status===429||status>=500&&status<=599){
    const base=Math.min(120,30*2**(job.attempts-1)),retry=Number(error.headers?.['retry-after'])
    return {result:'retry',delay:Math.max(base,Number.isFinite(retry)?Math.min(120,Math.max(1,Math.ceil(retry))):base)}
   }
   // Transport failures may have committed at the provider. Do not auto-retry.
   return {result:typeof status==='number'?'failed':'uncertain',delay:30}
  }
 }
}
