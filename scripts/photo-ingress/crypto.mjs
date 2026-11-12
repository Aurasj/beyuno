import {createCipheriv,createDecipheriv,randomBytes,createHmac} from 'node:crypto'
export const MAX_ORIGINAL=5_000_000,CHUNK_BYTES=2_500_000,LEASE_MS=600_000
export const BINDING_VERSION='beyuno-quarantine-v1'
export function binding(job){return JSON.stringify([BINDING_VERSION,job.id,job.user,job.session,job.total,job.hash,job.hashes,job.revision,job.action,job.slot,job.expires])}
function seal(key,plaintext,aad){
  const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,nonce)
  cipher.setAAD(Buffer.from(aad))
  return Buffer.concat([nonce,cipher.update(plaintext),cipher.final(),cipher.getAuthTag()])
}
function open(key,packet,aad){
  if(!Buffer.isBuffer(packet)||packet.length<28)throw Error('INGRESS_TAMPERED')
  const d=createDecipheriv('aes-256-gcm',key,packet.subarray(0,12));d.setAAD(Buffer.from(aad));d.setAuthTag(packet.subarray(-16))
  let partial
  try{partial=d.update(packet.subarray(12,-16));return Buffer.concat([partial,d.final()])}
  catch{throw Error('INGRESS_TAMPERED')}finally{partial?.fill(0)}
}
export function createIngressKeys(master,{now=Date.now}={}){
  if(!Buffer.isBuffer(master)||master.length!==32)throw Error('INGRESS_KEY_REQUIRED')
  const kek=Buffer.from(master)
  const ticketKey=createHmac('sha256',kek).update('beyuno-processing-read-ticket-v1').digest()
  let destroyed=false
  const available=()=>{if(destroyed)throw Error('INGRESS_KEY_REQUIRED')}
  return {
    wrap(job){available();const key=randomBytes(32);try{return seal(kek,key,binding(job)).toString('base64')}finally{key.fill(0)}},
    encrypt(job,index,bytes){available();const key=open(kek,Buffer.from(job.wrapped,'base64'),binding(job));try{return seal(key,bytes,binding(job)+':'+index)}finally{key.fill(0)}},
    decrypt(job,index,packet){available();const key=open(kek,Buffer.from(job.wrapped,'base64'),binding(job));try{return open(key,packet,binding(job)+':'+index)}finally{key.fill(0)}},
    // Opaque, server-to-server, one-upload read scope. No KEK/DEK or browser
    // Auth token leaves Supabase. SQL session/fence checks still gate every read.
    processingTicket(job,expires){
      available()
      // Installed56 deliberately omits processing_until from its JSON. Never
      // invent it: the broker rechecks the actual SQL lease before/after I/O.
      if(job.state!=='processing'||!Number.isSafeInteger(expires)||expires<=now()||expires>now()+30000||expires>job.expires)throw Error('INGRESS_SCOPE_REJECTED')
      return seal(ticketKey,Buffer.from(JSON.stringify({id:job.id,user:job.user,session:job.session,fence:job.fence,expires})), 'beyuno-processing-read-ticket-v1').toString('base64url')
    },
    readProcessingTicket(token){
      available();if(typeof token!=='string'||!/^[A-Za-z0-9_-]{100,1024}$/.test(token))throw Error('INGRESS_SCOPE_REJECTED')
      const plain=open(ticketKey,Buffer.from(token,'base64url'),'beyuno-processing-read-ticket-v1')
      try{
        const v=JSON.parse(plain.toString()),uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
        if(Object.keys(v).sort().join(',')!=='expires,fence,id,session,user'||![v.id,v.user,v.session].every(x=>typeof x==='string'&&uuid.test(x))||!Number.isSafeInteger(v.fence)||v.fence<1||!Number.isSafeInteger(v.expires)||v.expires<=now()||v.expires>now()+30000)throw Error('INGRESS_SCOPE_REJECTED')
        return v
      }finally{plain.fill(0)}
    },
    destroy(){destroyed=true;kek.fill(0);ticketKey.fill(0)},
  }
}
