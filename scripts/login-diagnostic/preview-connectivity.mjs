// Disabled connectivity only; no deployment, business RPCs or credential writes.
import {timingSafeEqual} from 'node:crypto'
import {RestrictedClient,project,sessionHost} from '../serverless/postgres.mjs'
import {diagnose,optionsFor} from './probe.mjs'
export const previewSpecs={
 beyuno_matching_login:{name:'matching',host:'BEYUNO_MATCHING_HOST',mode:'BEYUNO_MATCHING_CONNECTION_MODE',port:'BEYUNO_MATCHING_PORT',user:'BEYUNO_MATCHING_USER',password:'BEYUNO_MATCHING_PASSWORD'},
 beyuno_photo_login:{name:'photo',host:'BEYUNO_PHOTO_DB_HOST',mode:'BEYUNO_PHOTO_DB_CONNECTION_MODE',port:'BEYUNO_PHOTO_DB_PORT',user:'BEYUNO_PHOTO_DB_USER',password:'BEYUNO_PHOTO_DB_PASSWORD'},
 beyuno_ingress_login:{name:'ingress',host:'BEYUNO_INGRESS_DB_HOST',mode:'BEYUNO_INGRESS_DB_CONNECTION_MODE',port:'BEYUNO_INGRESS_DB_PORT',user:'BEYUNO_INGRESS_DB_USER',password:'BEYUNO_INGRESS_DB_PASSWORD'},
 beyuno_ingress_cleanup_login:{name:'cleanup',host:'BEYUNO_INGRESS_DB_HOST',mode:'BEYUNO_INGRESS_DB_CONNECTION_MODE',port:'BEYUNO_INGRESS_DB_PORT',user:'BEYUNO_INGRESS_CLEANUP_DB_USER',password:'BEYUNO_INGRESS_CLEANUP_DB_PASSWORD'},
}
const controls=['BEYUNO_DB_DIAGNOSTIC_ENABLED','BEYUNO_DB_DIAGNOSTIC_NONCE','BEYUNO_DB_DIAGNOSTIC_EXPIRES_AT']
const validControls=(nonce,expiresAt,now)=>/^[a-f0-9]{64}$/.test(nonce??'')&&typeof expiresAt==='string'
 && Number.isFinite(Date.parse(expiresAt))&&new Date(expiresAt).toISOString()===expiresAt
 && Date.parse(expiresAt)>now&&Date.parse(expiresAt)-now<=30*60*1000

// Future deployment API body only, kept in process memory. Never serialize/log it.
// This function has no network client and cannot create or modify a deploy.
export async function preparePreviewEnvironment(login,config,{nonce,expiresAt,now=Date.now(),env=process.env}){
 const spec=previewSpecs[login]
 if(!spec||!validControls(nonce,expiresAt,now))throw Error('PREVIEW_ENVIRONMENT_REJECTED')
 await optionsFor(config,login,env)
 const values={
  [spec.host]:sessionHost,[spec.mode]:'session',[spec.port]:'5432',[spec.user]:login+'.'+project,[spec.password]:config.password,
  BEYUNO_DB_DIAGNOSTIC_ENABLED:'owner-approved',BEYUNO_DB_DIAGNOSTIC_NONCE:nonce,BEYUNO_DB_DIAGNOSTIC_EXPIRES_AT:expiresAt,
 }
 return Object.entries(values).map(([key,value])=>({key,value,is_secret:[spec.password,'BEYUNO_DB_DIAGNOSTIC_NONCE'].includes(key),scopes:['functions']}))
}

export function createConnectivityProbe(login,{ClientClass=RestrictedClient,inspect=diagnose,configure=optionsFor,now=Date.now}={}){
 if(!Object.hasOwn(previewSpecs,login))throw Error('FIXED_LOGIN_REQUIRED')
 const spec=previewSpecs[login],allowed=new Set([...controls,...['host','mode','port','user','password'].map(k=>spec[k])])
 return async(req,context,env)=>{
  const reply=(value,status)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; sandbox"}})
  try{
   const url=new URL(req.url),deploy=context?.deploy,nonce=env.BEYUNO_DB_DIAGNOSTIC_NONCE
   const supplied=req.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]
   if(context?.site?.id!=='00000000-0000-4000-8000-000000000017'||deploy?.published!==false
    ||!['deploy-preview','dev'].includes(deploy?.context)||!/^[a-f0-9]{24}$/.test(deploy?.id??'')
    ||url.hostname!==deploy.id+'--beyuno.netlify.invalid'||url.protocol!=='https:'||url.port||url.username||url.password
    ||url.pathname!=='/.netlify/functions/beyuno-db-'+spec.name+'-probe'||url.search||url.hash
    ||req.method!=='GET'||req.body!==null||req.headers.has('origin')
    ||env.BEYUNO_DB_DIAGNOSTIC_ENABLED!=='owner-approved'||!validControls(nonce,env.BEYUNO_DB_DIAGNOSTIC_EXPIRES_AT,now())
    ||!supplied||!timingSafeEqual(Buffer.from(nonce),Buffer.from(supplied))
    ||Object.keys(env).some(k=>k.startsWith('BEYUNO_')&&!allowed.has(k)))return reply({code:'PREVIEW_CONNECTIVITY_DENIED',business_dispatch:'not_reached'},403)
   if(env[spec.user]!==login+'.'+project||env[spec.port]!=='5432')throw Error()
   const config={project,host:env[spec.host],mode:env[spec.mode],port:5432,database:'postgres',password:env[spec.password]}
   const options=await configure(config,login,env)
   const result=await inspect(new ClientClass(options),login)
   return reply({...result,runtime:process.version},result.code==='BCRED_CONNECTION_READONLY_VERIFIED'?200:503)
  }catch{return reply({code:'PREVIEW_CONNECTIVITY_CONFIGURATION_OR_RUNTIME_FAILED',business_dispatch:'not_reached'},503)}
 }
}
