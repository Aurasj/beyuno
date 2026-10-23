// Reviewed Mailpit v1.31.3 protocol. Raw GET does not mark a message read.
import assert from 'node:assert/strict'
import {hash,freeze} from './manifest.mjs'
import {INBOX,mailboxFor,confirmationFromMessage} from './auth-mail.mjs'
const safeId=/^[A-Za-z0-9_-]{1,128}$/
export function expectedDeliveries(run){
 const expected=[]
 for(const e of run.events.filter(e=>e.kind==='request-intent'&&['signup','recover'].includes(e.data.target.kind))){
  const ack=run.events.find(a=>a.kind==='request-acknowledged'&&a.data.id===e.data.id)
  assert.ok(ack&&ack.data.status===200,'MAIL_DISPATCH_UNCONFIRMED')
  const kind=e.data.target.kind==='signup'?'signup':'recovery',email=e.data.subject.email
  assert.ok(run.plan.some(p=>p.email===email),'MAIL_SUBJECT_REJECTED');assert.ok(!expected.some(x=>x.email===email&&x.kind===kind),'DUPLICATE_MAIL_REQUEST')
  expected.push({email,kind})
 }
 return expected
}
function mimeHeaders(raw){
 const split=raw.indexOf('\r\n\r\n');assert.ok(split>=0&&split<32768,'MAIL_HEADERS_REJECTED')
 const headers={}
 for(const line of raw.slice(0,split).replace(/\r\n[ \t]+/g,' ').split('\r\n')){
  const at=line.indexOf(':');assert.ok(at>0,'MAIL_HEADER_REJECTED');const key=line.slice(0,at).toLowerCase()
  ;(headers[key]??=[]).push(line.slice(at+1).trim())
 }
 return {headers,body:raw.slice(split+4)}
}
export function decodeMail(raw,summary){
 assert.ok(typeof raw==='string'&&Buffer.byteLength(raw)<=262144,'MAIL_SIZE_REJECTED')
 const {headers}=mimeHeaders(raw),recipient=summary.To?.map(a=>a.Address)
 assert.equal(recipient?.length,1,'MAIL_RECIPIENT_REJECTED')
 assert.equal(headers.to?.length,1,'MAIL_RECIPIENT_REJECTED')
 const addresses=headers.to[0].match(/[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+/g);assert.deepEqual(addresses,recipient,'MAIL_RECIPIENT_REJECTED')
 assert.ok(!headers.cc&&!headers.bcc&&!summary.Cc?.length&&!summary.Bcc?.length,'MAIL_RECIPIENT_REJECTED')
 const texts=[]
 function parse(part,depth=0){
  assert.ok(depth<=3&&texts.length<=8,'MAIL_PARTS_REJECTED');const {headers:h,body}=mimeHeaders(part)
  assert.ok(!h['content-disposition']?.some(v=>/attachment|filename/i.test(v)),'MAIL_ATTACHMENTS_REJECTED')
  const type=h['content-type']?.[0]??'text/plain',boundary=type.match(/boundary=(?:"([A-Za-z0-9'()+_,./:=?-]{1,80})"|([A-Za-z0-9'()+_,./:=?-]{1,80}))/i)
  if(/^multipart\/(?:alternative|mixed)\b/i.test(type)){
   assert.ok(boundary,'MAIL_BOUNDARY_REJECTED');const pieces=body.split('--'+(boundary[1]??boundary[2]));assert.ok(pieces.length<=10,'MAIL_PARTS_REJECTED')
   for(const p of pieces.slice(1)){if(p.startsWith('--'))break;assert.ok(p.startsWith('\r\n'));parse(p.slice(2),depth+1)}return
  }
  assert.match(type,/^text\/(?:plain|html)(?:;|$)/i,'MAIL_TYPE_REJECTED')
  if(/charset=/i.test(type))assert.match(type,/charset="?(?:utf-8|us-ascii)"?(?:;|$)/i,'MAIL_CHARSET_REJECTED')
  let decoded=body;const encoding=h['content-transfer-encoding']?.[0]?.toLowerCase()??'7bit'
  if(encoding==='quoted-printable'){
   const bytes=body.replace(/=\r\n/g,'');assert.ok(!/=(?![a-fA-F0-9]{2})/.test(bytes),'MAIL_ENCODING_REJECTED')
   decoded=Buffer.from(bytes.replace(/=([a-fA-F0-9]{2})/g,(_,v)=>String.fromCharCode(parseInt(v,16))),'latin1').toString('utf8')
  }else if(encoding==='base64'){
   const value=body.replace(/\r\n/g,'').trim();assert.match(value,/^[A-Za-z0-9+/]*={0,2}$/);decoded=Buffer.from(value,'base64').toString('utf8')
  }else assert.ok(['7bit','8bit'].includes(encoding),'MAIL_ENCODING_REJECTED')
  texts.push(decoded)
 }
 parse(raw)
 return {mailbox:mailboxFor(recipient[0]),id:summary.ID,date:summary.Created,header:{To:recipient},body:{text:texts.join('\n')}}
}
export function createMailpit({journal,verifyRuntime,fetchImpl=fetch}){
 const links=new Map()
 async function request(path,{signal,method='GET',body}={}){
  await verifyRuntime();assert.ok(!signal?.aborted,'MAIL_INTERRUPTED')
  const response=await fetchImpl(INBOX+path,{method,redirect:'error',signal:AbortSignal.any([...(signal?[signal]:[]),AbortSignal.timeout(3000)]),...(body?{headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})})
  return response
 }
 async function json(path,signal){const response=await request(path,{signal});assert.equal(response.status,200,'MAIL_READ_FAILED');const text=await response.text();assert.ok(text.length<=524288,'MAIL_RESPONSE_TOO_LARGE');return JSON.parse(text)}
 async function inventory({signal,record=true}={}){
  const run=journal.read().current,expected=expectedDeliveries(run)
  const summary=await json('/api/v1/messages?start=0&limit=50',signal)
  assert.ok(Number.isSafeInteger(summary.total)&&summary.total>=0&&summary.total<=4,'UNEXPECTED_GLOBAL_MAIL')
  assert.equal(summary.start,0,'MAIL_PAGINATION_REJECTED');assert.ok(Array.isArray(summary.messages),'MAIL_INVENTORY_REQUIRED')
  assert.equal(summary.messages.length,summary.total,'MAIL_INVENTORY_INCOMPLETE')
  assert.equal(summary.messages_count,summary.total,'MAIL_INVENTORY_INCOMPLETE')
  const known=run.events.filter(e=>e.kind==='mail-evidence').map(e=>e.data),resources=[],seen=new Set(),pairs=new Set()
  for(const meta of summary.messages){
   assert.match(meta.ID,safeId);assert.ok(!seen.has(meta.ID),'DUPLICATE_MAIL_ID');seen.add(meta.ID)
   assert.ok(meta.Attachments===0&&!meta.Cc?.length&&!meta.Bcc?.length,'MAIL_RECIPIENT_REJECTED')
   assert.ok(meta.To?.length===1&&expected.some(x=>x.email===meta.To[0].Address),'UNEXPECTED_MAIL_RECIPIENT')
   const recipient=meta.To[0].Address
   const response=await request('/api/v1/message/'+meta.ID+'/raw',{signal});assert.equal(response.status,200,'MAIL_READ_FAILED')
   const raw=await response.text(),message=decodeMail(raw,meta)
   const valid=[]
   for(const item of expected.filter(e=>e.email===recipient)){
    try{valid.push({...confirmationFromMessage(message,{email:recipient,startedAt:run.startedAt,type:item.kind}),kind:item.kind})}catch{/* never echo message/token-bearing parse errors */}
   }
   assert.equal(valid.length,1,'MAIL_LINK_PROVENANCE_REJECTED');const value=valid[0],pair=recipient+':'+value.kind
   assert.ok(!pairs.has(pair),'DUPLICATE_MAIL_DELIVERY');pairs.add(pair)
   const enrollment=run.events.find(e=>e.kind==='enrollment-ack'&&e.data.email===recipient)?.data
   assert.ok(enrollment,'MAIL_IDENTITY_NOT_ENROLLED')
   const resource={...value.evidence,digest:hash({linkEvidence:value.evidence.digest,messageDigest:hash(raw)}),ownerId:enrollment.userId,type:value.kind}
   const prior=known.find(k=>k.id===resource.id)
   if(prior)assert.deepEqual(prior,resource,'MAIL_EVIDENCE_CHANGED')
   else{
    assert.ok(!['cleaning','uncertain','failed','awaiting_cleanup'].includes(run.status),'LATE_MAIL_DELIVERY')
    if(record)journal.append('running','mail-evidence',resource)
   }
   links.set(resource.id,value.url);resources.push(resource)
  }
  const deleted=new Set(run.events.filter(e=>e.kind==='cleanup-intent'&&e.data.target.kind==='mail-message').map(e=>e.data.target.id))
  for(const old of known)assert.ok(resources.some(r=>r.id===old.id)||deleted.has(old.id),'MAIL_DISAPPEARED_WITHOUT_INTENT')
  const accounted=new Set([...resources.map(r=>r.recipient+':'+r.type),...known.filter(r=>deleted.has(r.id)).map(r=>r.recipient+':'+r.type)])
  assert.equal(accounted.size,expected.length,'MAIL_DELIVERY_PENDING')
  return freeze({resources:resources.sort((a,b)=>a.id.localeCompare(b.id)),digest:hash(resources)})
 }
 return Object.freeze({inventory,async confirmation({email,type,seen=[],signal}){
  const value=await inventory({signal});const own=value.resources.filter(r=>r.recipient===email&&r.type===type&&!seen.includes(r.messageId))
  assert.equal(own.length,1,'EXACT_MAIL_DELIVERY_REQUIRED');return {url:links.get(own[0].id),evidence:own[0]}
 },async deleteMessage({target,signal}){
  const known=journal.read().current.events.find(e=>e.kind==='mail-evidence'&&e.data.id===target.id)?.data
  assert.ok(known&&known.digest===target.digest&&known.messageId===target.messageId&&known.recipient===target.recipient,'MAIL_OWNERSHIP_REQUIRED')
  assert.match(target.messageId,safeId);assert.ok(target.messageId!=='latest','MAIL_ID_REJECTED')
  const intent=journal.read().current.events.filter(e=>e.kind==='cleanup-intent').at(-1)?.data.target
  assert.ok(intent?.id===target.id&&intent.kind==='mail-message','EXACT_MAIL_CLEANUP_INTENT_REQUIRED')
  // Mailpit treats absent/empty IDs as delete-all. This fixed nonempty body is mandatory.
  const response=await request('/api/v1/messages',{signal,method:'DELETE',body:{IDs:[target.messageId]}})
  assert.equal(response.status,200,'MAIL_CLEANUP_UNCONFIRMED')
  const after=await inventory({signal});assert.ok(!after.resources.some(r=>r.id===target.id),'MAIL_STILL_PRESENT')
 }})
}
