import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import {EventEmitter} from 'node:events'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {buildHostedPhoto,admitPhotoRequest,appOrigin,photoHost,photoConfig} from '../scripts/hosted-photo.mjs'
import {cloudPhotoVerifier} from '../scripts/hosted-photo/auth.mjs'
import {createCloudPhotoDatabase} from '../scripts/hosted-photo/database.mjs'
import {createCloudPrivateStorage} from '../scripts/private-photo/storage.mjs'
import {digest} from '../scripts/private-photo/management.mjs'
const u='00000000-0000-4000-8000-000000000001',cid='00000000-0000-4000-8000-000000000002'
const key='00000000-0000-4000-8000-000000000003.jpg',rid='00000000-0000-4000-8000-000000000004'
const bytes=Buffer.from('synthetic-normalized-jpeg'),version='a'.repeat(64)
const config={publicKey:'sb_publishable_fake_test',storageKey:'sb_secret_fake_test',tls:{}}
const json=v=>new Response(JSON.stringify(v),{headers:{'Content-Type':'application/json'}})
class FakePool extends EventEmitter {
  calls=[];pending=[];valid=true;peerAllowed=true;failCommit=false;prepared=false;puts=0;removes=0
  client=new EventEmitter()
  constructor(){super();this.client.release=()=>{};this.client.query=async(sql,args)=>{
    this.calls.push({sql,args})
    if(sql==='COMMIT'&&this.failCommit)throw Error('private details')
    if(sql.startsWith('select current_database'))return {rows:[{verified:this.valid}]}
    const name=sql.match(/^select private\.(\w+)\(/)?.[1]
    if(!name)return {command:sql,rows:[]}
    let value
    if(name==='photo_recovery_list')value=this.pending
    else if(name==='photo_status')value={revision:1,has_photo:true,cleanup_pending:false}
    else if(name==='photo_gallery_status')value={revision:1,photos:[]}
    else if(name==='photo_read'||name==='photo_gallery_read')value={asset:rid,key,hash:digest(bytes),bytes:bytes.length,revision:1}
    else if(name==='photo_peer_gallery')value={version,photos:this.peerAllowed?[{handle:rid,position:1,primary:true}]:[]}
    else if(name==='photo_peer_read'){
      if(!this.peerAllowed)throw Object.assign(Error('not allowed'),{code:'42501'})
      value={key,hash:digest(bytes),bytes:bytes.length,version}
    }else if(name==='photo_gallery_prepare'||name==='photo_prepare'){this.prepared=true;value={state:'new',key}}
    else if(name==='photo_abort'&&this.abortCleanup)value={state:'cleanup'}
    else if(name==='photo_debt')value=this.abortCleanup?[{key,asset:rid}]:[]
    else if(name==='photo_finish')value=this.abortCleanup?{state:'failed'}:{state:'committed',result:{revision:1,has_photo:true,cleanup_pending:false}}
    else value={state:'pending'}
    return {rows:[{value}]}
  }}
  async connect(){return this.client}
}
function fixture(){
  const pool=new FakePool(),outbound=[]
  let revoked=false,onGet=()=>{},processing=async()=>Buffer.from(bytes)
  async function request(url,options={}){
    outbound.push({url,options})
    if(url.endsWith('/auth/v1/user'))return options.headers.Authorization==='Bearer test-token'?json({id:u,role:'authenticated',is_anonymous:false,email_confirmed_at:'confirmed'}):new Response(null,{status:401})
    if(url.endsWith('/rpc/get_my_notifications'))return revoked?new Response(null,{status:403}):json({available:false,enabled:false,dismissed:false,public_key:null})
    if(url.endsWith('/bucket/private-profile-photos'))return json({id:'private-profile-photos',public:false,file_size_limit:5000000,allowed_mime_types:['image/jpeg']})
    assert.ok(url.includes('/storage/v1/'))
    assert.equal(options.headers.apikey,config.storageKey);assert.equal(options.headers.Authorization,undefined)
    if(options.method==='POST'){pool.puts++;return json({})}
    if(options.method==='DELETE'){pool.removes++;return json({})}
    if(pool.removes)return new Response(null,{status:404})
    onGet();return new Response(pool.corruptStored?Buffer.from('bad synthetic bytes'):Buffer.from(bytes),{headers:{'Content-Type':'image/jpeg'}})
  }
  const app=buildHostedPhoto({config,pool,request,process:(...args)=>processing(...args),serverFactory:(options,handler)=>http.createServer(options,(req,res)=>{
    // Only the transport's TLS flag is faked. No real services/keys are used.
    req.socket.encrypted=true;handler(req,res)
  })})
  return {app,pool,outbound,revoke(){revoked=true},onGet(fn){onGet=fn},process(fn){processing=fn}}
}
async function serve(f,run,{initialize=true}={}){
  await new Promise(r=>f.app.server.listen(0,'127.0.0.1',r))
  try{
    if(initialize)await f.app.initialize()
    const base=`http://127.0.0.1:${f.app.server.address().port}`
    // Raw HTTP preserves the exact Host header under test; Node fetch may
    // replace it with the ephemeral listener address. TLS itself is mocked.
    const send=(path,options={})=>new Promise((resolve,reject)=>{
      const req=http.request(base+path,{method:options.method??'GET',signal:options.signal,
        headers:{Host:photoHost,Origin:appOrigin,Authorization:'Bearer test-token',...options.headers}},res=>{
        const chunks=[];res.on('data',c=>chunks.push(c));res.on('error',reject)
        res.on('end',()=>resolve(new Response(Buffer.concat(chunks),{status:res.statusCode,headers:res.headers})))
      })
      req.on('error',reject);req.end(options.body)
    })
    await run(send)
  }finally{f.app.server.closeAllConnections();await new Promise(r=>f.app.server.close(r))}
}
test('HTTPS/host/Origin admission ignores spoofed forwarded identity',()=>{
  const req={socket:{encrypted:true},method:'POST',headers:{host:photoHost,origin:appOrigin}}
  assert.equal(admitPhotoRequest(req),true)
  for(const patch of [{socket:{}},{headers:{host:photoHost,origin:'https://evil.invalid','x-forwarded-proto':'https'}},{headers:{host:'evil.invalid',origin:appOrigin}}])assert.equal(admitPhotoRequest({...req,...patch}),false)
  assert.equal(admitPhotoRequest({...req,method:'GET',headers:{host:photoHost,'sec-fetch-site':'same-origin'}}),true)
  assert.equal(admitPhotoRequest({...req,headers:{host:photoHost,'sec-fetch-site':'same-origin'}}),false)
})
test('configuration rejects local/owner/legacy-secret/proxy and TLS bypass before file access',async()=>{
  await assert.rejects(photoConfig({}),/PHOTO_CONFIGURATION_REJECTED/)
  const env={BEYUNO_PHOTO_DB_HOST:'db.exampleprojectrefabc.supabase.co',BEYUNO_PHOTO_DB_USER:'beyuno_photo_login',
    BEYUNO_PHOTO_DB_PASSWORD:'fake_long_password_for_test',BEYUNO_PHOTO_STORAGE_SECRET_KEY:config.storageKey,BEYUNO_PHOTO_PUBLISHABLE_KEY:config.publicKey}
  for(const patch of [{BEYUNO_PHOTO_DB_HOST:'127.0.0.1'},{BEYUNO_PHOTO_DB_USER:'postgres'},
    {BEYUNO_PHOTO_STORAGE_SECRET_KEY:'eyJlegacy'},{PGSSLMODE:'disable'},{NODE_TLS_REJECT_UNAUTHORIZED:'0'}, {HTTPS_PROXY:'https://evil.invalid'}]){
    await assert.rejects(photoConfig({...env,...patch}),/PHOTO_CONFIGURATION_REJECTED/)
  }
  await assert.rejects(photoConfig(env),/PHOTO_TLS_REQUIRED/)
})
test('Auth uses exact Cloud URL and read-only session RPC even when notifications disabled',async()=>{
  const f=fixture(),v=cloudPhotoVerifier(config.publicKey,async(url,opts)=>{
    assert.equal(opts.redirect,'error');assert.ok(url.startsWith('https://exampleprojectrefabc.supabase.co/'))
    return url.endsWith('/user')?json({id:u,role:'authenticated',is_anonymous:false,email_confirmed_at:'yes'}):json({available:false,enabled:false,dismissed:false})
  })
  assert.equal(await v('test-token'),u)
  f.revoke()
  await serve(f,async send=>{const r=await send('/api/private-photo/gallery');assert.equal(r.status,401)})
  assert.equal(f.pool.calls.filter(c=>c.sql.includes('photo_gallery_status')).length,0)
})
test('configuration loads only explicit server secrets, strict TLS and dedicated database identity',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'beyuno-photo-config-'))
  try{
    const ca=join(dir,'ca.pem'),cert=join(dir,'cert.pem'),keyFile=join(dir,'key.pem')
    for(const path of [ca,cert])await writeFile(path,'-----BEGIN CERTIFICATE-----\nsynthetic fixture\n-----END CERTIFICATE-----',{mode:0o600})
    await writeFile(keyFile,'synthetic private fixture, no real key',{mode:0o600})
    const c=await photoConfig({BEYUNO_PHOTO_DB_HOST:'db.exampleprojectrefabc.supabase.co',BEYUNO_PHOTO_DB_USER:'beyuno_photo_login',
      BEYUNO_PHOTO_DB_PASSWORD:'fake_long_password_for_test',BEYUNO_PHOTO_STORAGE_SECRET_KEY:config.storageKey,BEYUNO_PHOTO_PUBLISHABLE_KEY:config.publicKey,
      BEYUNO_PHOTO_DB_CA_FILE:ca,BEYUNO_PHOTO_TLS_CERT_FILE:cert,BEYUNO_PHOTO_TLS_KEY_FILE:keyFile})
    assert.equal(c.tls.minVersion,'TLSv1.2');assert.equal(c.db.ssl.rejectUnauthorized,true)
    assert.equal(c.db.max,1);assert.equal(c.db.database,'postgres');assert.equal(c.db.port,5432)
  }finally{await rm(dir,{recursive:true,force:true})}
})
test('missing token, hostile origin and arbitrary routes never access private data',async()=>{
  const f=fixture();await serve(f,async send=>{
    for(const [path,headers,status] of [['/api/private-photo/self',{Authorization:''},401],['/api/private-photo/self',{Origin:'https://evil.invalid'},403],['/api/private-photo/self?owner=foreign',{},404]]){
      assert.equal((await send(path,{headers})).status,status)
    }
  })
  assert.ok(!f.pool.calls.some(c=>c.sql.includes('photo_read(')))
})
test('startup blocks pending recovery and never dispatches abort, cleanup or Storage deletion',async()=>{
  const f=fixture();f.pool.pending=[{user:u,request:rid}]
  await serve(f,async send=>{
    await assert.rejects(f.app.initialize())
    assert.equal((await send('/readyz')).status,503)
    assert.equal((await send('/api/private-photo/gallery')).status,503)
  },{initialize:false})
  assert.equal(f.outbound.length,0);assert.equal(f.pool.removes,0)
  assert.ok(!f.pool.calls.some(c=>/photo_abort|photo_deleted|photo_finish/.test(c.sql)))
})
test('ready check is metadata-only; owner image delivery is authorized and never cached',async()=>{
  const f=fixture();await serve(f,async send=>{
    assert.equal((await send('/readyz',{headers:{Authorization:''}})).status,200)
    const r=await send('/api/private-photo/self');assert.equal(r.status,200)
    assert.equal(r.headers.get('content-type'),'image/jpeg');assert.match(r.headers.get('cache-control'),/no-store/)
    assert.equal(r.headers.get('access-control-allow-origin'),null)
    assert.deepEqual(Buffer.from(await r.arrayBuffer()),bytes)
  })
  const reads=f.pool.calls.filter(c=>c.sql.includes('photo_read('));assert.equal(reads.length,2)
  assert.deepEqual(reads[0].args,[u])
})
test('revocation during private Storage fetch suppresses image bytes',async()=>{
  const f=fixture();f.onGet(()=>{f.pool.peerAllowed=false})
  await serve(f,async send=>{
    const r=await send('/api/private-photo/peer',{headers:{'X-Conversation':cid,'X-Photo-Handle':rid}})
    assert.equal(r.status,403);assert.doesNotMatch(await r.text(),/synthetic-normalized-jpeg/)
  })
})
test('session revocation during processing prevents Storage or SQL writes',async()=>{
  const f=fixture();f.process(async()=>{f.revoke();return Buffer.from(bytes)})
  await serve(f,async send=>{
    const r=await send('/api/private-photo/self',{method:'PUT',headers:{'Content-Type':'application/octet-stream','If-Match':'1','Idempotency-Key':rid},body:Buffer.from('fake input')})
    assert.equal(r.status,401)
  })
  assert.equal(f.pool.puts,0);assert.equal(f.pool.prepared,false)
})
test('single-flight concurrency rejects another request without cross-request state',async()=>{
  const f=fixture();let release,entered
  const waiting=new Promise(r=>{entered=r});f.process(()=>{entered();return new Promise(r=>{release=()=>r(Buffer.from(bytes))})})
  await serve(f,async send=>{
    const first=send('/api/private-photo/process',{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:Buffer.from('input')})
    await waiting;assert.equal((await send('/api/private-photo/gallery')).status,429)
    release();assert.equal((await first).status,200)
  })
})
test('interrupted processing gets an AbortSignal and cannot prepare a photo operation',async()=>{
  const f=fixture();let entered,aborted
  const started=new Promise(r=>{entered=r}),stopped=new Promise(r=>{aborted=r})
  f.process((_bytes,{signal})=>new Promise((_r,reject)=>{entered();signal.addEventListener('abort',()=>{aborted();reject(Error('processing_failed'))},{once:true})}))
  await serve(f,async send=>{
    const controller=new AbortController()
    const request=send('/api/private-photo/self',{method:'PUT',headers:{'Content-Type':'application/octet-stream','If-Match':'1','Idempotency-Key':rid},body:Buffer.from('input'),signal:controller.signal})
    await started;controller.abort();await assert.rejects(request);await stopped
  })
  assert.equal(f.pool.puts,0);assert.equal(f.pool.prepared,false)
})
test('upload preserves existing processed-version journal and uses only bound actor arguments',async()=>{
  const f=fixture();await serve(f,async send=>{
    const r=await send('/api/private-photo/self',{method:'POST',headers:{'Content-Type':'application/octet-stream','If-Match':'1','Idempotency-Key':rid,'X-Photo-Slot':'2'},body:Buffer.from('untrusted input')})
    assert.equal(r.status,200)
  })
  const prepare=f.pool.calls.find(c=>c.sql.includes('photo_gallery_prepare('))
  assert.match(prepare.sql,/\$8::jsonb/);assert.equal(prepare.args[0],u);assert.equal(prepare.args[1],rid)
  assert.equal(prepare.args[5],digest(bytes));assert.equal(f.pool.puts,1)
  assert.ok(f.pool.calls.some(c=>c.sql.includes('photo_apply(')))
})
test('database contract rejects arbitrary SQL/actor, blocks recovery and poisons on uncertain commit',async()=>{
  const pool=new FakePool(),db=createCloudPhotoDatabase(pool,async()=>u);await db.check()
  for(const [name,args] of [['DROP',[]],['photo_status',[cid]],['photo_recovery_list',[]]])await assert.rejects(db.call(name,...args))
  pool.failCommit=true
  await assert.rejects(db.call('photo_status',u),/photo_database_outcome_unconfirmed/)
  const n=pool.calls.length;await assert.rejects(db.call('photo_status',u));assert.equal(pool.calls.length,n);assert.equal(db.ready,false)
})
test('failed upload verification reuses exact journal cleanup, then stops service for review',async()=>{
  const f=fixture();f.pool.corruptStored=true;f.pool.abortCleanup=true
  await serve(f,async send=>{
    const r=await send('/api/private-photo/self',{method:'PUT',headers:{'Content-Type':'application/octet-stream','If-Match':'1','Idempotency-Key':rid},body:Buffer.from('input')})
    assert.equal(r.status,503);assert.equal((await send('/readyz')).status,503)
  })
  assert.equal(f.pool.puts,1);assert.equal(f.pool.removes,1)
  assert.ok(!f.pool.calls.some(c=>c.sql.includes('photo_apply(')))
  assert.ok(f.pool.calls.some(c=>c.sql.includes('photo_deleted(')&&c.args[0]===u&&c.args[1]===rid&&c.args[2]===rid))
  const deletion=f.outbound.find(c=>c.options.method==='DELETE');assert.deepEqual(JSON.parse(deletion.options.body),{prefixes:[key]})
})
test('uncertain database commit returns no photo bytes and makes readiness fail closed',async()=>{
  const f=fixture();await serve(f,async send=>{
    f.pool.failCommit=true
    const r=await send('/api/private-photo/self');assert.equal(r.status,503)
    assert.doesNotMatch(await r.text(),/synthetic-normalized-jpeg/)
    assert.equal((await send('/readyz')).status,503)
  })
})
test('Storage transport is fixed-project/exact-key and never creates signed or public URLs',async()=>{
  const calls=[],s=createCloudPrivateStorage(config.storageKey,async(url,o)=>{calls.push({url,o});return json({})})
  await assert.rejects(s.get('../foreign.jpg'));await assert.rejects(s.put('foreign/key.jpg',bytes))
  assert.equal(calls.length,0)
  await s.put(key,bytes);assert.equal(calls.length,1)
  assert.equal(calls[0].o.headers.Authorization,undefined)
  assert.equal(calls[0].url,`https://exampleprojectrefabc.supabase.co/storage/v1/object/private-profile-photos/${key}`)
  assert.equal(calls[0].o.headers['x-upsert'],'false');assert.equal(calls[0].o.redirect,'error')
})
