import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {beginFixture,authenticatedClient,finishFixture} from '../scripts/chat-local-fixture.mjs'
import {enroll,prepareProfiles,checkDisclosure,fixtureAge} from '../scripts/profile-disclosure-fixtures.mjs'
import {owner,q,member,psql} from '../scripts/matching-synthetic-publication-fixtures.mjs'
import {loadTs} from './load-ts.mjs'
const {INTERESTS}=await loadTs('../src/profile/interests.ts')
test('private interests: new authenticated fixtures, selection validation and disclosure',{skip:process.env.RUN_LOCAL_MATCHING_DB_TESTS!=='1',timeout:180000},async t=>{
 const run=await beginFixture(),clients=[]
 try{
  for(const a of run.pair)clients.push(await authenticatedClient(run,a))
  const args={p_conversation:run.match.conversation},ids=INTERESTS.slice(0,8).map(x=>x[0]),counts=[0,0]
  await t.test('new users have no interests or implicit enrollment',async()=>{
   for(const c of clients){const r=await c.rpc('get_my_profile_interests');assert.ok(!r.error);assert.deepEqual(r.data,{catalog_version:'curated-interests-v1',ids:[],revision:0});assert.equal((await c.rpc('get_conversation_disclosure',args)).error?.code,'42501')}
  })
  await t.test('save exactly eight, replay identical state, edit and remove all with revisions',async()=>{
   let r=await clients[0].rpc('set_my_profile_interests',{p_ids:ids,p_expected_revision:0});assert.ok(!r.error);assert.equal(r.data.revision,1);assert.deepEqual(r.data.ids,[...ids].sort())
   r=await clients[0].rpc('set_my_profile_interests',{p_ids:ids,p_expected_revision:0});assert.ok(!r.error);assert.equal(r.data.revision,1)
   r=await clients[0].rpc('set_my_profile_interests',{p_ids:['reading'],p_expected_revision:1});assert.ok(!r.error);assert.equal(r.data.revision,2)
   r=await clients[0].rpc('set_my_profile_interests',{p_ids:[],p_expected_revision:2});assert.ok(!r.error);assert.equal(r.data.revision,3);assert.deepEqual(r.data.ids,[])
  })
  for(const [label,value] of [['duplicates',['music','music']],['unknown',['unknown']],['nine',INTERESTS.slice(0,9).map(x=>x[0])],['null',null],['null member',[null]],['nested',[['music']]],['object',{}]])await t.test(`server rejects ${label} without modifying state`,async()=>{
   const r=await clients[0].rpc('set_my_profile_interests',{p_ids:value,p_expected_revision:3});assert.ok(r.error,'invalid selection must fail');assert.equal((await clients[0].rpc('get_my_profile_interests')).data.revision,3)
  })
  await t.test('stale tabs cannot overwrite a different new selection; cross-user args are rejected',async()=>{
   assert.equal((await clients[0].rpc('set_my_profile_interests',{p_ids:['music'],p_expected_revision:0})).error?.code,'PT409')
   const cross=await member(run.match.low,`select public.set_my_profile_interests(array['music'],3,${q(run.match.high)}::uuid);`,true)
   assert.match(cross.stderr,/42883/) // No overload accepts a caller-selected owner.
   assert.deepEqual((await clients[1].rpc('get_my_profile_interests')).data.ids,[])
  })
  await t.test('all browser/service/worker table reads and writes denied; anonymous RPC execution denied',async()=>{
   for(const role of ['anon','authenticated','service_role','matching_shadow_worker'])for(const sql of ['select count(*) from private.profile_interests','delete from private.profile_interests','update private.profile_interests set selected_ids=\'{}\'']){
    const r=await psql(`set local role ${role};${sql};`,{role:null,raw:true});assert.match(r.stderr,/42501/)
   }
   assert.match((await psql('set local role anon;select public.get_my_profile_interests();',{role:null,raw:true})).stderr,/42501/)
   assert.equal(await member(run.match.low,`select count(*) from public.profiles where id=${q(run.match.high)};`),'0')
  })
  await prepareProfiles(run.f,run.match)
  for(const c of clients)assert.ok(!(await c.rpc('set_my_profile_interests',{p_ids:['hiking','reading'],p_expected_revision:c===clients[0]?3:0})).error)
  await t.test('selected interests are still denied without enrollment',async()=>{assert.equal((await clients[0].rpc('get_conversation_disclosure',args)).error?.code,'42501')})
  await enroll(run.f);const age=await fixtureAge(run.match)
  for(const [a,b,level] of [[0,0,0],[3,2,1],[6,4,2],[9,6,3],[12,8,4]])await t.test(`level ${level}: only peer fields released; photo permission false`,async()=>{
   for(const [i,n] of [[0,a],[1,b]])while(counts[i]<n){assert.ok(!(await clients[i].rpc('send_message',{...args,p_body:'Hello!',p_request_id:randomUUID()})).error);counts[i]++}
   for(const [i,c] of clients.entries()){const d=await c.rpc('get_conversation_disclosure',args);assert.ok(!d.error);checkDisclosure(d.data,level,{name:i?'River':'Sky',bio:i?'Quiet trails and books.':'Music and long walks.',age,interests:['hiking','reading']})}
  })
  await t.test('empty peer interests are an empty array rather than fabricated chips',async()=>{
   assert.ok(!(await clients[1].rpc('set_my_profile_interests',{p_ids:[],p_expected_revision:1})).error)
   const d=await clients[0].rpc('get_conversation_disclosure',args);assert.ok(!d.error);assert.deepEqual(d.data.fields.interests,[])
  })
  await t.test('withdrawal removes interests disclosure in both directions',async()=>{
   assert.ok(!(await clients[0].rpc('revoke_profile_disclosure_enrollment')).error)
   for(const c of clients)assert.equal((await c.rpc('get_conversation_disclosure',args)).error?.code,'42501')
  })
 }finally{try{for(const c of clients)await c.auth.signOut()}finally{await finishFixture(run)}}
 await t.test('new selections and synthetic accounts cleaned; protected records unchanged',async()=>{assert.equal(await owner('select count(*) from private.profile_interests;'),'0')})
})
