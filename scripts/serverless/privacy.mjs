// One operator-authorized request only, never a global deletion-queue drain.
import {timingSafeEqual} from 'node:crypto'
import {hostedPrivacy} from '../hosted-privacy.mjs'
const route='https://beyuno.example.invalid/.netlify/functions/privacy-event'
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v)
const reply=(body,status)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})
export async function runPrivacyRequest(req,env,{process=hostedPrivacy}={}){
 const token=env.BEYUNO_PRIVACY_TRIGGER_TOKEN,provided=req.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]
 if(env.BEYUNO_PRIVACY_ENABLED!=='owner-approved'||req.url!==route||req.method!=='POST'||req.headers.has('origin')
  ||!/^[a-f0-9]{64}$/.test(token??'')||!provided||!timingSafeEqual(Buffer.from(token),Buffer.from(provided)))return reply({code:'PRIVACY_DENIED'},403)
 let size=0;const chunks=[]
 try{
  if(req.headers.get('content-type')!=='application/json')throw Error()
  for await(const chunk of req.body??[]){size+=chunk.byteLength;if(size>128)throw Error();chunks.push(Buffer.from(chunk))}
  const body=JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if(!body||Object.keys(body).join(',')!=='request_id'||!uuid(body.request_id))throw Error()
  try{
   // Existing adapter rechecks ledger, worker identity, scope, session lock and
   // managed-erasure gate. No caller-selected user, object, proof or force flag.
   const result=await process(['--process',body.request_id],env)
   if(result?.state!=='retention_review'||result.erasure_complete!==false)throw Error()
   return reply({code:'PRIVACY_RETENTION_REVIEW',erasure_complete:false},200)
  }catch(error){
   const blocked=['CLOUD_ERASURE_EVIDENCE_UNAVAILABLE','privacy_quarantine_erasure_unconfirmed'].includes(error?.message)
   return reply({code:blocked?'PRIVACY_EVIDENCE_BLOCKED':'PRIVACY_OUTCOME_UNCONFIRMED',erasure_complete:false,action:'preserve_request_operator_review_no_automatic_retry'},503)
  }
 }catch{return reply({code:'PRIVACY_INPUT_REJECTED'},400)}
 finally{for(const chunk of chunks)chunk.fill(0)}
}
