import https from 'node:https'
import {readFile,lstat} from 'node:fs/promises'
import {isAbsolute} from 'node:path'
import {AsyncLocalStorage} from 'node:async_hooks'
import {pathToFileURL} from 'node:url'
import {Pool} from 'pg'
import {createPhotoTransport} from './private-photo/service.mjs'
import {createCloudPrivateStorage} from './private-photo/storage.mjs'
import {createPhotoManagement} from './private-photo/management.mjs'
import {processPhoto} from './private-photo/processor.mjs'
import {cloudPhotoVerifier} from './hosted-photo/auth.mjs'
import {createCloudPhotoDatabase} from './hosted-photo/database.mjs'

export const photoHost='photos.beyuno.example.invalid',appOrigin='https://beyuno.example.invalid'
export async function photoConfig(env){
  if(env.BEYUNO_PHOTO_DB_HOST!=='db.exampleprojectrefabc.supabase.co'
    ||env.BEYUNO_PHOTO_DB_USER!=='beyuno_photo_login'
    ||typeof env.BEYUNO_PHOTO_DB_PASSWORD!=='string'||env.BEYUNO_PHOTO_DB_PASSWORD.length<20
    ||!/^sb_secret_[A-Za-z0-9_-]+$/.test(env.BEYUNO_PHOTO_STORAGE_SECRET_KEY??'')
    ||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(env.BEYUNO_PHOTO_PUBLISHABLE_KEY??'')
    ||Object.keys(env).some(k=>/^PG|^(https?|all|no)_proxy$/i.test(k))
    ||env.NODE_TLS_REJECT_UNAUTHORIZED==='0'||env.NODE_USE_ENV_PROXY||env.NODE_EXTRA_CA_CERTS)throw Error('PHOTO_CONFIGURATION_REJECTED')
  const files=['BEYUNO_PHOTO_DB_CA_FILE','BEYUNO_PHOTO_TLS_CERT_FILE','BEYUNO_PHOTO_TLS_KEY_FILE']
  for(const f of files)if(!isAbsolute(env[f]??''))throw Error('PHOTO_TLS_REQUIRED')
  const st=await lstat(env.BEYUNO_PHOTO_TLS_KEY_FILE)
  if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.uid!==process.getuid()||(st.mode&0o177)!==0||st.size>65536)throw Error('PHOTO_TLS_KEY_REJECTED')
  const [ca,cert,key]=await Promise.all(files.map(f=>readFile(env[f],'utf8')))
  if(!ca.includes('BEGIN CERTIFICATE')||!cert.includes('BEGIN CERTIFICATE')||ca.includes('PRIVATE KEY')||cert.includes('PRIVATE KEY'))throw Error('PHOTO_TLS_REQUIRED')
  return {db:{host:env.BEYUNO_PHOTO_DB_HOST,port:5432,database:'postgres',user:env.BEYUNO_PHOTO_DB_USER,password:env.BEYUNO_PHOTO_DB_PASSWORD,
    ssl:{ca,rejectUnauthorized:true,servername:env.BEYUNO_PHOTO_DB_HOST},max:1,connectionTimeoutMillis:5000,query_timeout:20000,
    application_name:'beyuno_hosted_photo',options:'-c statement_timeout=15000 -c transaction_timeout=15000 -c lock_timeout=5000'},
    tls:{cert,key,minVersion:'TLSv1.2'},publicKey:env.BEYUNO_PHOTO_PUBLISHABLE_KEY,storageKey:env.BEYUNO_PHOTO_STORAGE_SECRET_KEY}
}
export function admitPhotoRequest(req){
  if(!req.socket.encrypted||req.headers.host!==photoHost)return false
  // No forwarded headers are trusted. Origin is mandatory on mutations. GET
  // through the same-origin SPA proxy may have neither Origin nor Referer under
  // the app's no-referrer policy; Fetch Metadata is supplemental, not authority.
  return req.headers.origin===appOrigin||(!req.headers.origin&&req.method==='GET'&&req.headers['sec-fetch-site']==='same-origin')
}
export function buildHostedPhoto({config,pool,request=fetch,process=processPhoto,serverFactory=https.createServer}){
  const context=new AsyncLocalStorage(),verify=cloudPhotoVerifier(config.publicKey,request)
  let initialized=false,fault=false
  async function actor(){const ctx=context.getStore();if(!ctx?.token||ctx.req.aborted||ctx.res.destroyed)return null;return verify(ctx.token)}
  const db=createCloudPhotoDatabase(pool,actor),rawStorage=createCloudPrivateStorage(config.storageKey,request)
  const storage={}
  for(const name of ['get','put','remove'])storage[name]=async(...args)=>{
    if(!await actor())throw Error('database_42501')
    return rawStorage[name](...args)
  }
  const management=createPhotoManagement({db:db.call,storage})
  const ready=()=>initialized&&!fault&&db.ready
  const server=createPhotoTransport({verify,management,process,ready,onUnconfirmed:()=>{fault=true}}, {
    admit:admitPhotoRequest,
    createServer(options,handler){return serverFactory({...options,...config.tls},(req,res)=>{
      res.setHeader('Strict-Transport-Security','max-age=31536000')
      if(req.url==='/readyz'){
        res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type','application/json')
        if(!req.socket.encrypted||req.headers.host!==photoHost||req.method!=='GET'){res.writeHead(403);res.end('{}');return}
        res.writeHead(ready()?200:503);res.end(JSON.stringify({status:ready()?'ready':'not_ready'}));return
      }
      context.run({req,res,token:req.headers.authorization?.match(/^Bearer ([-A-Za-z0-9._~]{1,4096})$/)?.[1]},()=>handler(req,res))
    })},
  })
  return {server,ready,async initialize(){
    await db.check();await rawStorage.check();initialized=true
    // Deliberately do not invoke management.recover(). Pending jobs block startup.
  }}
}
export async function startHostedPhoto(config){
  const pool=new Pool(config.db),app=buildHostedPhoto({config,pool})
  try{
    await new Promise((resolve,reject)=>{app.server.once('error',reject);app.server.listen({host:'127.0.0.1',port:5443,exclusive:true},resolve)})
    await app.initialize()
    return {server:app.server,async close(){app.server.closeAllConnections();await new Promise(r=>app.server.close(r));await pool.end()}}
  }catch{app.server.closeAllConnections();await new Promise(r=>app.server.close(r));await pool.end();throw Error('HOSTED_PHOTO_STARTUP_REJECTED')}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  (async()=>{
    if(process.argv.length!==3||process.argv[2]!=='--serve')throw Error('PHOTO_COMMAND_REQUIRED')
    const app=await startHostedPhoto(await photoConfig(process.env))
    console.log(JSON.stringify({status:'HOSTED_PHOTO_READY',recovery:'not_started'}))
    for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>{app.close().catch(()=>{process.exitCode=1})})
  })().catch(()=>{console.error(JSON.stringify({code:'HOSTED_PHOTO_NOT_CONFIRMED',action:'stop_and_review_no_automatic_recovery'}));process.exitCode=1})
}
