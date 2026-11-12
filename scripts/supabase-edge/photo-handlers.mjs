// Separate ingress/broker adapters. Deployment builder ALWAYS compiles them off
// while hosted processing and physical-erasure gates remain unresolved.
import {RestrictedPool} from '../serverless/postgres.mjs'
import {runIngress,ingressConfig} from '../photo-ingress/runtime.mjs'
import {ingressVerifier} from '../photo-ingress/auth.mjs'
import {createIngressKeys} from '../photo-ingress/crypto.mjs'
import {createIngressDatabase} from '../photo-ingress/database.mjs'
import {createQuarantineStorage} from '../photo-ingress/storage.mjs'
import {createProcessingBroker} from '../photo-ingress/processing-broker.mjs'
import {createDelegatedPhotoProcessor} from '../photo-ingress/delegated-processor.mjs'
import {approvedBackendLedgers} from '../serverless/ledger.mjs'
import historical from '../photo-ingress/ledger.json' with {type:'json'}
import {version as migrationVersion,filename,sha256} from '../photo-ingress/candidate.mjs'
import {normalizeHostedRequest} from './routing.mjs'
const origin='https://beyuno.example.invalid',caPath='/beyuno-edge/trusted-ca.pem'
const names=['DB_HOST','DB_USER','DB_PASSWORD','DB_CONNECTION_MODE','DB_PORT','KEK','STORAGE_SECRET_KEY','PUBLISHABLE_KEY']
const reply=(code,status)=>Response.json({code,business_dispatch:'not_reached',physical_erasure_verified:false},{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})
export function createPhotoEdgeHandler(kind,{get,ca,computeVersion,dispatchAllowed=false,request=fetch,PoolClass=RestrictedPool,ports={}}){
 if(!['photo-ingress','photo-processing'].includes(kind))throw Error('PHOTO_EDGE_COMPONENT_REJECTED')
 return async req=>{
  if(!dispatchAllowed)return reply('PHOTO_EDGE_DISABLED',503)
  let pool,keys,config
  try{
   req=normalizeHostedRequest(req,kind,{project:'exampleprojectrefabc',component:kind})
   if(get('BEYUNO_INGRESS_ENABLED')!=='owner-approved')return reply('PHOTO_EDGE_DISABLED',503)
   if(kind==='photo-processing'){
    if(req.method!=='GET'||req.headers.has('origin')||!/^Bearer [A-Za-z0-9_-]{100,1024}$/.test(req.headers.get('authorization')??'')||!/^\/functions\/v1\/beyuno-photo-processing\/chunks\/[01]$/.test(new URL(req.url).pathname))return reply('PHOTO_EDGE_DENIED',403)
   }else{
    const o=req.headers.get('origin')
    if(!(o===origin||!o&&req.method==='GET'&&req.headers.get('sec-fetch-site')==='same-origin')||!/^Bearer [-A-Za-z0-9._~]{1,4096}$/.test(req.headers.get('authorization')??'')||!new URL(req.url).pathname.startsWith('/functions/v1/beyuno-photo-ingress/api/private-photo/ingress/'))return reply('PHOTO_EDGE_DENIED',403)
   }
   for(const key of ['PGHOST','PGPORT','PGUSER','PGPASSWORD','PGDATABASE','PGOPTIONS','PGSSLMODE','PGSERVICE','HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','http_proxy','https_proxy','all_proxy','NODE_EXTRA_CA_CERTS','NODE_USE_ENV_PROXY','NODE_OPTIONS'])if(get(key)!==undefined)return reply('PHOTO_EDGE_CONFIGURATION_REJECTED',503)
   if(get('NODE_TLS_REJECT_UNAUTHORIZED')==='0')return reply('PHOTO_EDGE_CONFIGURATION_REJECTED',503)
   const env={BEYUNO_INGRESS_ENABLED:'owner-approved',BEYUNO_INGRESS_DB_CA_FILE:caPath}
   for(const suffix of names){const value=get('BEYUNO_INGRESS_'+suffix);if(value!==undefined)env['BEYUNO_INGRESS_'+suffix]=value}
   if(env.BEYUNO_INGRESS_DB_CONNECTION_MODE!=='session')return reply('PHOTO_EDGE_CONFIGURATION_REJECTED',503)
   const readCA=async path=>{if(path!==caPath)throw Error('CA');return ca}
   if(kind==='photo-ingress'){
    const token=req.headers.get('authorization').slice(7)
    if(!await (ports.verify??ingressVerifier(env.BEYUNO_INGRESS_PUBLISHABLE_KEY,request))(token))return reply('PHOTO_EDGE_DENIED',403)
    const path=new URL(req.url).pathname.slice('/functions/v1/beyuno-photo-ingress'.length)
    const mapped=new Request(origin+path,{method:req.method,headers:req.headers,body:req.body,signal:req.signal,duplex:'half'})
    return await (ports.ingress??runIngress)(mapped,env,{request,configure:e=>ingressConfig(e,false,readCA),processorFactory:({keys})=>createDelegatedPhotoProcessor({keys,get:k=>k==='BEYUNO_EDGE_PHOTO_PRIVATE_KEY'?get(k):undefined,version:computeVersion,request})})
   }
   config=await ingressConfig(env,false,readCA);keys=createIngressKeys(config.key);config.key.fill(0)
   // Authenticate opaque capability BEFORE any database/Storage network request.
   keys.readProcessingTicket(req.headers.get('authorization').slice(7))
   pool=new PoolClass(config.db)
   const journal=createIngressDatabase(pool,{ledger:[...historical,[migrationVersion,filename.slice(15,-4),sha256]],sourceHash:sha256,approvedPrefixes:approvedBackendLedgers()})
   await journal.check()
   const quarantine=createQuarantineStorage(config.storageKey,request);await quarantine.check()
   return await createProcessingBroker({dispatchAllowed:true,keys,journal,quarantine})(req)
  }catch{return reply('PHOTO_EDGE_UNCONFIRMED',503)}
  finally{config?.key?.fill(0);keys?.destroy();await pool?.end().catch(()=>{})}
 }
}
