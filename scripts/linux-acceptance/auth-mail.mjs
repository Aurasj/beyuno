// No global purge, latest-message alias, or arbitrary URL fetching.
import assert from 'node:assert/strict'
import {callbackTarget} from './auth-requests.mjs'
import {hash,freeze} from './manifest.mjs'
export const INBOX='http://127.0.0.1:56324'
export function mailboxFor(email){
 assert.match(email,/^lxe2e\.[a-f0-9-]{36}\.[01]@linux-fresh\.invalid$/,'MAIL_NAMESPACE_REJECTED')
 return email.split('@')[0]
}
export function confirmationFromMessage(message,{email,startedAt,type,seen=[]}){
 const mailbox=mailboxFor(email)
 assert.equal(message.mailbox,mailbox,'MAILBOX_REJECTED')
 assert.match(message.id,/^[A-Za-z0-9_-]{1,128}$/,'MAIL_ID_REJECTED');assert.ok(!seen.includes(message.id),'MAIL_REPLAY_REJECTED')
 assert.ok(Number.isFinite(Date.parse(message.date))&&Date.parse(message.date)>=Date.parse(startedAt),'STALE_MAIL_REJECTED')
 assert.deepEqual(message.header?.To,[email],'MAIL_RECIPIENT_REJECTED')
 const text=[message.body?.text??'',message.body?.html??''].join('\n').replaceAll('&amp;','&')
 const candidates=[...new Set(text.match(/https?:\/\/[^\s<>"']+/g)??[])]
 const links=candidates.filter(v=>{try{return new URL(v).pathname==='/auth/v1/verify'}catch{return false}})
 assert.equal(links.length,1,'EXACT_CONFIRMATION_LINK_REQUIRED')
 const url=callbackTarget(links[0],type)
 return {url,evidence:freeze({kind:'mail-message',id:hash({mailbox,messageId:message.id}),messageId:message.id,recipient:email,createdAt:message.date,mailbox,digest:hash({mailbox,id:message.id,date:message.date,recipient:email,link:hash(url)})})}
}
// Called only after the cleanup adapter has matched the complete journal certificate.
export function createExactMailDelete({fetchImpl=fetch,verifyRuntime}){
 return async function deleteMessage({target,signal}){
  const mailbox=mailboxFor(target.recipient)
  assert.equal(target.mailbox,mailbox,'MAILBOX_REJECTED');assert.match(target.messageId,/^[A-Za-z0-9_-]{1,128}$/,'MAIL_ID_REJECTED')
  assert.equal(target.id,hash({mailbox,messageId:target.messageId}),'MAIL_CERTIFICATE_REJECTED')
  await verifyRuntime();assert.ok(!signal?.aborted,'MAIL_CLEANUP_INTERRUPTED')
  const path='/api/v1/mailbox/'+mailbox+'/'+target.messageId
  const options={redirect:'error',signal:AbortSignal.any([...(signal?[signal]:[]),AbortSignal.timeout(3000)])}
  const response=await fetchImpl(INBOX+path,{...options,method:'DELETE'})
  assert.ok([200,204].includes(response.status),'EXACT_MAIL_CLEANUP_UNCONFIRMED')
  await verifyRuntime()
  const absent=await fetchImpl(INBOX+path,{...options,method:'GET'})
  assert.equal(absent.status,404,'MAIL_STILL_PRESENT')
 }
}
export function createLocalInbox({fetchImpl=fetch,verifyRuntime,now=()=>Date.now()}={}){
 return Object.freeze({
  async confirmation({email,startedAt,type,seen=[],signal,timeoutMs=15000}){
   const mailbox=mailboxFor(email),deadline=now()+timeoutMs
   async function get(path){
    await verifyRuntime();assert.ok(!signal?.aborted,'INBOX_INTERRUPTED')
    const response=await fetchImpl(INBOX+path,{method:'GET',redirect:'error',signal:AbortSignal.any([...(signal?[signal]:[]),AbortSignal.timeout(3000)])})
    assert.equal(response.status,200,'INBOX_READ_FAILED')
    const text=await response.text();assert.ok(text.length<=262144,'INBOX_RESPONSE_TOO_LARGE');return JSON.parse(text)
   }
   while(now()<deadline){
    const list=await get('/api/v1/mailbox/'+mailbox);assert.ok(Array.isArray(list)&&list.length<=32,'INBOX_INVENTORY_REJECTED')
    const fresh=list.filter(m=>!seen.includes(m.id)&&Date.parse(m.date)>=Date.parse(startedAt))
    assert.ok(fresh.length<=1,'AMBIGUOUS_CONFIRMATION_MAIL')
    if(fresh.length){assert.match(fresh[0].id,/^[A-Za-z0-9_-]{1,128}$/);return confirmationFromMessage(await get('/api/v1/mailbox/'+mailbox+'/'+fresh[0].id),{email,startedAt,type,seen})}
    await new Promise((resolve,reject)=>{const abort=()=>{clearTimeout(timer);reject(Error('INBOX_INTERRUPTED'))};const timer=setTimeout(()=>{signal?.removeEventListener('abort',abort);resolve()},100);signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort()})
   }
   throw Error('INBOX_DELIVERY_UNCONFIRMED')
  },
 })
}
