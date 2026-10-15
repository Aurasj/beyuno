import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import sharp from 'sharp'
import {beginFixture,authenticatedClient,finishFixture} from '../scripts/chat-local-fixture.mjs'
import {owner,q,member,psql,setRelative,clockSql} from '../scripts/matching-synthetic-publication-fixtures.mjs'
import {sendSql} from '../scripts/messaging-acceptance.mjs'
import {enroll} from '../scripts/profile-disclosure-fixtures.mjs'
import {photoDb,localStorageKey,BUCKET} from '../scripts/private-photo/database.mjs'
import {createPrivateStorage} from '../scripts/private-photo/storage.mjs'
import {createPhotoManagement,digest} from '../scripts/private-photo/management.mjs'
import {photoPreservation,cleanupPhotoFixture} from '../scripts/private-photo/fixtures.mjs'
import {startPhotoService,authVerifier} from '../scripts/private-photo/service.mjs'
import {revealBrowser} from '../scripts/private-photo/reveal-browser.mjs'

test('bilateral photo SQL and authenticated HTTP security',{timeout:180000},async t=>{
 if(process.env.PHOTO_REVEAL_TEST!=='1')throw Error('explicit_local_photo_reveal_test_required')
 const before=await photoPreservation();assert.equal(before.protected.users.count,6)
 const storage=createPrivateStorage(localStorageKey()),manager=createPhotoManagement({db:photoDb,storage})
 let run,server,rateNow=Date.now(),verify=()=>null;const clients=[]
 try{
  server=await startPhotoService({verify:(...args)=>verify(...args),management:manager,now:()=>rateNow,initialize:()=>storage.check()})
  run=await beginFixture({count:3})
  for(const a of run.accounts)clients.push(await authenticatedClient(run,a))
  const pair=run.pair.map(a=>clients[run.accounts.findIndex(x=>x.id===a.id)]),[u,v]=run.pair.map(a=>a.id),cid=run.match.conversation
  verify=authVerifier(run.config.key)
  const tokens=await Promise.all(pair.map(async c=>(await c.auth.getSession()).data.session.access_token))
  const rpc=(i,name,args={})=>pair[i].rpc(name,{p_conversation:cid,...args})
  const state=async i=>{const r=await rpc(i,'get_conversation_photo_approval');assert.equal(r.error,null);return r.data}
  const choose=async(i,approve,revision,id=randomUUID(),version)=>{
   const s=await rpc(i,'get_conversation_photo_approval')
   return rpc(i,'set_conversation_photo_approval',{p_approve:approve,p_expected_revision:revision??s.data?.revision??0,p_request_id:id,p_version:version??s.data?.version??'0'.repeat(64)})
  }
  const http=(i,path='peer-gallery',handle,token=tokens[i])=>fetch(`http://127.0.0.1:55330/api/private-photo/${path}`,{headers:{Origin:'http://127.0.0.1:5173',Authorization:`Bearer ${token}`,'X-Conversation':cid,...(handle?{'X-Photo-Handle':handle}:{})},signal:AbortSignal.timeout(18000)})
  const bytes=await sharp({create:{width:32,height:24,channels:3,background:'#bbaa99'}}).jpeg().toBuffer()
  let historicalApproval
  async function mutate(user,action,details){const id=randomUUID();return manager.mutate(user,{requestId:id,hash:digest(id),revision:(await manager.gallery(user)).revision,action:['add','replace'].includes(action)?'put':'remove',bytes:['add','replace'].includes(action)?bytes:undefined,gallery:{action,details}})}
  const send=async(user,n)=>member(user,Array.from({length:n},()=>sendSql(cid,'Synthetic photo conversation',randomUUID())).join(''))
  await t.test('anonymous, third-party, direct private table and backend function denial',async()=>{
   assert.equal((await http(0,'peer-gallery',undefined,'invalid')).status,401)
   const third=clients[run.accounts.findIndex(a=>!run.pair.includes(a))]
   assert.ok((await third.rpc('get_conversation_photo_approval',{p_conversation:cid})).error)
   const thirdToken=(await third.auth.getSession()).data.session.access_token
   assert.equal((await http(0,'peer-gallery',undefined,thirdToken)).status,403)
   for(const role of ['anon','authenticated','service_role','matching_shadow_worker']){
    assert.equal(await owner(`select has_function_privilege(${q(role)},'private.photo_peer_read(uuid,uuid,uuid)','execute') or has_table_privilege(${q(role)},'private.conversation_photo_approvals','select');`),'f')
   }
  })
  await t.test('Level 0, missing enrollment and unequal 9+1 cannot approve or retrieve bytes',async()=>{
   assert.ok((await choose(0,true)).error);await enroll(run.f)
   await send(u,9);await send(v,1)
   assert.equal((await state(0)).eligible,false);assert.ok((await choose(0,true)).error)
   assert.equal((await http(0)).status,403)
   for(const extra of [1,2,2]){
    await send(v,extra);assert.equal((await state(0)).eligible,false);assert.ok((await choose(0,true)).error)
   }
   await send(u,3);await send(v,2)
   assert.equal((await state(0)).eligible,true)
  })
  await t.test('neither and one approval deny both directions, private Storage remains denied',async()=>{
   for(const user of [u,v])for(const slot of [1,2,3])await mutate(user,'add',{slot})
   for(const i of [0,1])assert.equal((await http(i)).status,403)
   const observed=await state(0)
   await mutate(u,'replace',{slot:1})
   assert.equal((await choose(0,true,observed.revision,randomUUID(),observed.version)).error?.code,'PT409')
   assert.equal((await state(0)).approved,false)
   assert.equal(await owner("select has_function_privilege('authenticated','public.set_conversation_photo_approval(uuid,boolean,bigint,uuid)','execute');"),'f')
   const current=await state(0),id=randomUUID(),accepted=await choose(0,true,current.revision,id,current.version)
   assert.equal(accepted.error,null);historicalApproval={state:current,id,result:accepted.data}
   for(const i of [0,1])assert.equal((await http(i)).status,403)
   const a=await photoDb('photo_gallery_read',v,1)
   for(const token of [run.config.key,...tokens])assert.equal((await fetch(`${run.config.url}/storage/v1/object/${BUCKET}/${a.key}`,{headers:{apikey:run.config.key,Authorization:`Bearer ${token}`}})).ok,false)
  })
  await t.test('both approvals authorize ordered metadata and independently verified bytes only',async()=>{
   assert.equal((await choose(1,true)).error,null)
   for(const i of [0,1]){
    const r=await http(i);assert.equal(r.status,200);assert.match(r.headers.get('cache-control'),/no-store/)
    const g=await r.json();assert.equal(g.photos.length,3);assert.deepEqual(Object.keys(g).sort(),['photos','version'])
    for(const p of g.photos){assert.deepEqual(Object.keys(p).sort(),['handle','position','primary']);const r=await http(i,'peer',p.handle);assert.equal(r.status,200);assert.deepEqual(Buffer.from(await r.arrayBuffer()),bytes)}
   }
  })
  rateNow+=60000
  await t.test('real mobile/desktop chat photo controls, denial clearing, conversation switch and logout',{skip:process.env.PHOTO_BROWSER_TEST!=='1'},async()=>{
   await revealBrowser(run);rateNow+=60000
  })
  await t.test('withdrawal and lost-ack retry never reactivate approval',async()=>{
   const revision=(await state(0)).revision,id=randomUUID(),result=await choose(0,false,revision,id)
   assert.equal(result.error,null);assert.equal((await http(1)).status,403)
   assert.equal((await choose(0,true)).error,null)
   assert.deepEqual((await choose(0,false,revision,id)).data,result.data)
   assert.equal((await state(0)).approved,true)
   assert.ok((await choose(0,true,0,id)).error)
  })
  await t.test('concurrent approval/withdrawal sessions serialize with one revision winner',async()=>{
   const {revision:rev,version}=await state(0)
   const results=await Promise.allSettled([true,false].map(b=>member(u,`select public.set_conversation_photo_approval(${q(cid)},${b},${rev},${q(randomUUID())},${q(version)});`)))
   assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.filter(r=>r.status==='rejected').length,1)
   await choose(0,true)
  })
  await t.test('replacement, removal and metadata edits invalidate old grant and handles',async()=>{
   const old=await (await http(0)).json()
   await mutate(v,'replace',{slot:1});assert.equal((await http(0,'peer',old.photos[0].handle)).status,403)
   assert.equal((await state(1)).approved,false);await choose(1,true)
   assert.equal((await http(0,'peer',old.photos[0].handle)).status,403)
   await mutate(v,'reorder',{order:[3,2,1]});assert.equal((await http(0)).status,403);await choose(1,true)
   const g=await (await http(0)).json();assert.equal(g.photos[0].handle,(await photoDb('photo_gallery_read',v,3)).asset)
   await mutate(v,'remove',{slot:2});assert.equal((await http(0)).status,403);await choose(1,true)
  })
  await t.test('active relationships fail closed for all safety restriction types (rollback-only)',async()=>{
   for(const change of ["suspended_at=clock_timestamp()","deleting_at=clock_timestamp()","safety_excluded=true"]){
    const result=await owner(clockSql(run.f,'20:04',`update private.matching_account_state set ${change} where user_id=${q(v)};
     do $$begin
      begin perform private.photo_peer_gallery(${q(u)},${q(cid)});raise exception 'authorization_should_fail';exception when insufficient_privilege then null;end;
      begin perform private.messaging_authorize(${q(cid)},${q(u)});raise exception 'authorization_should_fail';exception when insufficient_privilege then null;end;
     end$$;`)+'rollback;')
    assert.equal(result,'')
   }
   assert.equal((await state(0)).access,true)
  })
  await t.test('withdrawal committed while byte authorization waits rejects the queued read',async()=>{
   const {revision:rev,version}=await state(1)
   let ready;const signal=new Promise(r=>{ready=r})
   const holder=psql(`do $$begin perform set_config('request.jwt.claims',jsonb_build_object('sub',${q(v)},'role','authenticated')::text,true);end$$;
    set local role authenticated;select public.set_conversation_photo_approval(${q(cid)},false,${rev},${q(randomUUID())},${q(version)});select 'gate_ready';select pg_sleep(.5);`,{role:null,onOutput:s=>{if(s.includes('gate_ready'))ready()}})
   await Promise.race([signal,holder.then(()=>{throw Error('holder_ended_early')})])
   const denied=http(0);await holder;assert.equal((await denied).status,403)
   assert.equal((await choose(1,true)).error,null)
  })
  await t.test('enrollment withdrawal denies subsequent delivery and cannot reuse previous grant',async()=>{
   assert.equal((await pair[1].rpc('revoke_profile_disclosure_enrollment')).error,null)
   assert.equal((await http(0)).status,403);assert.equal((await state(0)).approved,false)
   assert.ok((await choose(0,true)).error)
   const notice=await pair[1].rpc('get_profile_disclosure_notice');assert.equal(notice.error,null)
   const n=notice.data
   assert.equal((await pair[1].rpc('enroll_profile_disclosure',{p_notice_version:n.notice_version,p_notice_token:n.token,p_expected_revision:n.enrollment.revision,p_request_id:randomUUID(),p_confirm:true})).error,null)
   for(const i of [0,1]){const s=await state(i);assert.equal(s.eligible,true);assert.equal(s.approved,false)}
   const old=historicalApproval
   assert.deepEqual((await choose(0,true,old.state.revision,old.id,old.state.version)).data,old.result)
   assert.equal((await state(0)).approved,false);assert.equal((await http(0)).status,403)
   assert.equal((await choose(0,true)).error,null);assert.equal((await http(0)).status,403)
   assert.equal((await choose(1,true)).error,null);assert.equal((await http(0)).status,200)
  })
  await t.test('controlled-clock temporary deadline denies approval and delivery',async()=>{
   await setRelative(run.f,'p.expires_at')
   assert.ok((await rpc(0,'get_conversation_photo_approval')).error)
   assert.equal((await http(0)).status,403);assert.ok((await choose(0,true,0)).error)
  })
  await t.test('Block races live authorization under the same gate; Unblock does not restore access',async()=>{
   await setRelative(run.f,"p.expires_at-interval '10 minutes'")
   assert.equal((await state(0)).access,true)
   let signal;const ready=new Promise(r=>{signal=r})
   const holder=psql(clockSql(run.f,'20:04',`insert into private.user_blocks(blocker_id,blocked_id,active) values(${q(u)},${q(v)},true);`)+"select 'gate_ready';select pg_sleep(.5);",{role:null,onOutput:s=>{if(s.includes('gate_ready'))signal()}})
   await Promise.race([ready,holder.then(()=>{throw Error('holder_ended_early')})])
   const denied=http(0);await holder;assert.equal((await denied).status,403)
   await owner(clockSql(run.f,'20:05',`update private.user_blocks set active=false where blocker_id=${q(u)} and blocked_id=${q(v)};`))
   assert.ok((await pair[0].rpc('get_conversation_summary',{p_conversation:cid})).error)
  })
 }finally{
  if(server){server.closeAllConnections();await new Promise(r=>server.close(r))}
  for(const c of clients)await c.auth.signOut()
  if(run){await cleanupPhotoFixture(run,storage);await finishFixture(run)}
 }
 assert.deepEqual(await photoPreservation(),before,'strict_photo_preservation_failed')
})
