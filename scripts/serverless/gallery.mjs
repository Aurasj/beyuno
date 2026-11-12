import {RestrictedPool as Pool,databaseEndpoint,databaseTrust,databaseCaPath} from './postgres.mjs'
import {readFile} from 'node:fs/promises'
import {isAbsolute} from 'node:path'
import {createCloudPhotoDatabase} from '../hosted-photo/database.mjs'
import {createCloudPrivateStorage} from '../private-photo/storage-transport.mjs'
import {createPhotoManagement,digest} from '../private-photo/management.mjs'
import {ingressVerifier} from '../photo-ingress/auth.mjs'
import {checkLedger} from './ledger.mjs'
const origin='https://beyuno.example.invalid'
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v)
export async function galleryConfig(env,read=readFile){
  let endpoint
  try { endpoint=databaseEndpoint({host:env.BEYUNO_PHOTO_DB_HOST,user:env.BEYUNO_PHOTO_DB_USER,mode:env.BEYUNO_PHOTO_DB_CONNECTION_MODE,port:env.BEYUNO_PHOTO_DB_PORT},'beyuno_photo_login') } catch { throw Error('PHOTO_CONFIGURATION_REJECTED') }
  if(env.BEYUNO_PHOTO_FUNCTIONS_ENABLED!=='owner-approved'
    ||typeof env.BEYUNO_PHOTO_DB_PASSWORD!=='string'||env.BEYUNO_PHOTO_DB_PASSWORD.length<20||!isAbsolute(databaseCaPath(env.BEYUNO_PHOTO_DB_CONNECTION_MODE,env.BEYUNO_PHOTO_DB_CA_FILE)??'')
    ||!/^sb_secret_[A-Za-z0-9_-]+$/.test(env.BEYUNO_PHOTO_STORAGE_SECRET_KEY??'')||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(env.BEYUNO_PHOTO_PUBLISHABLE_KEY??'')
    ||Object.keys(env).some(k=>/^PG|^(https?|all|no)_proxy$/i.test(k))||env.NODE_TLS_REJECT_UNAUTHORIZED==='0'||env.NODE_USE_ENV_PROXY||env.NODE_EXTRA_CA_CERTS)throw Error('PHOTO_CONFIGURATION_REJECTED')
  const ca=await read(databaseCaPath(env.BEYUNO_PHOTO_DB_CONNECTION_MODE,env.BEYUNO_PHOTO_DB_CA_FILE),'utf8');databaseTrust(ca,env.BEYUNO_PHOTO_DB_CONNECTION_MODE)
  return {db:{...endpoint,password:env.BEYUNO_PHOTO_DB_PASSWORD,
    ssl:{ca,rejectUnauthorized:true,servername:endpoint.host},max:1,connectionTimeoutMillis:5000,query_timeout:18000,
    application_name:'beyuno_netlify_gallery',options:'-c statement_timeout=15000 -c lock_timeout=2000 -c transaction_timeout=15000'},
    publicKey:env.BEYUNO_PHOTO_PUBLISHABLE_KEY,storageKey:env.BEYUNO_PHOTO_STORAGE_SECRET_KEY}
}
const headers={'Cache-Control':'no-store, private, max-age=0','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; sandbox"}
export function createGalleryHandler({authenticate,management}){
  return async req=>{
    const reply=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{...headers,'Content-Type':'application/json'}})
    let input,output
    try{
      const url=new URL(req.url),o=req.headers.get('origin'),token=req.headers.get('authorization')?.match(/^Bearer ([-A-Za-z0-9._~]{1,4096})$/)?.[1]
      if(url.origin!==origin||url.search||!token||!(o===origin||(!o&&req.method==='GET'&&req.headers.get('sec-fetch-site')==='same-origin')))return reply({code:'PHOTO_DENIED'},403)
      const path=url.pathname,read=req.method==='GET',self=path==='/api/private-photo/self'
      if(!['/api/private-photo/status','/api/private-photo/gallery','/api/private-photo/self','/api/private-photo/peer','/api/private-photo/peer-gallery'].includes(path)||(!read&&!(self&&['DELETE','PATCH'].includes(req.method))))return reply({code:'PHOTO_ROUTE_REJECTED'},404)
      if((read||req.method==='DELETE')&&req.body!==null)return reply({code:'PHOTO_DENIED'},400)
      const actor=await authenticate(token);if(!actor)return reply({code:'PHOTO_DENIED'},403)
      const check=async()=>{const current=await authenticate(token);if(!current||current.user!==actor.user||current.session!==actor.session||req.signal.aborted)throw Error('photo_denied')}
      const cid=req.headers.get('x-conversation'),handle=req.headers.get('x-photo-handle'),slot=req.headers.get('x-photo-slot')
      const peer=path==='/api/private-photo/peer',peerList=path==='/api/private-photo/peer-gallery'
      if((peer||peerList)&&(!uuid(cid)||(peer&&!uuid(handle))||(peerList&&handle!==null)))return reply({code:'PHOTO_DENIED'},400)
      if(slot!==null&&!/^[1-3]$/.test(slot))return reply({code:'PHOTO_DENIED'},400)
      let result
      if(read){
        if(peer)output=await management.peerRead(actor.user,cid,handle)
        else if(peerList)result=await management.peerGallery(actor.user,cid)
        else if(self)output=await management.read(actor.user,slot===null?undefined:Number(slot))
        else result=await management[path.endsWith('status')?'status':'gallery'](actor.user)
      }else{
        const id=req.headers.get('idempotency-key'),rev=req.headers.get('if-match')
        if(!uuid(id)||!/^\d{1,15}$/.test(rev??''))return reply({code:'PHOTO_DENIED'},400)
        let change,hash
        if(req.method==='PATCH'){
          if(req.headers.get('content-type')!=='application/json')return reply({code:'PHOTO_DENIED'},415)
          const declared=req.headers.get('content-length');if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>1024))return reply({code:'PHOTO_DENIED'},413)
          const parts=[];let size=0
          try{for await(const bytes of req.body??[]){size+=bytes.length;if(size>1024)throw Error('photo_denied');parts.push(Buffer.from(bytes))}input=Buffer.concat(parts)}finally{for(const p of parts)p.fill(0)}
          const body=JSON.parse(input.toString()),{action,...details}=body
          if(!['primary','reorder'].includes(action)||slot!==null)throw Error('photo_denied')
          change={action,details};hash=digest(Buffer.concat([Buffer.from(`metadata:${rev}:`),input]))
        }else{
          change=slot===null?undefined:{action:'remove',details:{slot:Number(slot)}}
          hash=digest(slot===null?`remove:${rev}`:`remove:${rev}:slot:${slot}`)
        }
        await check()
        const receipt=await management.mutate(actor.user,{requestId:id,revision:Number(rev),action:'remove',hash,...(change?{gallery:change}:{})})
        result=await management.gallery(actor.user)
        if(result.revision!==receipt.revision)throw Error('photo_denied')
      }
      await check()
      if(peer||peerList){const current=await management.peerGallery(actor.user,cid);if(peer?current.version!==output?.peerVersion:JSON.stringify(current)!==JSON.stringify(result))throw Error('photo_denied')}
      if(self&&output){const current=await management.status(actor.user);if(current.revision!==output.photoRevision||!current.has_photo)throw Error('photo_denied')}
      await check()
      if(result)return reply(result)
      if(!output)return reply({code:'PHOTO_UNAVAILABLE'},404)
      if(!Buffer.isBuffer(output)||output.length<1||output.length>5_000_000)throw Error('photo_denied')
      // A v2 streaming response avoids base64 expansion of the 5 MB output cap.
      const bytes=new Uint8Array(output);return new Response(new ReadableStream({start(c){c.enqueue(bytes);c.close()}}),{headers:{...headers,'Content-Type':'image/jpeg','Content-Disposition':'inline; filename="normalized.jpg"'}})
    }catch{return reply({code:'PHOTO_UNCONFIRMED',action:'preserve_request_and_reload'},503)}
    finally{input?.fill(0);if(Buffer.isBuffer(output))output.fill(0)}
  }
}
export async function runGallery(req,env,{PoolClass=Pool,request=fetch,configure=galleryConfig}={}){
  let pool
  try{
    const config=await configure(env),verify=ingressVerifier(config.publicKey,request),token=req.headers.get('authorization')?.match(/^Bearer ([-A-Za-z0-9._~]{1,4096})$/)?.[1]
    const actor=token?await verify(token):null;if(!actor)throw Error('denied')
    const authorize=async()=>{const a=await verify(token);return !req.signal.aborted&&a?.user===actor.user&&a.session===actor.session?a.user:null}
    pool=new PoolClass(config.db)
    const db=createCloudPhotoDatabase(pool,authorize)
    const c=await pool.connect();let broken=false;const lost=()=>{broken=true};c.on('error',lost)
    try{await c.query('BEGIN READ ONLY');await checkLedger((...args)=>c.query(...args));await c.query('ROLLBACK');if(broken)throw Error('connection')}
    catch{broken=true;await c.query('ROLLBACK').catch(()=>{});throw Error('ledger')}
    finally{c.removeListener('error',lost);c.release(broken)}
    await db.check({inspectRecovery:false})
    const raw=createCloudPrivateStorage(config.storageKey,request);await raw.check()
    const storage=Object.fromEntries(['get','put','remove'].map(name=>[name,async(...args)=>{if(!await authorize())throw Error('photo_denied');return raw[name](...args)}]))
    const management=createPhotoManagement({db:db.call,storage})
    return await createGalleryHandler({authenticate:verify,management})(req)
  }catch{return new Response(JSON.stringify({code:'PHOTO_UNAVAILABLE'}),{status:503,headers:{...headers,'Content-Type':'application/json'}})}
  finally{await pool?.end().catch(()=>{})}
}
