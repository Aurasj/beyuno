import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import sharp from 'sharp'
import {beginFixture,authenticatedClient,finishFixture,expectedMatchingMigrationCount} from '../scripts/chat-local-fixture.mjs'
import {owner,q,member,setRelative,clockSql,psql} from '../scripts/matching-synthetic-publication-fixtures.mjs'
import {sendSql} from '../scripts/messaging-acceptance.mjs'
import {enroll} from '../scripts/profile-disclosure-fixtures.mjs'
import {photoDb,localStorageKey} from '../scripts/private-photo/database.mjs'
import {createPrivateStorage} from '../scripts/private-photo/storage.mjs'
import {createPhotoManagement,digest} from '../scripts/private-photo/management.mjs'
import {photoPreservation,cleanupPhotoFixture} from '../scripts/private-photo/fixtures.mjs'
import {startPhotoService,authVerifier} from '../scripts/private-photo/service.mjs'
import {connectionsBrowser} from '../scripts/private-photo/connections-browser.mjs'

test('conversation decisions, Connections and bilateral photo integration',{timeout:300000},async t=>{
 if(process.env.CONNECTION_LOCAL_TEST!=='1')throw Error('explicit_local_connection_test_required')
 const before=await photoPreservation();assert.equal(before.protected.users.count,6);assert.equal(before.schema.migration_ledger.count,await expectedMatchingMigrationCount())
 const storage=createPrivateStorage(localStorageKey()),manager=createPhotoManagement({db:photoDb,storage})
 let run,server,rateNow=Date.now();const clients=[]
 try{
  // Bind the approved port before any fixture; never choose a fallback.
  let verify=()=>null
  server=await startPhotoService({verify:(...a)=>verify(...a),management:manager,now:()=>rateNow,initialize:()=>storage.check()})
  run=await beginFixture({count:3});verify=authVerifier(run.config.key)
  for(const a of run.accounts)clients.push(await authenticatedClient(run,a))
  const pair=run.pair.map(a=>clients[run.accounts.findIndex(x=>x.id===a.id)]),[u,v]=run.pair.map(a=>a.id),cid=run.match.conversation
  const rpc=(i,name,args={})=>pair[i].rpc(name,{p_conversation:cid,...args})
  const vote=async(i,choice,revision,id=randomUUID())=>rpc(i,'set_conversation_decision',{p_choice:choice,p_expected_revision:revision??(await rpc(i,'get_conversation_decision')).data.revision,p_request_id:id})
  const count=()=>owner(`select count(*) from private.connections where conversation_id=${q(cid)};`)
  async function finalize(){await setRelative(run.f,'p.expires_at');assert.equal(await owner(`select private.lifecycle_finalize(${q(run.match.match)});`),'kept')}
  const bytes=await sharp({create:{width:28,height:28,channels:3,background:'#bbaa99'}}).jpeg().toBuffer()
  await t.test('anonymous and nonmember cannot read decisions, vote, list or end',async()=>{
   const third=clients[run.accounts.findIndex(a=>!run.pair.includes(a))]
   for(const [name,args] of [['get_conversation_decision',{}],['set_conversation_decision',{p_choice:'keep',p_expected_revision:0,p_request_id:randomUUID()}],['end_conversation_connection',{p_confirm:true,p_request_id:randomUUID()}]]){
    const r=await third.rpc(name,{p_conversation:cid,...args});assert.equal(r.error?.code,'42501')
   }
   for(const signature of ['get_conversation_decision(uuid)','set_conversation_decision(uuid,text,bigint,uuid)','end_conversation_connection(uuid,boolean,uuid)','list_my_connections(uuid,integer)'])assert.equal(await owner(`select has_function_privilege('anon',${q('public.'+signature)},'execute');`),'f')
   const page=await third.rpc('list_my_connections',{p_cursor:null,p_limit:20});assert.equal(page.error,null);assert.deepEqual(page.data,{conversations:[],next_cursor:null})
  })
  await t.test('private own choice changes; durable retry cannot overwrite a newer choice',async()=>{
   const id=randomUUID(),first=await vote(0,'keep',0,id);assert.equal(first.error,null);assert.equal(await count(),'0')
   const peer=(await rpc(1,'get_conversation_decision')).data;assert.deepEqual(peer,{kind:'temporary',choice:null,revision:0})
   assert.equal((await vote(0,'let_go')).error,null)
   assert.deepEqual((await vote(0,'keep',0,id)).data,first.data)
   assert.equal((await rpc(0,'get_conversation_decision')).data.choice,'let_go')
  })
  await t.test('competing independent-session decisions reject a stale writer; no early Connection',async()=>{
   const revision=(await rpc(0,'get_conversation_decision')).data.revision
   const results=await Promise.allSettled(['keep','let_go'].map(choice=>member(u,`select public.set_conversation_decision(${q(cid)},${q(choice)},${revision},${q(randomUUID())});`)))
   assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.filter(r=>r.status==='rejected').length,1)
   // Reset to a deliberate Let go; the browser will explicitly choose Keep later.
   await vote(0,'let_go');assert.equal(await count(),'0')
  })
  await t.test('Level 4 and private galleries do not imply photo approval or Keep',async()=>{
   await enroll(run.f)
   for(const [user,n] of [[u,12],[v,8]])await member(user,Array.from({length:n},()=>sendSql(cid,'Synthetic Connection conversation',randomUUID())).join(''))
   for(const user of [u,v]){const id=randomUUID();await manager.mutate(user,{requestId:id,hash:digest(id),revision:0,action:'put',bytes,gallery:{action:'add',details:{slot:1}}})}
   await assert.rejects(manager.peerGallery(u,cid));assert.equal((await rpc(0,'get_conversation_photo_approval')).data.approved,false)
   assert.equal(await count(),'0')
  })
  const verifyStep=async stage=>{
   if(stage==='photos')assert.equal((await manager.peerGallery(u,cid)).photos.length,1)
   if(stage==='withdrawn')await assert.rejects(manager.peerGallery(v,cid))
   if(['one_keep','before_expiration'].includes(stage))assert.equal(await count(),'0')
   if(stage==='connection'){
    assert.equal(await count(),'1');assert.equal((await rpc(0,'get_conversation_summary')).data.kind,'connection')
    assert.equal((await manager.peerGallery(u,cid)).photos.length,1)
   }
   if(stage==='ended'){
    assert.ok((await rpc(1,'get_conversation_summary')).error);await assert.rejects(manager.peerGallery(v,cid))
    assert.ok((await pair[1].rpc('send_message',{p_conversation:cid,p_body:'Denied after ending',p_request_id:randomUUID()})).error)
   }
  }
  await t.test('two real browser sessions: independent photos, Keep, finalization, continued messaging and confirmed End',{skip:process.env.PHOTO_BROWSER_TEST!=='1'},async()=>{
   await connectionsBrowser(run,{finalize,verify:verifyStep,advanceRate:()=>{rateNow+=60000}})
  })
  if(process.env.PHOTO_BROWSER_TEST!=='1'){
   // Same authenticated contract without pretending that a browser was exercised.
   for(const i of [0,1]){await rpc(i,'set_conversation_photo_approval',{p_approve:true,p_expected_revision:0,p_request_id:randomUUID(),p_version:(await rpc(i,'get_conversation_photo_approval')).data.version});await vote(i,'keep')}
   await finalize();await rpc(0,'end_conversation_connection',{p_confirm:true,p_request_id:randomUUID()})
  }
  await t.test('ended Connection cannot reopen, list or disclose; fresh late votes denied',async()=>{
   assert.equal(await count(),'1')
   for(const c of pair){const page=await c.rpc('list_my_connections',{p_cursor:null,p_limit:20});assert.deepEqual(page.data,{conversations:[],next_cursor:null})}
   assert.equal((await vote(0,'keep',0)).error?.code,'42501');await assert.rejects(manager.peerGallery(u,cid))
   assert.equal(await owner(`select private.lifecycle_finalize(${q(run.match.match)});`),'kept')
   assert.equal(await owner(`select state from private.connections where conversation_id=${q(cid)};`),'closed')
   const receipt=await owner(`select request_id from private.lifecycle_receipts where actor_id=${q(u)} and operation='end_connection';`)
   assert.deepEqual((await rpc(0,'end_conversation_connection',{p_confirm:true,p_request_id:receipt})).data,{closed:true})
  })
 }finally{
  if(server){server.closeAllConnections();await new Promise(r=>server.close(r))}
  for(const c of clients)await c.auth.signOut()
  if(run){await cleanupPhotoFixture(run,storage);await finishFixture(run)}
 }
 assert.deepEqual(await photoPreservation(),before,'strict_connection_preservation_failed')
})

test('expiration outcomes, Connection photo independence and safety',{timeout:240000},async t=>{
 if(process.env.CONNECTION_LOCAL_TEST!=='1')throw Error('explicit_local_connection_test_required')
 const before=await photoPreservation(),storage=createPrivateStorage(localStorageKey()),manager=createPhotoManagement({db:photoDb,storage})
 for(const scenario of ['let_go','missing','keep'])await t.test(scenario,async()=>{
  let run;const clients=[]
  try{
   run=await beginFixture();for(const a of run.pair)clients.push(await authenticatedClient(run,a))
   const [u,v]=run.pair.map(a=>a.id),cid=run.match.conversation,mid=run.match.match
   const rpc=(i,name,args={})=>clients[i].rpc(name,{p_conversation:cid,...args})
   const vote=(i,choice)=>rpc(i,'set_conversation_decision',{p_choice:choice,p_expected_revision:0,p_request_id:randomUUID()})
   const photo=async(i,approve,revision)=>rpc(i,'set_conversation_photo_approval',{p_approve:approve,p_expected_revision:revision,p_request_id:randomUUID(),p_version:(await rpc(i,'get_conversation_photo_approval')).data.version})
   const firstId=randomUUID(),first=await rpc(0,'set_conversation_decision',{p_choice:'keep',p_expected_revision:0,p_request_id:firstId});assert.equal(first.error,null)
   if(scenario!=='missing')assert.equal((await vote(1,scenario==='keep'?'keep':'let_go')).error,null)
   if(scenario==='let_go')assert.equal((await clients[0].rpc('send_message',{p_conversation:cid,p_body:'Still temporary until expiration',p_request_id:randomUUID()})).error,null)
   assert.equal(await owner(`select count(*) from private.connections where conversation_id=${q(cid)};`),'0')
   await setRelative(run.f,'p.expires_at')
   assert.equal((await vote(1,'keep')).error?.code,'42501')
   const results=await Promise.all([owner(`select private.lifecycle_finalize(${q(mid)});`),owner(`select private.lifecycle_finalize(${q(mid)});`)])
   assert.deepEqual(results,[scenario==='keep'?'kept':'closed',scenario==='keep'?'kept':'closed'])
   assert.deepEqual((await rpc(0,'set_conversation_decision',{p_choice:'keep',p_expected_revision:0,p_request_id:firstId})).data,first.data)
   assert.equal(await owner(`select count(*) from private.connections where conversation_id=${q(cid)};`),scenario==='keep'?'1':'0')
   await assert.rejects(manager.peerGallery(u,cid)) // Keep never implies photo consent.
   if(scenario==='keep'){
    assert.equal((await rpc(0,'end_conversation_connection',{p_confirm:false,p_request_id:randomUUID()})).error?.code,'22023')
    assert.equal((await rpc(0,'get_conversation_summary')).data.kind,'connection')
    assert.equal((await clients[0].rpc('send_message',{p_conversation:cid,p_body:'Synthetic ongoing Connection',p_request_id:randomUUID()})).error,null)
    await enroll(run.f)
    for(const [user,n] of [[u,12],[v,8]])await member(user,Array.from({length:n},()=>sendSql(cid,'Synthetic permanent photo message',randomUUID())).join(''))
    for(const i of [0,1])assert.equal((await photo(i,true,0)).error,null)
    assert.equal((await manager.peerGallery(u,cid)).photos.length,0)
    assert.equal((await photo(0,false,1)).error,null)
    await assert.rejects(manager.peerGallery(v,cid))
    assert.equal((await photo(0,true,2)).error,null)
    assert.equal((await clients[1].rpc('revoke_profile_disclosure_enrollment')).error,null)
    await assert.rejects(manager.peerGallery(u,cid));assert.ok((await rpc(0,'get_conversation_disclosure')).error)
    // Withdrawal does NOT terminate independently authorized messaging.
    assert.equal((await clients[0].rpc('send_message',{p_conversation:cid,p_body:'Still authorized without disclosure',p_request_id:randomUUID()})).error,null)
    let ready;const signal=new Promise(r=>{ready=r})
    const holder=psql(clockSql(run.f,'20:04',`update private.matching_account_state set safety_excluded=true where user_id=${q(v)};`)+"select 'safety_ready';select pg_sleep(.5);",{role:null,onOutput:s=>{if(s.includes('safety_ready'))ready()}})
    await Promise.race([signal,holder.then(()=>{throw Error('holder_ended_early')})])
    const end=rpc(0,'end_conversation_connection',{p_confirm:true,p_request_id:randomUUID()});await holder;assert.equal((await end).error?.code,'42501')
    assert.equal((await rpc(0,'get_conversation_summary')).error?.code,'42501')
    assert.equal(await owner(`select state from private.connections where conversation_id=${q(cid)};`),'safety_closed')
   }else{
    assert.equal((await rpc(0,'get_conversation_summary')).error?.code,'42501')
    assert.ok((await clients[0].rpc('send_message',{p_conversation:cid,p_body:'Denied after expiry',p_request_id:randomUUID()})).error)
   }
  }finally{for(const c of clients)await c.auth.signOut();if(run){await cleanupPhotoFixture(run,storage);await finishFixture(run)}}
 })
 assert.deepEqual(await photoPreservation(),before,'strict_expiration_preservation_failed')
})
