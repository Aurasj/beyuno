import {RestrictedPool as Pool,databaseEndpoint,databaseTrust,databaseCaPath} from '../serverless/postgres.mjs'
import {readFile} from 'node:fs/promises'
import {isAbsolute} from 'node:path'
import historicalLedger from './ledger.json' with {type:'json'}
import {version,filename,sha256} from './candidate.mjs'
import {createIngressDatabase} from './database.mjs'
import {createIngressKeys} from './crypto.mjs'
import {createPhotoIngress} from './protocol.mjs'
import {createIngressHandler} from './handler.mjs'
import {createQuarantineStorage} from './storage.mjs'
import {createCloudPrivateStorage} from '../private-photo/storage-transport.mjs'
import {ingressVerifier} from './auth.mjs'
import {approvedBackendLedgers} from '../serverless/ledger.mjs'
export async function ingressConfig(env,operator=false,read=readFile){
  if(env.BEYUNO_INGRESS_ENABLED!=='owner-approved'
    ||Object.keys(env).some(k=>/^PG|^(https?|all|no)_proxy$/i.test(k))
    ||env.NODE_TLS_REJECT_UNAUTHORIZED==='0'||env.NODE_USE_ENV_PROXY||env.NODE_EXTRA_CA_CERTS
    ||!isAbsolute(databaseCaPath(env.BEYUNO_INGRESS_DB_CONNECTION_MODE,env.BEYUNO_INGRESS_DB_CA_FILE)??''))throw Error('INGRESS_CONFIGURATION_REJECTED')
  const user=operator?'beyuno_ingress_cleanup_login':'beyuno_ingress_login'
  const password=operator?env.BEYUNO_INGRESS_CLEANUP_DB_PASSWORD:env.BEYUNO_INGRESS_DB_PASSWORD
  let endpoint
  try { endpoint=databaseEndpoint({host:env.BEYUNO_INGRESS_DB_HOST,user:operator?env.BEYUNO_INGRESS_CLEANUP_DB_USER:env.BEYUNO_INGRESS_DB_USER,mode:env.BEYUNO_INGRESS_DB_CONNECTION_MODE,port:env.BEYUNO_INGRESS_DB_PORT},user) } catch { throw Error('INGRESS_CONFIGURATION_REJECTED') }
  if(typeof password!=='string'||password.length<20
    ||!/^sb_secret_[A-Za-z0-9_-]+$/.test(env.BEYUNO_INGRESS_STORAGE_SECRET_KEY??''))throw Error('INGRESS_CONFIGURATION_REJECTED')
  const key=env.BEYUNO_INGRESS_KEK
  if(!operator&&(!/^[a-f0-9]{64}$/.test(key??'')||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(env.BEYUNO_INGRESS_PUBLISHABLE_KEY??'')))throw Error('INGRESS_CONFIGURATION_REJECTED')
  const ca=await read(databaseCaPath(env.BEYUNO_INGRESS_DB_CONNECTION_MODE,env.BEYUNO_INGRESS_DB_CA_FILE),'utf8')
  databaseTrust(ca,env.BEYUNO_INGRESS_DB_CONNECTION_MODE)
  return {db:{...endpoint,password,
    ssl:{ca,rejectUnauthorized:true,servername:endpoint.host},max:1,idleTimeoutMillis:1000,connectionTimeoutMillis:5000,query_timeout:10000,
    application_name:'beyuno_ingress',options:'-c statement_timeout=8000 -c lock_timeout=2000 -c transaction_timeout=10000'},
    key:operator?null:Buffer.from(key,'hex'),publicKey:env.BEYUNO_INGRESS_PUBLISHABLE_KEY,storageKey:env.BEYUNO_INGRESS_STORAGE_SECRET_KEY}
}
export async function runIngress(req,env,{operator=false,PoolClass=Pool,request=fetch,configure=ingressConfig,processorFactory}={}){
  let pool,keys,config
  const response=(value,status)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})
  try{
    config=await configure(env,operator);pool=new PoolClass(config.db)
    const journal=createIngressDatabase(pool,{operator,ledger:[...historicalLedger,[version,filename.slice(15,-4),sha256]],sourceHash:sha256,approvedPrefixes:approvedBackendLedgers()})
    await journal.check()
    const quarantine=createQuarantineStorage(config.storageKey,request);await quarantine.check()
    if(operator){
      // No decryption key, Auth admin, gallery RPCs or global recovery in cron.
      const protocol=createPhotoIngress({journal,quarantine})
      return response(await protocol.reconcile({limit:1}),200)
    }
    keys=createIngressKeys(config.key);config.key.fill(0)
    const processedStorage=createCloudPrivateStorage(config.storageKey,request)
    await processedStorage.check()
    const processor=processorFactory?.({journal,quarantine,keys})
    if(processorFactory&&typeof processor!=='function')throw Error('INGRESS_PROCESSOR_REQUIRED')
    const protocol=createPhotoIngress({authenticate:ingressVerifier(config.publicKey,request),journal,quarantine,keys,
      processedStorage,...(processor?{processor}:{})})
    return await createIngressHandler(protocol)(req)
  }catch{
    // Do not log raw exceptions: pg/HTTP errors can contain passwords/paths/data.
    return response({code:'INGRESS_UNAVAILABLE',action:'preserve_operation_and_inspect',physical_erasure_verified:false},503)
  }finally{config?.key?.fill(0);keys?.destroy();await pool?.end().catch(()=>{})}
}
