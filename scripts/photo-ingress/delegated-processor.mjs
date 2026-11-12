// Existing ingress processor port. No original/ciphertext, IDs, SQL password,
// Storage URL or key enters the small signed Netlify invocation body.
import {createPrivateKey,sign,randomUUID} from 'node:crypto'
import {photoComputeEndpoint,computeEndpoint,processingPurpose,sha256,boundedProcessingBytes} from './processing-contract.mjs'
import {MAX_ORIGINAL} from './crypto.mjs'
export function createDelegatedPhotoProcessor({keys,get,version,endpoint=photoComputeEndpoint,request=fetch,now=Date.now}){
 if(!computeEndpoint(endpoint)||typeof version!=='string'||!version.length)throw Error('PHOTO_PROCESSOR_CONFIGURATION_REJECTED')
 return async(input,{signal,claim}={})=>{
  if(!Buffer.isBuffer(input)||input.length<1||input.length>MAX_ORIGINAL||!claim||claim.hash!==sha256(input)||claim.total!==input.length||signal?.aborted)throw Error('PHOTO_PROCESSOR_INPUT_REJECTED')
  let raw,output
  try{
   const jwk=JSON.parse(get('BEYUNO_EDGE_PHOTO_PRIVATE_KEY')??'null')
   if(!jwk||jwk.kty!=='OKP'||jwk.crv!=='Ed25519'||!jwk.d)throw Error('key')
   const expires=Math.min(now()+25000,claim.expires)
   const id=randomUUID(),ticket=keys.processingTicket(claim,expires)
   raw=Buffer.from(JSON.stringify({id,expires,version,purpose:processingPurpose,total:claim.total,hash:claim.hash,hashes:claim.hashes,ticket}))
   if(raw.length>4096)throw Error('input')
   const signature=sign(null,raw,createPrivateKey({key:jwk,format:'jwk'})).toString('base64url')
   const r=await request(endpoint,{method:'POST',headers:{'Content-Type':'application/json','X-Beyuno-Signature':signature},body:raw,redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000)})
   if(r.status!==200||r.headers.get('content-type')!=='image/jpeg'||r.headers.get('x-beyuno-request')!==id||r.headers.get('x-beyuno-version')!==version||r.headers.get('x-beyuno-original-hash')!==claim.hash){await r.body?.cancel();throw Error('response')}
   output=await boundedProcessingBytes(r,MAX_ORIGINAL)
   if(output.length<4||sha256(output)!==r.headers.get('x-beyuno-image-hash')||output[0]!==255||output[1]!==216||output[2]!==255||output.at(-2)!==255||output.at(-1)!==217||now()>=expires||signal?.aborted)throw Error('output')
   const result=output;output=null;return result
  }catch{throw Error('PHOTO_PROCESSING_UNCONFIRMED')}
  finally{raw?.fill(0);output?.fill(0)}
 }
}
