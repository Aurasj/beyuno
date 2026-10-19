import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import sharp from 'sharp'
import {beginFixture,authenticatedClient,finishFixture,expectedMatchingMigrationCount} from '../scripts/chat-local-fixture.mjs'
import {owner,q,clockSql,member,psql} from '../scripts/matching-synthetic-publication-fixtures.mjs'
import {photoDb,localStorageKey,BUCKET} from '../scripts/private-photo/database.mjs'
import {createPrivateStorage} from '../scripts/private-photo/storage.mjs'
import {createPhotoManagement,digest} from '../scripts/private-photo/management.mjs'
import {photoPreservation,cleanupPhotoFixture} from '../scripts/private-photo/fixtures.mjs'
import {startPhotoService,authVerifier} from '../scripts/private-photo/service.mjs'
import {processPhoto} from '../scripts/private-photo/processor.mjs'
import {createAcceptanceDiagnostics} from '../scripts/acceptance-diagnostics.mjs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createServer} from 'vite'
import {enroll} from '../scripts/profile-disclosure-fixtures.mjs'
import {sendSql} from '../scripts/messaging-acceptance.mjs'

test('private photo local database and HTTP integration',{timeout:180000},async t=>{
 if(process.env.PHOTO_STORAGE_TEST!=='1')throw Error('explicit_local_photo_storage_test_required')
 const baseline=await photoPreservation();assert.equal(baseline.protected.users.count,6);assert.equal(baseline.schema.migration_ledger.count,await expectedMatchingMigrationCount())
 let run,server,vite,browser;const clients=[],diagnostics=createAcceptanceDiagnostics(),storage=createPrivateStorage(localStorageKey())
 try{
  // Acquire approved port BEFORE creating fixtures; a conflict stops the run.
  let manager=createPhotoManagement({db:photoDb,storage})
  let verify=()=>null
  server=await startPhotoService({verify:(...args)=>verify(...args),management:manager,initialize:async()=>{await storage.check();assert.deepEqual(await photoDb('photo_recovery_list'),[])}})
  if(process.env.PHOTO_BROWSER_TEST==='1'){
   const {chromium}=await import(pathToFileURL(process.env.CHAT_E2E_PLAYWRIGHT??join(homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node','node_modules','playwright-core','index.mjs')).href)
   browser=await chromium.launch({headless:true})
   vite=await createServer({server:{host:'127.0.0.1',port:5173,strictPort:true},logLevel:'silent'})
   await vite.listen() // exact allowed browser origin; no fallback port
  }
  run=await beginFixture({diagnostics})
  for(const account of run.pair)clients.push(await authenticatedClient(run,account))
  const tokens=await Promise.all(clients.map(async c=>(await c.auth.getSession()).data.session.access_token))
  verify=authVerifier(run.config.key)
  const [u,v]=run.pair.map(a=>a.id)
  const image=await sharp({create:{width:24,height:32,channels:3,background:'#998877'}}).withMetadata().withExifMerge({IFD0:{Artist:'SYNTHETIC'},IFD3:{GPSLatitudeRef:'N',GPSLatitude:'1/1 2/1 3/1'}}).png().toBuffer()
  async function request(method='GET',path='status',{body,token=tokens[0],id=randomUUID(),revision=0,extra={}}={}){
   return fetch(`http://127.0.0.1:55330/api/private-photo/${path}`,{method,headers:{Origin:'http://127.0.0.1:5173',Authorization:`Bearer ${token}`,...(method==='PUT'||method==='DELETE'?{'Content-Type':'application/octet-stream','Idempotency-Key':id,'If-Match':String(revision)}:{}),...extra},body,signal:AbortSignal.timeout(15000)})
  }
  await t.test('anonymous and spoofed owner/path requests denied',async()=>{
   assert.equal((await request('GET','status',{token:'invalid'})).status,401)
   assert.equal((await request('GET',`self?owner=${v}`)).status,404)
   assert.equal((await request('GET','peer')).status,400) // Missing exact conversation/handle is rejected.
   assert.deepEqual(await (await request()).json(),{revision:0,has_photo:false,cleanup_pending:false})
   const forged={...run,f:{...run.f,users:[randomUUID(),randomUUID()]}}
   await assert.rejects(cleanupPhotoFixture(forged,{remove:()=>assert.fail('cleanup must prove exact owners before any Storage call')}))
  })
  let firstKey
  await t.test('owner uploads only normalized image and reads privately; peer sees no photo',async()=>{
   const r=await request('PUT','self',{body:image});assert.equal(r.status,200);assert.equal((await r.json()).revision,1)
   const meta=await photoDb('photo_read',u);firstKey=meta.key
   const stored=await storage.get(meta.key),m=await sharp(stored).metadata()
   assert.equal(m.format,'jpeg');assert.equal(m.exif,undefined);assert.equal(m.icc,undefined);assert.equal(stored.includes(Buffer.from('SYNTHETIC')),false)
   const own=await request('GET','self');assert.equal(own.status,200);assert.equal(own.headers.get('content-type'),'image/jpeg');assert.match(own.headers.get('cache-control'),/no-store/)
   assert.ok(Buffer.from(await own.arrayBuffer()).equals(stored))
   assert.equal((await request('GET','self',{token:tokens[1]})).status,404)
  })
  await t.test('direct bucket listing, raw uploads, reads, signing, replacement, removal denied to browser',async()=>{
   for(const token of [run.config.key,tokens[0],tokens[1]]){
    const headers={apikey:run.config.key,Authorization:`Bearer ${token}`}
    const base=`${run.config.url}/storage/v1`
    const read=await fetch(`${base}/object/${BUCKET}/${firstKey}`,{headers});assert.equal(read.ok,false)
    const pub=await fetch(`${base}/object/public/${BUCKET}/${firstKey}`,{headers});assert.equal(pub.ok,false)
    for(const [path,method,body,contentType] of [
     [`/object/${BUCKET}/${randomUUID()}.jpg`,'POST',image,'image/jpeg'],
     [`/object/${BUCKET}/${firstKey}`,'PUT',image,'image/jpeg'],
     [`/object/sign/${BUCKET}/${firstKey}`,'POST',JSON.stringify({expiresIn:60}),'application/json'],
     [`/object/${BUCKET}`,'DELETE',JSON.stringify({prefixes:[firstKey]}),'application/json'],
    ]){
     const r=await fetch(base+path,{method,headers:{...headers,'Content-Type':contentType},body})
     if(method==='DELETE'&&r.ok)assert.deepEqual(await r.json(),[],'browser delete must have no effect')
     else assert.equal(r.ok,false,`browser ${method} must be denied`)
    }
    const list=await fetch(`${base}/object/list/${BUCKET}`,{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({prefix:'',limit:100})})
    assert.ok(!list.ok||(await list.json()).length===0)
   }
  })
  await t.test('private SQL tables and backend functions denied to client roles',async()=>{
   for(const role of ['anon','authenticated','service_role','matching_shadow_worker']){
    const allowed=await owner(`select has_table_privilege(${q(role)},'private.photo_assets','select') or has_table_privilege(${q(role)},'private.photo_assets','insert') or has_function_privilege(${q(role)},'private.photo_prepare(uuid,uuid,text,text,bigint,text,integer)','execute');`)
    assert.equal(allowed,'f')
   }
  })
  await t.test('invalid images never persist; HTTP duplicate receipt cannot mutate twice',async()=>{
   const before=await photoDb('photo_status',u)
   assert.notEqual((await request('PUT','self',{revision:1,body:Buffer.from('<svg/>')})).status,200)
   assert.deepEqual(await photoDb('photo_status',u),before)
   const id=randomUUID()
   const a=await request('PUT','self',{id,revision:1,body:image});assert.equal(a.status,200);const receipt=await a.json()
   const b=await request('PUT','self',{id,revision:1,body:image});assert.equal(b.status,200);assert.deepEqual(await b.json(),receipt)
   assert.equal((await photoDb('photo_status',u)).revision,2)
   const changed=await request('PUT','self',{id,revision:1,body:await sharp(image).jpeg().toBuffer()});assert.equal(changed.status,409)
  })
  // Remaining concurrency/failure tests call the SAME privileged boundary from
  // genuine independent psql sessions, not sequential JS state simulations.
  const bytes=await processPhoto(image)
  let revision=2
  const prepare=(user=u,rid=randomUUID(),rev=revision)=>photoDb('photo_prepare',user,rid,digest(rid),'put',rev,digest(bytes),bytes.length)
  await t.test('two independent sessions compete for one owner revision; one wins',async()=>{
   const ids=[randomUUID(),randomUUID()]
   const settled=await Promise.allSettled(ids.map(id=>prepare(u,id)))
   assert.equal(settled.filter(x=>x.status==='fulfilled').length,1)
   assert.equal(settled.filter(x=>x.status==='rejected').length,1)
   await manager.recover();assert.equal((await photoDb('photo_status',u)).revision,2)
  })
  await t.test('aborted upload is fenced against a late Storage write',async()=>{
   const id=randomUUID(),op=await prepare(u,id)
   let ready;const held=new Promise(r=>{ready=r})
   const transaction=psql(`set local role photo_storage_backend;select private.photo_abort(${q(u)},${q(id)});select 'photo_fence_held';select pg_sleep(0.5);`,{role:null,onOutput:s=>{if(s.includes('photo_fence_held'))ready()}})
   await Promise.race([held,transaction.then(()=>{throw Error('fence_holder_failed')})])
   await assert.rejects(storage.put(op.key,bytes))
   await transaction
   await manager.recover()
   assert.equal(await owner(`select count(*) from storage.objects where bucket_id=${q(BUCKET)} and name=${q(op.key)};`),'0')
  })
  await t.test('concurrent replacements use independent database sessions and commit only once',async()=>{
   const requests=[randomUUID(),randomUUID()].map(id=>({requestId:id,hash:digest(id),action:'put',revision,bytes}))
   const results=await Promise.allSettled(requests.map(r=>manager.mutate(u,r)))
   assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
   assert.equal(results.filter(r=>r.status==='rejected').length,1)
   revision++
   assert.equal((await manager.status(u)).revision,revision)
  })
  await t.test('upload response loss leaves no active replacement or orphan',async()=>{
   const id=randomUUID()
   const m=createPhotoManagement({db:photoDb,storage:{...storage,put:async(key,value)=>{await storage.put(key,value);throw Error('synthetic_lost_storage_ack')}}})
   await assert.rejects(m.mutate(u,{requestId:id,hash:digest(id),action:'put',revision,bytes}))
   assert.equal((await manager.status(u)).revision,revision)
   assert.equal(await owner(`select count(*) from private.photo_assets a join storage.objects o on o.bucket_id=${q(BUCKET)} and o.name=a.object_key where a.user_id=${q(u)} and a.state<>'active';`),'0')
  })
  await t.test('crash after upload, before activation: restart deletes only staged object',async()=>{
   const id=randomUUID(),op=await prepare(u,id)
   await storage.put(op.key,bytes);assert.ok((await storage.get(op.key)).length)
   await manager.recover()
   assert.equal((await photoDb('photo_status',u)).revision,revision)
   await assert.rejects(storage.get(op.key))
  })
  await t.test('lost commit acknowledgment returns original receipt without deleting active object',async()=>{
   let injected=false
   const db=async(name,...args)=>{const result=await photoDb(name,...args);if(name==='photo_apply'&&!injected){injected=true;throw Error('synthetic_lost_ack')}return result}
   const m=createPhotoManagement({db,storage}),id=randomUUID(),input={requestId:id,hash:digest(id),action:'put',revision,bytes}
   const a=await m.mutate(u,input);revision++;assert.equal(a.revision,revision)
   assert.deepEqual(await m.mutate(u,input),a);assert.ok((await m.read(u)).length)
  })
  await t.test('cleanup failure stays durable; retry completes without another replacement',async()=>{
   let fail=true
   const s={...storage,remove:async key=>{if(fail)throw Error('synthetic_delete_outage');return storage.remove(key)}}
   const m=createPhotoManagement({db:photoDb,storage:s}),id=randomUUID(),input={requestId:id,hash:digest(id),action:'put',revision,bytes}
   await assert.rejects(m.mutate(u,input));assert.equal((await m.status(u)).cleanup_pending,true)
   fail=false;revision++;assert.equal((await m.mutate(u,input)).revision,revision)
   assert.equal((await m.status(u)).cleanup_pending,false)
  })
  await t.test('owner removes privately; retry old upload never resurrects; no active object remains',async()=>{
   const id=randomUUID(),request={requestId:id,hash:digest(id),action:'remove',revision}
   const a=await manager.mutate(u,request);revision++;assert.equal(a.has_photo,false);assert.equal(a.revision,revision)
   assert.deepEqual(await manager.mutate(u,request),a);assert.equal(await manager.read(u),null)
   assert.equal(await owner(`select count(*) from storage.objects where bucket_id=${q(BUCKET)};`),'0')
  })
  await t.test('persisted Level 4 and enrollment never grant peer photos or add keys to disclosure',async()=>{
   const id=randomUUID(),input={requestId:id,hash:digest(id),action:'put',revision,bytes}
   await manager.mutate(u,input);revision++
   await enroll(run.f)
   for(const [user,count] of [[u,12],[v,8]])await member(user,Array.from({length:count},()=>sendSql(run.match.conversation,'Synthetic hello',randomUUID())).join(''))
   for(const user of [u,v]){
    const progress=JSON.parse(await member(user,`select public.get_conversation_reveal_progress(${q(run.match.conversation)});`))
    assert.equal(progress.unlocked_level,4)
    const disclosure=JSON.parse(await member(user,`select public.get_conversation_disclosure(${q(run.match.conversation)});`))
    assert.equal(disclosure.photo_access,false)
    assert.deepEqual(Object.keys(disclosure).sort(),['authorized','disclosure_enabled','fields','photo_access','policy_version','unlocked_level'])
    assert.ok(Object.keys(disclosure.fields).every(k=>['interests','first_name','age','bio'].includes(k)))
   }
   assert.equal((await request('GET','peer',{token:tokens[1]})).status,400)
   assert.equal((await request('GET','self',{token:tokens[1]})).status,404)
   await manager.mutate(u,{requestId:randomUUID(),hash:digest('remove-level-four-fixture'),action:'remove',revision});revision++
  })
  // Safety closure intentionally cannot be undone by restoring a safety flag.
  // Run this AFTER the live-conversation milestone checks.
  await t.test('safety restriction blocks owner reads and mutations without changing photo revision',async()=>{
   await owner(clockSql(run.f,'20:04',`update private.matching_account_state set safety_excluded=true where user_id=${q(u)};`))
   try{await assert.rejects(manager.read(u));await assert.rejects(prepare(u,randomUUID(),revision))}
   finally{await owner(clockSql(run.f,'20:04',`update private.matching_account_state set safety_excluded=false where user_id=${q(u)};`))}
   assert.equal((await manager.status(u)).revision,revision)
  })
  await t.test('real authenticated My Profile mobile upload, refresh, replace, remove and logout',{skip:process.env.PHOTO_BROWSER_TEST!=='1'},async()=>{
   const context=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'})
   let stage='login_navigation'
   try{
    await context.route('**/*',r=>['http://127.0.0.1:5173',run.config.url].includes(new URL(r.request().url()).origin)?r.continue():r.abort())
    const page=await context.newPage();page.setDefaultTimeout(15000)
    const errors=[];page.on('pageerror',()=>errors.push('browser_error'))
    await page.goto('http://127.0.0.1:5173/login',{waitUntil:'domcontentloaded',timeout:45000})
    stage='login'
    await page.getByLabel('Email',{exact:true}).fill(run.pair[0].email)
    await page.getByLabel('Password',{exact:true}).fill(run.pair[0].password)
    await page.getByRole('button',{name:'Log in',exact:true}).click()
    await page.waitForURL('**/app/today',{timeout:15000})
    stage='profile_navigation'
    await page.goto('http://127.0.0.1:5173/app/profile',{waitUntil:'domcontentloaded',timeout:30000})
    const panel=page.getByRole('region',{name:'Your private photos',exact:true})
    await panel.getByText('0 of 3 photos saved. No photos saved yet.',{exact:true}).waitFor()
    stage='upload'
    await panel.getByLabel('Choose a photo for slot 1 (JPEG, PNG or WebP, up to 5 MB)').setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:image})
    await panel.getByRole('button',{name:'Add photo 1',exact:true}).click()
    await panel.getByRole('img',{name:'Your private photo 1'}).waitFor()
    assert.match(await panel.getByRole('img').getAttribute('src'),/^blob:/)
    stage='refresh'
    await page.reload({waitUntil:'domcontentloaded'});await panel.getByRole('img').waitFor()
    stage='replace'
    await panel.getByLabel('Choose a photo for slot 1 (JPEG, PNG or WebP, up to 5 MB)').setInputFiles({name:'synthetic-again.png',mimeType:'image/png',buffer:image})
    await panel.getByRole('button',{name:'Replace photo 1',exact:true}).click();await panel.getByRole('img').waitFor()
    stage='access_loss'
    const deny=async r=>r.request().method()==='GET'?r.fulfill({status:403,contentType:'application/json',body:'{"error":"photo_request_denied"}'}):r.continue()
    await page.route('**/api/private-photo/self',deny)
    await panel.getByRole('button',{name:'Reload gallery',exact:true}).click();await panel.getByRole('alert').waitFor()
    assert.equal(await panel.getByRole('img').count(),0)
    await page.unroute('**/api/private-photo/self',deny)
    await panel.getByRole('button',{name:'Reload gallery',exact:true}).click();await panel.getByRole('img').waitFor()
    stage='remove'
    await panel.getByRole('button',{name:'Remove photo 1',exact:true}).click();await panel.getByText('0 of 3 photos saved. No photos saved yet.',{exact:true}).waitFor()
    assert.equal(await panel.getByRole('img').count(),0)
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    stage='malformed'
    // Invalid content cannot create a preview; stale personal bytes stay hidden.
    await panel.getByLabel('Choose a photo for slot 1 (JPEG, PNG or WebP, up to 5 MB)').setInputFiles({name:'invalid.png',mimeType:'image/png',buffer:Buffer.from('malformed')})
    await panel.getByRole('button',{name:'Add photo 1',exact:true}).click();await panel.getByRole('alert').waitFor()
    assert.equal(await panel.getByRole('img').count(),0)
    assert.equal(await panel.getByRole('button',{name:'Retry same request',exact:true}).count(),1)
    await panel.getByRole('button',{name:'Reload gallery',exact:true}).click();await panel.getByText('0 of 3 photos saved. No photos saved yet.',{exact:true}).waitFor()
    assert.deepEqual(errors,[])
    stage='logout'
    await page.getByRole('button',{name:'Log out',exact:true}).click()
    await page.waitForURL('**/login');assert.equal(await page.getByRole('img',{name:'Your private photo 1'}).count(),0)
   }catch{throw Error(`photo_browser_failed_${stage}`)}finally{await context.close()}
  })
 }finally{
  await browser?.close();await vite?.close()
  if(server){server.closeAllConnections();await new Promise(r=>server.close(r))}
  let cleanupError
  for(const client of clients)try{const r=await client.auth.signOut();if(r.error)cleanupError=true}catch{cleanupError=true}
  if(run){try{await cleanupPhotoFixture(run,storage)}catch{cleanupError=true}
   if(!cleanupError)try{await finishFixture(run)}catch{cleanupError=true}}
  assert.equal(cleanupError,undefined,'exact_photo_fixture_cleanup_or_preservation_failed')
 }
 assert.deepEqual(await photoPreservation(),baseline,'strict_photo_preservation_failed')
 console.log('Private photo integration: full protected rows, legal/profile/interests/enrollment/safety/matching data and reviewed migration ledger unchanged; exact synthetic and Storage cleanup verified.')
})
