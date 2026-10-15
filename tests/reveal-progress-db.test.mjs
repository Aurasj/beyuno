import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {messagingFixture,send,sendSql,member,owner,q,setRelative,protectedData,assertMessagingClean} from '../scripts/messaging-acceptance.mjs'
import {psql,auth,clockSql} from '../scripts/matching-synthetic-publication-fixtures.mjs'
import {beginFixture,authenticatedClient,finishFixture,preflight} from '../scripts/chat-local-fixture.mjs'

const progressSql=cid=>`select public.get_conversation_reveal_progress(${q(cid)});`
const disclosureSql=cid=>`select public.get_conversation_disclosure(${q(cid)});`
const progress=async(u,cid)=>JSON.parse(await member(u,progressSql(cid)))
const disclosureDenied=async(u,cid)=>assert.equal(errorCode(await member(u,disclosureSql(cid),true)),'42501')
const errorCode=r=>r.stderr.match(/(?:ERROR|FATAL):\s+([0-9A-Z]{5}):/)?.[1]
const denied=async(u,cid)=>{
 // Both RPCs are actually invoked as the member. Catch only the required neutral
 // denial, so unexpected success or a different SQLSTATE fails the transaction.
 const calls=['get_conversation_reveal_progress','get_conversation_disclosure'].map(fn=>`begin perform public.${fn}(${q(cid)});raise exception 'Unexpected authorization success';exception when insufficient_privilege then null;end;`).join('')
 assert.equal((await member(u,`do $$begin ${calls}end$$;`,true)).code,0)
}
function shape(p,a,b,level) {
 assert.deepEqual(Object.keys(p).sort(),['authorized','milestones','next_level','policy_version','qualifying_messages','unlocked_level'])
 assert.equal(p.policy_version,'persisted-valid-message-v1');assert.equal(p.authorized,true)
 assert.deepEqual(p.qualifying_messages,{total:a+b,self:a,other:b});assert.equal(p.unlocked_level,level)
 assert.deepEqual(p.milestones,[1,2,3,4].map(i=>({level:i,total_required:5*i,each_required:2*i,unlocked:i<=level})))
 assert.deepEqual(p.next_level,level===4?null:{level:level+1,total_remaining:Math.max(0,(level+1)*5-a-b),self_remaining:Math.max(0,(level+1)*2-a),other_remaining:Math.max(0,(level+1)*2-b)})
}
test('secure reveal progress: real SQL authorization, immutable messages, lifecycle and sessions',{
 skip:process.env.RUN_LOCAL_MATCHING_DB_TESTS!=='1',timeout:900000,
},async t=>{
 const before=await protectedData()
 await messagingFixture(async f=>{
  const [a,b]=f.matches
  await t.test('scheduled conversations disclose neither progress nor fields',async()=>{await denied(a.low,a.conversation)})
  await setRelative(f,'p.activation_at')
  // Enrollment is now a prerequisite of the earlier synthetic assignment.
  // Withdraw explicitly after activation to preserve this progress-only test's
  // deliberate no-disclosure contract. Progress and messages remain authorized.
  for(const u of f.users)await member(u,'select public.revoke_profile_disclosure_enrollment();')
  await t.test('0 messages: anonymous counts, locked milestones and empty personal disclosure',async()=>{
   shape(await progress(a.low,a.conversation),0,0,0);await disclosureDenied(a.low,a.conversation)
  })
  let own=0,peer=0
  for(const [x,y,level] of [[2,2,0],[3,2,1],[6,4,2],[9,6,3],[12,8,4]])await t.test(`${x}+${y}: level ${level} requires both contributions and total`,async()=>{
   if(own<x)await member(a.low,Array.from({length:x-own},(_,i)=>sendSql(a.conversation,i%2?'Hi!':'🙂',randomUUID())).join(''))
   if(peer<y)await member(a.high,Array.from({length:y-peer},()=>sendSql(a.conversation,'OK',randomUUID())).join(''))
   own=x;peer=y
   for(const [i,u] of [a.low,a.high].entries()){
    shape(await progress(u,a.conversation),i?y:x,i?x:y,level);await disclosureDenied(u,a.conversation)
   }
  })
  await t.test('9+1 remains level 0; persisted messages count before the first progress read',async()=>{
   await member(b.low,Array.from({length:9},()=>sendSql(b.conversation,'Yes',randomUUID())).join(''))
   await send(b.high,b.conversation,'Hi')
   shape(await progress(b.low,b.conversation),9,1,0)
  })
  await t.test('same nonce does not count twice; rejected/conflicting/whitespace sends do not count',async()=>{
   const key=randomUUID();await send(b.high,b.conversation,'Hi',key);await send(b.high,b.conversation,'Hi',key)
   for(const body of ['different',' \n\t','\u200b','bad\u0001'])assert.equal(errorCode(await member(b.high,sendSql(b.conversation,body,key),true)),'22023')
   shape(await progress(b.high,b.conversation),2,9,1)
  })
  await t.test('nonmembers, foreign/unknown UUIDs and anonymous/service/worker roles are denied',async()=>{
   await denied(b.low,a.conversation);await denied(a.low,randomUUID())
   for(const role of ['anon','service_role','matching_shadow_worker'])for(const sql of [progressSql(a.conversation),disclosureSql(a.conversation)])assert.equal(errorCode(await psql(`set local role ${role};${sql}`,{role:null,raw:true})),'42501')
  })
  await t.test('peer profile RLS stays owner-only even at level 4; RPC payload contains no personal fields',async()=>{
   assert.equal(await member(a.low,`select count(*) from public.profiles where id=${q(a.high)};`),'0')
   await disclosureDenied(a.high,a.conversation)
   for(const fn of ['get_conversation_reveal_progress','get_conversation_disclosure'])assert.equal(await owner(`select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid=${q('public.'+fn+'(uuid)')}::regprocedure;`),'t')
  })
  await t.test('Block revokes progress and disclosure for both; Unblock does not resurrect them',async()=>{
   const c=f.matches[2];await progress(c.low,c.conversation)
   await owner(clockSql(f,'20:01',auth(c.low,`select public.block_matching_user(${q(c.high)},1,gen_random_uuid());`)))
   await denied(c.low,c.conversation);await denied(c.high,c.conversation)
   await owner(clockSql(f,'20:02',auth(c.low,`select public.unblock_matching_user(${q(c.high)},2,gen_random_uuid());`)))
   await denied(c.low,c.conversation)
  })
  for(const [i,column] of ['suspended_at','deleting_at','safety_excluded'].entries())await t.test(`${column} restriction immediately denies both disclosure boundaries`,async()=>{
   const c=f.matches[i+3];await progress(c.low,c.conversation)
   await owner(clockSql(f,'20:03',`update private.matching_account_state set ${column}=${column==='safety_excluded'?'true':'clock_timestamp()'} where user_id=${q(c.high)};`))
   await denied(c.low,c.conversation);await denied(c.high,c.conversation)
  })
  await t.test('independent send/read sessions serialize into complete progress snapshots',()=>sessionRace(f.matches[6]))
  await t.test('mutual Keep preserves the same level in a permanent Connection; End revokes both reads',async()=>{
   for(const u of [a.low,a.high])await member(u,`select public.set_match_vote(${q(a.match)},'keep',0,gen_random_uuid());`)
   await setRelative(f,'p.expires_at');assert.equal(await owner(`select private.lifecycle_finalize(${q(a.match)});`),'kept')
   shape(await progress(a.low,a.conversation),12,8,4)
   const cn=await owner(`select id from private.connections where conversation_id=${q(a.conversation)};`)
   await member(a.high,`select public.end_connection(${q(cn)},true,gen_random_uuid());`)
   await denied(a.low,a.conversation);await denied(a.high,a.conversation)
  })
  await t.test('exact temporary expiration and closed non-Keep outcome deny all progress and fields',async()=>{
   await denied(b.low,b.conversation);await denied(b.high,b.conversation)
   assert.equal(await owner(`select private.lifecycle_finalize(${q(b.match)});`),'closed')
   await denied(b.low,b.conversation)
  })
 },{count:14})
 await t.test('two genuine GoTrue clients use JWT-protected PostgREST progress/disclosure RPCs',async httpTest=>{
  try{await preflight()}catch(error){
   if(error.message==='local_gateway_port_mismatch'||error.cause?.code==='ECONNREFUSED'){
    httpTest.skip('DEFERRED: fixed local API port 55321 is unavailable; no fixture created');return
   }
   throw error // Unsafe configuration/identity failures must never become skips.
  }
  const run=await beginFixture(),clients=[]
  try{
   for(const account of run.pair)clients.push(await authenticatedClient(run,account))
   const args={p_conversation:run.match.conversation}
   const r=await clients[0].rpc('send_message',{...args,p_body:'Hello',p_request_id:randomUUID()});assert.ok(!r.error)
   for(const [i,c] of clients.entries()){
    const p=await c.rpc('get_conversation_reveal_progress',args),d=await c.rpc('get_conversation_disclosure',args)
    assert.ok(!p.error);shape(p.data,i?0:1,i?1:0,0);assert.equal(d.error?.code,'42501')
   }
  }finally{try{for(const c of clients)await c.auth.signOut()}finally{await finishFixture(run)}}
 })
 await t.test('all synthetic fixtures removed; protected full Auth/profile/legal/safety/history hashes match',async()=>{await assertMessagingClean(before)})
})
async function sessionRace(a) {
   const app='reveal-'+randomUUID().slice(0,8)
   let notify;const ready=new Promise(r=>{notify=r})
   const controller=psql(`set local statement_timeout='19s';set application_name=${q(app+'-controller')};select pg_advisory_lock(311,2);select 'ready:'||pg_backend_pid();select pg_sleep(18);`,{role:null,raw:true,onOutput:s=>{const m=/ready:(\d+)/.exec(s);if(m)notify(Number(m[1]))}})
   const pid=await Promise.race([ready,controller.then(()=>{throw Error('race_controller_failed')})])
   let writer,read,sent,seen
   try{
    let signal;const held=new Promise(r=>{signal=r})
    writer=psql(`set local lock_timeout='14s';${auth(a.low,sendSql(a.conversation,'Hi',randomUUID()))}select 'written';select pg_advisory_xact_lock(311,2);`,{role:null,raw:true,onOutput:s=>{if(s.includes('written'))signal()}})
    await Promise.race([held,writer.then(()=>{throw Error('race_writer_failed')})])
    read=psql(`set local lock_timeout='14s';set application_name=${q(app)};${auth(a.high,progressSql(a.conversation))}`,{role:null,raw:true})
    let waiting=false
    for(let i=0;i<40;i++){if(await owner(`select exists(select 1 from pg_stat_activity where application_name=${q(app)} and wait_event_type='Lock');`)==='t'){waiting=true;break}await new Promise(r=>setTimeout(r,30))}
    assert.ok(waiting,'independent progress reader must actually wait for the admitted send')
   }finally{
    await owner(`select pg_cancel_backend(${pid}) where exists(select 1 from pg_stat_activity where pid=${pid} and application_name=${q(app+'-controller')});`)
    await controller;[sent,seen]=await Promise.all([writer,read])
   }
   assert.equal(sent.code,0);assert.equal(seen.code,0);assert.doesNotMatch(sent.stderr+seen.stderr,/40P01|57014/)
   // The shared auth SQL emits its set_config result first; inspect only the RPC.
   shape(JSON.parse(seen.stdout.trim().split('\n').at(-1)),0,1,0)
   await Promise.all([send(a.low,a.conversation,'One'),send(a.high,a.conversation,'Two')])
   shape(await progress(a.low,a.conversation),2,1,0)
}
