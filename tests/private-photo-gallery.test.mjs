import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import sharp from 'sharp'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createServer} from 'vite'
import {beginFixture,authenticatedClient,finishFixture,expectedMatchingMigrationCount} from '../scripts/chat-local-fixture.mjs'
import {owner,q,member} from '../scripts/matching-synthetic-publication-fixtures.mjs'
import {sendSql} from '../scripts/messaging-acceptance.mjs'
import {enroll} from '../scripts/profile-disclosure-fixtures.mjs'
import {photoDb,localStorageKey,BUCKET} from '../scripts/private-photo/database.mjs'
import {createPrivateStorage} from '../scripts/private-photo/storage.mjs'
import {createPhotoManagement,digest} from '../scripts/private-photo/management.mjs'
import {photoPreservation,cleanupPhotoFixture} from '../scripts/private-photo/fixtures.mjs'
import {startPhotoService,authVerifier} from '../scripts/private-photo/service.mjs'
import {processPhoto} from '../scripts/private-photo/processor.mjs'
import {createAcceptanceDiagnostics} from '../scripts/acceptance-diagnostics.mjs'

test('private gallery local SQL/HTTP/browser integration',{timeout:240000},async t=>{
 if(process.env.PHOTO_GALLERY_TEST!=='1')throw Error('explicit_local_gallery_test_required')
 const before=await photoPreservation();assert.equal(before.protected.users.count,6);assert.equal(before.schema.migration_ledger.count,await expectedMatchingMigrationCount())
 const storage=createPrivateStorage(localStorageKey()),manager=createPhotoManagement({db:photoDb,storage})
 let run,server,vite,browser,rateNow=Date.now(),verify=()=>null;const clients=[]
 try{
  server=await startPhotoService({verify:(...args)=>verify(...args),management:manager,now:()=>rateNow,initialize:async()=>{await storage.check();assert.deepEqual(await photoDb('photo_recovery_list'),[])}})
  if(process.env.PHOTO_BROWSER_TEST==='1'){
   const {chromium}=await import(pathToFileURL(process.env.CHAT_E2E_PLAYWRIGHT??join(homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node','node_modules','playwright-core','index.mjs')).href)
   browser=await chromium.launch({headless:true});vite=await createServer({server:{host:'127.0.0.1',port:5173,strictPort:true},logLevel:'silent'});await vite.listen()
  }
  run=await beginFixture({diagnostics:createAcceptanceDiagnostics()})
  for(const account of run.pair)clients.push(await authenticatedClient(run,account))
  const tokens=await Promise.all(clients.map(async c=>(await c.auth.getSession()).data.session.access_token))
  verify=authVerifier(run.config.key)
  const [u,v]=run.pair.map(a=>a.id)
  const image=await sharp({create:{width:36,height:24,channels:3,background:'#ba9988'}}).withMetadata().withExifMerge({IFD3:{GPSLatitudeRef:'N',GPSLatitude:'1/1 2/1 3/1'},IFD0:{Artist:'SYNTHETIC'}}).png().toBuffer()
  const bytes=await processPhoto(image)
  const state=()=>manager.gallery(u)
  async function mutate(action,details,options={}){
   const revision=(await state()).revision,id=randomUUID()
   return manager.mutate(u,{requestId:id,hash:digest(id),action:['add','replace'].includes(action)?'put':'remove',revision,bytes:['add','replace'].includes(action)?bytes:undefined,gallery:{action,details},...options})
  }
  async function http(method,path='self',{slot,body,token=tokens[0],revision,id=randomUUID(),headers={}}={}){
   return fetch(`http://127.0.0.1:55330/api/private-photo/${path}`,{method,headers:{Origin:'http://127.0.0.1:5173',Authorization:`Bearer ${token}`,...(method!=='GET'?{'Content-Type':method==='PATCH'?'application/json':'application/octet-stream','If-Match':String(revision??(await state()).revision),'Idempotency-Key':id}:{}),...(slot===undefined?{}:{'X-Photo-Slot':String(slot)}),...headers},body,signal:AbortSignal.timeout(18000)})
  }
  function shape(g,count){
   assert.equal(g.photos.length,count);assert.equal(g.photos.filter(p=>p.primary).length,count?1:0)
   assert.deepEqual(g.photos.map(p=>p.position),Array.from({length:count},(_,i)=>i+1))
   assert.equal(new Set(g.photos.map(p=>p.slot)).size,count)
   assert.deepEqual(Object.keys(g).sort(),['cleanup_pending','photos','revision'])
   for(const p of g.photos)assert.deepEqual(Object.keys(p).sort(),['position','primary','slot'])
  }
  await t.test('empty gallery, anonymous denial and malformed ownership selectors',async()=>{
   shape(await state(),0)
   assert.equal((await http('GET','gallery',{token:'invalid'})).status,401)
   assert.equal((await http('GET','gallery?owner=other')).status,404)
   assert.equal((await http('GET','self',{slot:4})).status,400)
   assert.equal((await http('GET','peer')).status,400)
  })
  await t.test('one, two, three authenticated uploads use normalized private objects',async()=>{
   for(const slot of [1,2,3]){
    const r=await http('POST','self',{slot,body:image});assert.equal(r.status,200);shape(await r.json(),slot)
    const asset=await photoDb('photo_gallery_read',u,slot),stored=await storage.get(asset.key),m=await sharp(stored).metadata()
    assert.equal(m.format,'jpeg');assert.equal(m.exif,undefined);assert.equal(m.icc,undefined);assert.equal(stored.includes(Buffer.from('SYNTHETIC')),false)
    assert.equal((await http('GET','self',{slot})).status,200)
   }
  })
  await t.test('fourth photo and direct over-capacity SQL are rejected',async()=>{
   assert.equal((await http('POST','self',{slot:3,body:image})).status,409)
   const id=randomUUID(),rev=(await state()).revision
   const result=await owner(`select private.photo_prepare(${q(u)},${q(id)},${q(digest(id))},'put',${rev},${q(digest(bytes))},${bytes.length});update private.photo_assets set state='active' where user_id=${q(u)} and request_id=${q(id)};set constraints all immediate;rollback;`).then(()=>null,e=>e.message)
   assert.equal(result,'database_23514');shape(await state(),3)
  })
  await t.test('each slot replacement retires exactly its old object',async()=>{
   for(const slot of [1,2,3]){
    const old=await photoDb('photo_gallery_read',u,slot)
    const r=await http('PUT','self',{slot,body:image});assert.equal(r.status,200)
    const current=await photoDb('photo_gallery_read',u,slot);assert.notEqual(current.asset,old.asset)
    await assert.rejects(storage.get(old.key));shape(await state(),3)
   }
  })
  await t.test('primary/reordering persist; old receipt never replays metadata',async()=>{
   const id=randomUUID(),revision=(await state()).revision,body=JSON.stringify({action:'primary',slot:3})
   const r=await http('PATCH','self',{id,revision,body});assert.equal(r.status,200);const receipt=await r.json()
   assert.equal(receipt.photos.find(p=>p.primary).slot,3)
   const reorder=await http('PATCH','self',{body:JSON.stringify({action:'reorder',order:[3,1,2]})});assert.equal(reorder.status,200)
   assert.deepEqual((await state()).photos.map(p=>p.slot),[3,1,2])
   const retry=await http('PATCH','self',{id,revision,body});assert.equal(retry.status,200);assert.deepEqual(await retry.json(),receipt)
   assert.deepEqual((await state()).photos.map(p=>p.slot),[3,1,2])
  })
  // Advance only the injected HTTP rate window, never any database/Auth/product clock.
  rateNow+=60_000
  await t.test('primary removal uses first remaining ordered photo',async()=>{
   const old=await photoDb('photo_gallery_read',u,3)
   const r=await http('DELETE','self',{slot:3});assert.equal(r.status,200)
   const g=await state();shape(g,2);assert.equal(g.photos.find(p=>p.primary).slot,1);assert.deepEqual(g.photos.map(p=>p.slot),[1,2])
   await assert.rejects(storage.get(old.key))
  })
  await t.test('independent sessions compete for the final slot, only one commits',async()=>{
   const revision=(await state()).revision
   const results=await Promise.allSettled([1,2].map(()=>mutate('add',{slot:3},{revision})))
   assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.filter(r=>r.status==='rejected').length,1)
   assert.equal((await state()).revision,revision+1);shape(await state(),3)
  })
  await t.test('primary/reorder concurrency has one revision winner, stale mutations rejected',async()=>{
   const revision=(await state()).revision
   const results=await Promise.allSettled([mutate('primary',{slot:2},{revision}),mutate('reorder',{order:[2,3,1]},{revision})])
   assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.filter(r=>r.status==='rejected').length,1)
   shape(await state(),3);await assert.rejects(mutate('primary',{slot:1},{revision}))
  })
  await t.test('invalid orders, duplicate slots, unknown payload fields and cross-user slots denied',async()=>{
   const prior=await state()
   for(const details of [{order:[1,1,2]},{order:[1,2]},{order:[1,2,4]},{order:'bad'},{order:[1,2,3],owner:'other'}])await assert.rejects(mutate('reorder',details))
   assert.equal((await http('PATCH','self',{body:JSON.stringify({action:'primary',slot:1,owner:'other'})})).status,400)
   for(const slot of [1,2,3])assert.equal((await http('GET','self',{slot,token:tokens[1]})).status,404)
   shape(await (await http('GET','gallery',{token:tokens[1]})).json(),0)
   const key=(await photoDb('photo_gallery_read',u,1)).key
   for(const token of [run.config.key,tokens[0],tokens[1]]){
    const h={apikey:run.config.key,Authorization:`Bearer ${token}`}
    assert.equal((await fetch(`${run.config.url}/storage/v1/object/${BUCKET}/${key}`,{headers:h})).ok,false)
    assert.equal((await fetch(`${run.config.url}/storage/v1/object/public/${BUCKET}/${key}`,{headers:h})).ok,false)
   }
   assert.deepEqual(await state(),prior)
  })
  await t.test('interrupted replacement cleans only staged object and preserves gallery',async()=>{
   const prior=await state(),id=randomUUID()
   const staged=await photoDb('photo_gallery_prepare',u,id,digest(id),'replace',prior.revision,digest(bytes),bytes.length,JSON.stringify({slot:2}))
   await storage.put(staged.key,bytes);await manager.recover();await assert.rejects(storage.get(staged.key))
   assert.deepEqual(await state(),prior)
  })
  await t.test('lost activation acknowledgment and cleanup failure keep durable gallery receipts',async()=>{
   let lost=true
   const db=async(name,...args)=>{const value=await photoDb(name,...args);if(name==='photo_apply'&&lost){lost=false;throw Error('synthetic_lost_ack')}return value}
   const m=createPhotoManagement({db,storage}),id=randomUUID(),request={requestId:id,hash:digest(id),action:'put',revision:(await state()).revision,bytes,gallery:{action:'replace',details:{slot:2}}}
   const receipt=await m.mutate(u,request);assert.deepEqual(await m.mutate(u,request),receipt)
   let fail=true
   const s={...storage,remove:async key=>{if(fail)throw Error('synthetic_storage_outage');return storage.remove(key)}}
   const retrying=createPhotoManagement({db:photoDb,storage:s}),id2=randomUUID(),op={...request,requestId:id2,hash:digest(id2),revision:(await state()).revision}
   await assert.rejects(retrying.mutate(u,op));assert.equal((await state()).cleanup_pending,true)
   fail=false;await retrying.mutate(u,op);assert.equal((await state()).cleanup_pending,false);shape(await state(),3)
  })
  await t.test('legacy single-photo compatibility leaves old asset and receipt untouched',async()=>{
   const id=randomUUID(),request={requestId:id,hash:digest(id),action:'put',revision:0,bytes}
   const receipt=await manager.mutate(v,request),asset=await photoDb('photo_read',v)
   await owner(`delete from private.photo_gallery_items where user_id=${q(v)};`)
   const rowHash=()=>owner(`select md5(to_jsonb(a)::text) from private.photo_assets a where id=${q(asset.asset)};`)
   const oldHash=await rowHash();shape(await manager.gallery(v),1)
   assert.equal(await owner(`select count(*) from private.photo_gallery_items where user_id=${q(v)};`),'0')
   const addId=randomUUID()
   await manager.mutate(v,{requestId:addId,hash:digest(addId),action:'put',revision:1,bytes,gallery:{action:'add',details:{slot:2}}})
   assert.equal(await rowHash(),oldHash);assert.deepEqual(await manager.mutate(v,request),receipt);shape(await manager.gallery(v),2)
  })
  await t.test('private tables/constraints cannot be bypassed by browser roles',async()=>{
   for(const role of ['anon','authenticated','service_role','matching_shadow_worker'])for(const table of ['photo_gallery_items','photo_gallery_changes']){
    assert.equal(await owner(`select has_table_privilege(${q(role)},${q('private.'+table)},'select') or has_table_privilege(${q(role)},${q('private.'+table)},'insert') or has_function_privilege(${q(role)},'private.photo_gallery_prepare(uuid,uuid,text,text,bigint,text,integer,jsonb)','execute');`),'f')
   }
   const g=await state(),asset=(await photoDb('photo_gallery_read',u,1)).asset
   for(const sql of [`update private.photo_accounts set active_asset=null where user_id=${q(u)};`,`update private.photo_gallery_items set position=1 where user_id=${q(u)};`,`delete from private.photo_gallery_items where user_id=${q(u)} and asset_id=${q(asset)};`]){
    await assert.rejects(owner(sql+'set constraints all immediate;rollback;'))
   }
   assert.deepEqual(await state(),g)
  })
  await t.test('missing, active Level 4 and revoked enrollment never release gallery data to peers',async()=>{
   const cid=run.match.conversation
   const beforeEnrollment=await clients[0].rpc('get_conversation_disclosure',{p_conversation:cid});assert.ok(beforeEnrollment.error)
   await enroll(run.f)
   for(const [user,count] of [[u,12],[v,8]])await member(user,Array.from({length:count},()=>sendSql(cid,'Synthetic hello',randomUUID())).join(''))
   for(const c of clients){
    const {data,error}=await c.rpc('get_conversation_disclosure',{p_conversation:cid});assert.equal(error,null);assert.equal(data.unlocked_level,4);assert.equal(data.photo_access,false)
    assert.ok(Object.keys(data.fields).every(k=>['first_name','age','bio','interests'].includes(k)))
   }
   await clients[1].rpc('revoke_profile_disclosure_enrollment')
   assert.ok((await clients[0].rpc('get_conversation_disclosure',{p_conversation:cid})).error)
   assert.equal((await http('GET','peer')).status,400);shape(await manager.gallery(v),2)
  })
  // Start the UI from zero using only authorized per-slot operations.
  for(const p of (await state()).photos)await mutate('remove',{slot:p.slot})
  rateNow+=60_000
  await t.test('real mobile/desktop gallery controls, primary fallback, persistence, access loss and logout',{skip:process.env.PHOTO_BROWSER_TEST!=='1'},async()=>{
   const context=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});let stage='login'
   try{
    await context.route('**/*',r=>['http://127.0.0.1:5173',run.config.url].includes(new URL(r.request().url()).origin)?r.continue():r.abort())
    const page=await context.newPage();page.setDefaultTimeout(20000)
    await page.goto('http://127.0.0.1:5173/login',{waitUntil:'domcontentloaded',timeout:45000})
    await page.getByLabel('Email',{exact:true}).fill(run.pair[0].email);await page.getByLabel('Password',{exact:true}).fill(run.pair[0].password)
    await page.getByRole('button',{name:'Log in',exact:true}).click();await page.waitForURL('**/app/today')
    stage='profile';await page.goto('http://127.0.0.1:5173/app/profile',{waitUntil:'domcontentloaded'})
    const panel=page.getByRole('region',{name:'Your private photos',exact:true})
    await panel.getByText('0 of 3 photos saved. No photos saved yet.',{exact:true}).waitFor()
    for(const slot of [1,2,3]){
     stage='add_'+slot
     await panel.getByLabel(`Choose a photo for slot ${slot} (JPEG, PNG or WebP, up to 5 MB)`).setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:image})
     await panel.getByRole('button',{name:`Add photo ${slot}`,exact:true}).click();await panel.getByText(`${slot} of 3 photos saved.`,{exact:true}).waitFor()
     assert.equal(await panel.getByRole('img').count(),slot)
    }
    assert.equal(await panel.locator('input[type=file]').count(),3)
    stage='primary';await panel.getByRole('button',{name:'Set photo 3 as primary',exact:true}).click()
    await panel.getByRole('region',{name:'Photo slot 3',exact:true}).getByText('Primary',{exact:true}).waitFor()
    stage='reorder';for(let i=0;i<2;i++){
     await panel.getByRole('button',{name:'Move photo 3 earlier',exact:true}).click()
     // Count stays three while ordering changes; wait for the operation and
     // authoritative reload, not the already-present count text.
     await page.locator('.private-photo[aria-busy="false"]').waitFor()
     await panel.getByText('3 of 3 photos saved.',{exact:true}).waitFor()
    }
    await page.reload({waitUntil:'domcontentloaded'});await panel.getByRole('img',{name:'Your private photo 3'}).waitFor()
    assert.equal(await panel.locator('.private-photo-slot').first().getAttribute('aria-label'),'Photo slot 3')
    stage='replace';await panel.getByLabel('Choose a photo for slot 2 (JPEG, PNG or WebP, up to 5 MB)').setInputFiles({name:'new.png',mimeType:'image/png',buffer:image})
    await panel.getByRole('button',{name:'Replace photo 2',exact:true}).click();await panel.getByText('3 of 3 photos saved.',{exact:true}).waitFor()
    stage='access_loss';const deny=r=>r.fulfill({status:403,contentType:'application/json',body:'{"error":"photo_request_denied"}'})
    await page.route('**/api/private-photo/self',deny);await panel.getByRole('button',{name:'Reload gallery',exact:true}).click();await panel.getByRole('alert').waitFor();assert.equal(await panel.getByRole('img').count(),0)
    await page.unroute('**/api/private-photo/self',deny);await panel.getByRole('button',{name:'Reload gallery',exact:true}).click();await panel.getByText('3 of 3 photos saved.',{exact:true}).waitFor()
    stage='remove_primary';await panel.getByRole('button',{name:'Remove photo 3',exact:true}).click();await panel.getByText('2 of 3 photos saved.',{exact:true}).waitFor()
    await panel.getByRole('region',{name:'Photo slot 1',exact:true}).getByText('Primary',{exact:true}).waitFor()
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await page.setViewportSize({width:1280,height:900});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    stage='logout';await page.getByRole('button',{name:'Log out',exact:true}).click();await page.waitForURL('**/login')
    assert.equal(await page.locator('.private-photo-preview').count(),0)
   }catch{throw Error('gallery_browser_failed_'+stage)}finally{await context.close()}
  })
 }finally{
  await browser?.close();await vite?.close()
  if(server){server.closeAllConnections();await new Promise(r=>server.close(r))}
  let failed=false
  for(const c of clients)try{const r=await c.auth.signOut();if(r.error)failed=true}catch{failed=true}
  if(run){try{await cleanupPhotoFixture(run,storage)}catch{failed=true}if(!failed)try{await finishFixture(run)}catch{failed=true}}
  assert.equal(failed,false,'exact_gallery_cleanup_or_preservation_failed')
 }
 assert.deepEqual(await photoPreservation(),before,'strict_gallery_preservation_failed')
 console.log('Gallery: six full protected accounts and related records unchanged; reviewed migration ledger unchanged; exact synthetic users, galleries and Storage objects cleaned; production publication remains disabled.')
})
