// Shared wire bounds. Contains no credentials, Storage paths or private identities.
import {createHash} from 'node:crypto'
export const processingProject='exampleprojectrefabc'
export const processingBroker='https://'+processingProject+'.supabase.co/functions/v1/beyuno-photo-processing/chunks/'
export const photoComputeEndpoint='https://beyuno.example.invalid/api/private-photo/compute'
export const photoComputeServerPath='/_beyuno-photo-compute'
export const photoComputeServerEndpoint='https://beyuno.example.invalid'+photoComputeServerPath
export const processingPurpose='beyuno-photo-process-v1'
export const sha256=b=>createHash('sha256').update(b).digest('hex')
export function computeEndpoint(url){return url===photoComputeEndpoint||/^https:\/\/[a-f0-9]{24}--beyuno\.netlify\.invalid\/api\/private-photo\/compute$/.test(url)}
export function validProcessingJob(job,at,version){
 return job&&Object.keys(job).sort().join(',')==='expires,hash,hashes,id,purpose,ticket,total,version'
  &&job.purpose===processingPurpose&&job.version===version&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(job.id??'')
  &&Number.isSafeInteger(job.expires)&&job.expires>at&&job.expires<=at+30000
  &&Number.isInteger(job.total)&&job.total>0&&job.total<=5000000&&/^[a-f0-9]{64}$/.test(job.hash??'')
  &&Array.isArray(job.hashes)&&job.hashes.length===Math.ceil(job.total/2500000)&&job.hashes.every(h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h))
  &&typeof job.ticket==='string'&&/^[A-Za-z0-9_-]{100,1024}$/.test(job.ticket)
}
export async function boundedProcessingBytes(response,limit){
 const chunks=[];let count=0
 try{for await(const c of response.body??[]){count+=c.length;if(count>limit)throw Error('PHOTO_PROCESSING_LIMIT');chunks.push(Buffer.from(c))}return Buffer.concat(chunks)}
 finally{for(const c of chunks)c.fill(0);await response.body?.cancel().catch(()=>{})}
}
export function privateImageStream(bytes,{expires,now=Date.now,headers={},type='image/jpeg',onComplete=()=>{}}={}){
 let offset=0,done=false
 const clear=()=>{if(!done){done=true;bytes.fill(0);onComplete()}}
 return new Response(new ReadableStream({
  pull(controller){
   if(done)return
   if(now()>=expires){clear();controller.error(Error('PHOTO_PROCESSING_EXPIRED'));return}
   if(offset===bytes.length){clear();controller.close();return}
   const end=Math.min(offset+65536,bytes.length);controller.enqueue(new Uint8Array(bytes.subarray(offset,end)));offset=end
  },cancel:clear,
 }),{headers:{'Content-Type':type,'Cache-Control':'private, no-store','CDN-Cache-Control':'no-store','Netlify-CDN-Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',...headers}})
}
