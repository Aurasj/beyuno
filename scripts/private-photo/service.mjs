import http from 'node:http'
import {pathToFileURL} from 'node:url'
import {loadEnv} from 'vite'
import {processPhoto} from './processor.mjs'
import {MAX_BYTES,PHOTO_HOST,PHOTO_PORT,PHOTO_PATH,ORIGINS} from './limits.mjs'
import {digest} from './management.mjs'
import {legacyPhotoTarget,linuxPhotoTarget,validatePhotoTarget,parsePhotoCommand,rejectPhotoOverrides} from './targets.mjs'

export function localConfig(env,target=legacyPhotoTarget) {
  validatePhotoTarget(target)
  rejectPhotoOverrides(env)
  const key=env.VITE_SUPABASE_PUBLISHABLE_KEY
  if(env.VITE_SUPABASE_URL!==target.api||typeof key!=='string')throw Error('local_configuration_required')
  let allowed=/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)
  if(!allowed)try{allowed=JSON.parse(Buffer.from(key.split('.')[1],'base64url').toString()).role==='anon'}catch{/* fail closed */}
  if(!allowed)throw Error('publishable_key_required')
  return {key}
}
export function authVerifier(key,request=fetch,target=legacyPhotoTarget) {
  const authUrl=validatePhotoTarget(target).api+'/auth/v1/user'
  return async token=>{
    try {
      const response=await request(authUrl,{headers:{apikey:key,Authorization:`Bearer ${token}`},redirect:'error',signal:AbortSignal.timeout(5000)})
      if(!response.ok)return null
      const user=await response.json()
      return typeof user.id==='string'&&/^[0-9a-f-]{36}$/i.test(user.id)&&user.role==='authenticated'&&user.is_anonymous===false&&user.email_confirmed_at ? user.id:null
    }catch{return null}
  }
}
// Dependency injection is for synthetic tests only; the CLI always uses real Auth.
export function createPhotoService({verify,process=processPhoto,now=Date.now,management,ready=()=>true}) {
  return createPhotoTransport({verify,process,now,management,ready},{createServer:http.createServer,admit:req=>{
    let allowedOrigin=ORIGINS.has(req.headers.origin)
    if(!req.headers.origin&&req.method==='GET'&&req.headers['sec-fetch-site']==='same-origin'){
      try{allowedOrigin=ORIGINS.has(new URL(req.headers.referer).origin)}catch{/* deny */}
    }
    return req.socket.remoteAddress===PHOTO_HOST&&req.headers.host===`${PHOTO_HOST}:${PHOTO_PORT}`&&allowedOrigin
  }})
}
// Same route/processing/authorization handler for explicitly constructed server
// transports. The local CLI above retains its fixed loopback admission policy.
export function createPhotoTransport({verify,process=processPhoto,now=Date.now,management,ready=()=>true,onUnconfirmed=()=>{}},{createServer,admit}) {
  let active=false,windowStart=now(),attempts=0,writes=0
  const server=createServer({maxHeaderSize:8192,requestTimeout:15000,headersTimeout:10000},async(req,res)=>{
    res.setHeader('Cache-Control','no-store, private, max-age=0')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('Content-Security-Policy',"default-src 'none'; sandbox")
    const fail=status=>{if(!res.destroyed&&!res.writableEnded){res.writeHead(status,{'Content-Type':'application/json','Connection':'close'});res.end('{"error":"photo_request_denied"}',()=>req.destroy())}}
    if(!admit(req))return fail(403)
    const preview=management&&req.url==='/api/private-photo/self'&&req.method==='GET'
    const status=management&&req.url==='/api/private-photo/status'&&req.method==='GET'
    const galleryList=management&&req.url==='/api/private-photo/gallery'&&req.method==='GET'
    const peerGallery=management&&req.url==='/api/private-photo/peer-gallery'&&req.method==='GET'
    const peer=management&&req.url==='/api/private-photo/peer'&&req.method==='GET'
    const peerRequest=peerGallery||peer
    const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(x)
    const cid=req.headers['x-conversation'],handle=req.headers['x-photo-handle']
    if(peerRequest&&(!uuid(cid)||(peer&&!uuid(handle))||(peerGallery&&handle!==undefined)))return fail(400)
    const put=management&&req.url==='/api/private-photo/self'&&req.method==='PUT'
    const add=management&&req.url==='/api/private-photo/self'&&req.method==='POST'
    const remove=management&&req.url==='/api/private-photo/self'&&req.method==='DELETE'
    const metadata=management&&req.url==='/api/private-photo/self'&&req.method==='PATCH'
    const mutation=put||add||remove||metadata
    if(!(req.url===PHOTO_PATH&&req.method==='POST')&&!preview&&!status&&!galleryList&&!mutation&&!peerRequest)return fail(404)
    if(!ready())return fail(503)
    if(now()-windowStart>=60_000){windowStart=now();attempts=0;writes=0}
    if(++attempts>(management?60:10))return fail(429)
    if(!preview&&!status&&!galleryList&&!peerRequest&&++writes>10)return fail(429)
    if(active)return fail(429)
    const auth=req.headers.authorization
    if(typeof auth!=='string'||!/^Bearer [A-Za-z0-9._~-]{1,4096}$/.test(auth))return fail(401)
    // Only a binary body is accepted. No filename, owner, URL, path or multipart fields.
    if(metadata?req.headers['content-type']!=='application/json':!preview&&!status&&!galleryList&&!peerRequest&&!remove&&!['application/octet-stream','image/jpeg','image/png','image/webp'].includes(req.headers['content-type']))return fail(415)
    const length=req.headers['content-length']
    const bodyLimit=metadata?1024:MAX_BYTES
    if(length!==undefined&&(!/^\d+$/.test(length)||Number(length)>bodyLimit))return fail(413)
    if((preview||status||galleryList||peerRequest||remove)&&(req.headers['transfer-encoding']||Number(length??0)!==0))return fail(400)
    const rid=req.headers['idempotency-key'],rev=req.headers['if-match']
    if(mutation&&(typeof rid!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(rid)||typeof rev!=='string'||!/^\d{1,15}$/.test(rev)))return fail(400)
    const slotHeader=req.headers['x-photo-slot']
    if(slotHeader!==undefined&&(typeof slotHeader!=='string'||!/^[1-3]$/.test(slotHeader)))return fail(400)
    if(add&&slotHeader===undefined)return fail(400)
    if(metadata&&slotHeader!==undefined)return fail(400)
    const slot=slotHeader===undefined?undefined:Number(slotHeader)
    active=true
    const abort=new AbortController(),chunks=[];let input,output,size=0
    const deadline=setTimeout(()=>{abort.abort();fail(408);req.destroy()},15000)
    const onClose=()=>{if(!res.writableFinished)abort.abort()}
    res.once('close',onClose)
    try {
      const identity=await verify(auth.slice(7))
      if(!identity)return fail(401)
      let result
      if(peer)output=await management.peerRead(identity,cid,handle)
      else if(peerGallery)result=await management.peerGallery(identity,cid)
      else if(preview)output=await management.read(identity,slot)
      else if(status)result=await management.status(identity)
      else if(galleryList)result=await management.gallery(identity)
      else if(remove)result=await management.mutate(identity,{requestId:rid,revision:Number(rev),action:'remove',hash:digest(slot===undefined?`remove:${rev}`:`remove:${rev}:slot:${slot}`),...(slot===undefined?{}:{gallery:{action:'remove',details:{slot}}})})
      else {
      for await(const chunk of req.iterator({destroyOnReturn:false})){size+=chunk.length;if(size>bodyLimit){fail(413);return}chunks.push(chunk)}
      if(!size)return fail(422)
      input=Buffer.concat(chunks)
      if(metadata){
        let body
        try{body=JSON.parse(input.toString('utf8'))}catch{return fail(400)}
        if(!body||Array.isArray(body)||!['primary','reorder'].includes(body.action))return fail(400)
        const {action,...details}=body
        result=await management.mutate(identity,{requestId:rid,revision:Number(rev),action:'remove',gallery:{action,details},hash:digest(Buffer.concat([Buffer.from(`metadata:${rev}:`),input]))})
      }else{
      output=await process(input,{signal:abort.signal})
      if(put||add){
        if(abort.signal.aborted||await verify(auth.slice(7))!==identity)return fail(401)
        const action=add?'add':'replace'
        result=await management.mutate(identity,{requestId:rid,revision:Number(rev),action:'put',bytes:output,hash:digest(Buffer.concat([Buffer.from(slot===undefined?`put:${rev}:`:`${action}:${rev}:slot:${slot}:`),input])),...(slot===undefined?{}:{gallery:{action,details:{slot}}})})
        output=undefined
      }
      }
      }
      // Revalidate immediately before returning caller-supplied normalized bytes.
      if(abort.signal.aborted||await verify(auth.slice(7))!==identity)return fail(401)
      if(peerRequest){
        const current=await management.peerGallery(identity,cid)
        if(peer?current.version!==output?.peerVersion:JSON.stringify(current)!==JSON.stringify(result))return fail(403)
      }
      if(management&&(preview||status||galleryList||mutation)){
        const current=await management.status(identity)
        if(preview&&output&&(current.revision!==output.photoRevision||!current.has_photo))return fail(403)
      }
      if(result){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(result));return}
      if(!output)return fail(404)
      res.writeHead(200,{'Content-Type':'image/jpeg','Content-Length':output.length,'Content-Disposition':'inline; filename="normalized.jpg"'})
      res.end(output)
    }catch(error){
      // Only fixed categories reach clients; SQL/storage/native error text is never returned.
      if(mutation&&error.message!=='processing_failed'&&!['database_PT409','database_22023','database_42501','photo_conflict'].includes(error.message)){
        onUnconfirmed()
        console.warn('private_photo_operation_unconfirmed',/^database_[A-Z0-9]{5}$/.test(error.message)?error.message:'backend_failure')
      }
      fail(error.message==='database_42501'?403:error.message==='database_PT409'||error.message==='photo_conflict'?409:error.message==='database_22023'?400:error.message==='processing_failed'?422:(mutation||preview||status||galleryList||peerRequest)?503:422)
    }finally{
      clearTimeout(deadline);active=false;input?.fill(0);for(const chunk of chunks)chunk.fill(0)
      // Do not zero output before the HTTP write drains. No buffers are cached.
    }
  })
  server.maxConnections=16;server.keepAliveTimeout=1000;server.maxRequestsPerSocket=1
  server.on('clientError',(_error,socket)=>socket.destroy())
  return server
}
export async function startPhotoService(options) {
  if(process.env.NODE_ENV==='production')throw Error('development_only')
  let ready=!options.initialize
  const server=createPhotoService({...options,ready:()=>ready})
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen({host:PHOTO_HOST,port:PHOTO_PORT,exclusive:true},resolve)})
  try{await options.initialize?.();ready=true}catch{server.closeAllConnections();await new Promise(r=>server.close(r));throw Error('photo_recovery_required')}
  return server
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const target=parsePhotoCommand(process.argv.slice(2))
    rejectPhotoOverrides(process.env)
    // Inspect dotenv as well as ambient variables; no hidden backend override is accepted.
    const {key}=localConfig(loadEnv('development',process.cwd(),''),target)
    const backend=target===linuxPhotoTarget
      ?await (await import('./linux-runtime.mjs')).createLinuxPhotoBackend({continuedRuntime:process.argv[2]==='--continued-linux-photo-processing'})
      :await import('./database.mjs')
    const {createPrivateStorage}=await import('./storage.mjs')
    const {createPhotoManagement}=await import('./management.mjs')
    const storage=createPrivateStorage(backend.localStorageKey(),fetch,target),management=createPhotoManagement({db:backend.photoDb,storage})
    const server=await startPhotoService({verify:authVerifier(key,fetch,target),management,initialize:async()=>{await storage.check();await management.recover()}})
    console.log('Local private photo service listening on 127.0.0.1:55330. Peer delivery requires current bilateral authorization.')
    for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>{server.closeAllConnections();server.close()})
  }catch{console.error('Local photo processor refused startup. Check configuration and approved port availability.');process.exitCode=1}
}
