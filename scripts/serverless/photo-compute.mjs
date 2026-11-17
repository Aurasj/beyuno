// Native Sharp compute only. PUBLIC verification material, no SQL/Auth/Storage
// secrets. Originals are pulled from an exact authorized Edge broker, never sent
// through Netlify's 4.5MB buffered binary request gateway or stored on disk.
import {createPublicKey,verify} from 'node:crypto'
import {processPhoto} from '../private-photo/processor.mjs'
import {CHUNK_BYTES,MAX_ORIGINAL} from '../photo-ingress/crypto.mjs'
import {processingBroker,photoComputeEndpoint,photoComputeServerEndpoint,photoComputeServerPath,validProcessingJob,boundedProcessingBytes,privateImageStream,sha256} from '../photo-ingress/processing-contract.mjs'
export function createPhotoCompute(get,{version,dispatchAllowed=false,allowDraft=false,request=fetch,processor=processPhoto,now=Date.now}={}){
 const used=new Map();let active=0
 const reply=(code,status)=>Response.json({code},{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})
 return async(req,context)=>{
  if(!dispatchAllowed)return reply('PHOTO_COMPUTE_DISABLED',503)
  let input,output,raw,counted=false,transferred=false;const parts=[]
  try{
   if(get('BEYUNO_PHOTO_COMPUTE_ENABLED')!=='owner-approved')return reply('PHOTO_COMPUTE_DISABLED',503)
   const draft=allowDraft&&context?.site?.id==='00000000-0000-4000-8000-000000000018'&&context?.deploy?.published===false&&/^[a-f0-9]{24}$/.test(context?.deploy?.id??'')
   const previewUrl=draft&&req.url===`https://${context.deploy.id}--beyuno.netlify.invalid${photoComputeServerPath}`
   const allowed=req.url===photoComputeEndpoint||req.url===photoComputeServerEndpoint||previewUrl
   if(!allowed||req.method!=='POST'||req.headers.has('origin')||req.headers.get('content-type')!=='application/json')return reply('PHOTO_COMPUTE_DENIED',403)
   const jwk=JSON.parse(get('BEYUNO_PHOTO_COMPUTE_PUBLIC_KEY')??'null')
   if(!jwk||jwk.kty!=='OKP'||jwk.crv!=='Ed25519'||typeof jwk.x!=='string'||Object.keys(jwk).some(k=>!['kty','crv','x'].includes(k)))return reply('PHOTO_COMPUTE_KEY_REJECTED',503)
   raw=await boundedProcessingBytes(req,4096)
   const signature=req.headers.get('x-beyuno-signature')??''
   if(!/^[A-Za-z0-9_-]{86}$/.test(signature)||!verify(null,raw,createPublicKey({key:jwk,format:'jwk'}),Buffer.from(signature,'base64url')))return reply('PHOTO_COMPUTE_DENIED',403)
   const job=JSON.parse(raw.toString()),at=now()
   if(!validProcessingJob(job,at,version))return reply('PHOTO_COMPUTE_INPUT_REJECTED',400)
   for(const [id,expiry]of used)if(expiry<=at)used.delete(id)
   if(used.has(job.id))return reply('PHOTO_COMPUTE_REPLAY_DENIED',409)
   if(used.size>=256||active>=1)return reply('PHOTO_COMPUTE_BUSY',429)
   active++;counted=true;used.set(job.id,job.expires)
   const pulls=await Promise.allSettled(job.hashes.map(async(_hash,i)=>{
    if(req.signal.aborted||now()>=job.expires)throw Error('expired')
    const r=await request(processingBroker+i,{method:'GET',headers:{Authorization:'Bearer '+job.ticket},redirect:'error',signal:AbortSignal.any([req.signal,AbortSignal.timeout(6000)])})
    if(r.status!==200||r.headers.get('content-type')!=='application/octet-stream'){await r.body?.cancel();throw Error('broker')}
    return boundedProcessingBytes(r,CHUNK_BYTES)
   }))
   for(const item of pulls)if(item.status==='fulfilled')parts.push(item.value)
   if(pulls.some(item=>item.status==='rejected'))throw Error('broker')
   for(let i=0;i<parts.length;i++)if(parts[i].length!==Math.min(CHUNK_BYTES,job.total-i*CHUNK_BYTES)||sha256(parts[i])!==job.hashes[i])throw Error('tampered')
   input=Buffer.concat(parts)
   if(input.length!==job.total||input.length>MAX_ORIGINAL||sha256(input)!==job.hash)throw Error('tampered')
   output=await processor(input,{signal:req.signal,timeoutMs:8000})
   if(!Buffer.isBuffer(output)||output.length<4||output.length>MAX_ORIGINAL||output[0]!==255||output[1]!==216||output[2]!==255||output.at(-2)!==255||output.at(-1)!==217||req.signal.aborted||now()>=job.expires)throw Error('output')
   // Stream the already validated JPEG: up to5MB without Base64 expansion at the
   // response gateway. No originals, ticket or identity are returned or cached.
   const image=output;output=null
   const response=privateImageStream(image,{expires:job.expires,now,headers:{'X-Beyuno-Request':job.id,'X-Beyuno-Version':version,'X-Beyuno-Original-Hash':job.hash,'X-Beyuno-Image-Hash':sha256(image)},onComplete:()=>{if(counted){active=Math.max(0,active-1);counted=false}}})
   transferred=true
   return response
  }catch{return reply('PHOTO_COMPUTE_UNCONFIRMED',503)}
  finally{if(counted&&!transferred)active=Math.max(0,active-1);raw?.fill(0);input?.fill(0);output?.fill(0);for(const p of parts)p.fill(0)}
 }
}
