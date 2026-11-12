// Only current processing leases can read original chunks. No signed Storage URL,
// key export, browser Auth-token forwarding, bucket traversal or permission bypass.
import {normalizeHostedRequest} from '../supabase-edge/routing.mjs'
import {CHUNK_BYTES} from './crypto.mjs'
import {sha256,privateImageStream} from './processing-contract.mjs'
export function createProcessingBroker({dispatchAllowed=false,keys,journal,quarantine,now=Date.now}){
 const reply=(code,status)=>Response.json({code,physical_erasure_verified:false},{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})
 return async req=>{
  if(!dispatchAllowed)return reply('PHOTO_PROCESSING_DISABLED',503)
  let packet,plain
  try{
   req=normalizeHostedRequest(req,'photo-processing',{project:'exampleprojectrefabc',component:'photo-processing'})
   const path=new URL(req.url).pathname,index=path.match(/^\/functions\/v1\/beyuno-photo-processing\/chunks\/([01])$/)?.[1]
   if(req.method!=='GET'||req.headers.has('origin')||req.body!==null||index===undefined)return reply('PHOTO_PROCESSING_DENIED',403)
   const token=req.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_-]{100,1024})$/)?.[1]
   if(!token)return reply('PHOTO_PROCESSING_DENIED',403)
   const scope=keys.readProcessingTicket(token),actor={user:scope.user,session:scope.session},job=await journal.read(scope.id,actor),i=Number(index)
   if(!job||job.state!=='processing'||job.fence!==scope.fence||i>=job.chunks.length||job.chunks[i].state!=='received')throw Error('scope')
   await journal.assertProcessing(scope.id,actor,scope.fence,now())
   packet=await quarantine.get(job.chunks[i].key)
   if(packet.length>CHUNK_BYTES+28||sha256(packet)!==job.chunks[i].cipherHash)throw Error('tampered')
   plain=keys.decrypt(job,i,packet)
   if(plain.length!==Math.min(CHUNK_BYTES,job.total-i*CHUNK_BYTES)||sha256(plain)!==job.hashes[i])throw Error('tampered')
   // Revalidate after I/O, including account/session revocation, deletion,
   // gallery revision, expired reservation and exact processing generation.
   await journal.assertProcessing(scope.id,actor,scope.fence,now())
   if(now()>=scope.expires)throw Error('expired')
   const bytes=plain;plain=null
   return privateImageStream(bytes,{expires:scope.expires,now,type:'application/octet-stream'})
  }catch{return reply('PHOTO_PROCESSING_DENIED',403)}
  finally{packet?.fill(0);plain?.fill(0)}
 }
}
