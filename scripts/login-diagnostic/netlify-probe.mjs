// Optional isolated draft-only diagnostic. Never part of netlify/functions/.
import {timingSafeEqual} from 'node:crypto'
import {RestrictedClient,project} from '../serverless/postgres.mjs'
import {diagnose,optionsFor} from './probe.mjs'
export function createDraftProbe({ClientClass=RestrictedClient,inspect=diagnose,configure=optionsFor}={}){
 return async(req,context,env)=>{
  const reply=(body,status)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; sandbox"}})
  try{
   const url=new URL(req.url),nonce=env.BEYUNO_DB_DIAGNOSTIC_NONCE,provided=req.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]
   if(context?.site?.id!=='00000000-0000-4000-8000-000000000017'||context?.deploy?.context!=='deploy-preview'||context?.deploy?.published===true||!/^[a-f0-9]{24}--beyuno\.netlify\.invalid$/.test(url.hostname)
    ||url.protocol!=='https:'||url.pathname!=='/.netlify/functions/beyuno-login-probe'||url.search||url.hash||req.method!=='GET'||req.body!==null||req.headers.has('origin')
    ||env.BEYUNO_DB_DIAGNOSTIC_ENABLED!=='owner-approved'||!/^[a-f0-9]{64}$/.test(nonce??'')||!provided||!timingSafeEqual(Buffer.from(nonce),Buffer.from(provided))
    ||['BEYUNO_MATCHING_ENABLED','BEYUNO_MATCHING_PUBLICATION_ENABLED','BEYUNO_PHOTO_FUNCTIONS_ENABLED','BEYUNO_INGRESS_ENABLED','BEYUNO_SAFETY_EMAIL_ENABLED','BEYUNO_PUSH_ENABLED'].some(k=>Object.hasOwn(env,k)))return reply({code:'DIAGNOSTIC_DENIED'},403)
   // Deliberately one fixed LOGIN. Other role probes need separate reviewed scope.
   if(env.BEYUNO_MATCHING_USER!=='beyuno_matching_login.'+project)throw Error()
   const options=await configure({project,host:env.BEYUNO_MATCHING_HOST,mode:env.BEYUNO_MATCHING_CONNECTION_MODE,port:5432,database:'postgres',password:env.BEYUNO_MATCHING_PASSWORD},'beyuno_matching_login',env)
   const result=await inspect(new ClientClass(options),'beyuno_matching_login')
   return reply(result,result.code==='BCRED_CONNECTION_READONLY_VERIFIED'?200:503)
  }catch{return reply({code:'DIAGNOSTIC_CONFIGURATION_OR_RUNTIME_FAILED',business_dispatch:'not_reached'},503)}
 }
}
