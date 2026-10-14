import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {writeFile} from 'node:fs/promises'
import {messagingFixture,messagingAcceptance,assertMessagingClean,send,list,sendSql,listSql,member,owner,q,setRelative,protectedData} from '../scripts/messaging-acceptance.mjs'
import {psql,auth,clockSql} from '../scripts/matching-synthetic-publication-fixtures.mjs'
const enabled=process.env.RUN_LOCAL_MATCHING_DB_TESTS==='1',races=[]
const state=r=>r.stderr.match(/(?:ERROR|FATAL):\s+([0-9A-Z]{5}):/)?.[1]
const denied=async(u,sql,code='42501')=>assert.equal(state(await member(u,sql,true)),code)
const key=()=>randomUUID()
async function waitUntil(fn,ms=10000){const start=performance.now();while(performance.now()-start<ms){if(await fn())return;await new Promise(r=>setTimeout(r,60))}throw Error('bounded_wait_expired')}
async function held(sql){
 let signal;const ready=new Promise(r=>{signal=r})
 const controller=psql("set application_name='messaging-controller';select pg_advisory_lock(301,2);select 'controller:'||pg_backend_pid();select pg_sleep(15);",{role:null,raw:true,onOutput:s=>{const m=/controller:(\d+)/.exec(s);if(m)signal(Number(m[1]))}})
 const pid=await Promise.race([ready,controller.then(()=>{throw Error('controller_ended')})])
 let notify;const written=new Promise(r=>{notify=r})
 const writer=psql(`set local lock_timeout='14s';${sql}select 'written';select pg_advisory_xact_lock(301,2);`,{role:null,raw:true,onOutput:s=>{if(s.includes('written'))notify()}})
 const cancel=async()=>{await owner(`select pg_cancel_backend(${pid}) where exists(select 1 from pg_stat_activity where pid=${pid} and application_name='messaging-controller');`);await controller}
 try{await Promise.race([written,writer.then(()=>{throw Error('holder_failed')})])}catch(e){await cancel();await writer;throw e}
 return {release:async()=>{await cancel();const r=await writer;assert.equal(r.code,0);assert.doesNotMatch(r.stderr,/40P01|57014/)}}
}
async function contender(h,sql){
 const app='messaging-contender-'+key().slice(0,8)
 const pending=psql(`set local lock_timeout='14s';set application_name=${q(app)};${sql}`,{role:null,raw:true})
 try{await waitUntil(async()=>await owner(`select exists(select 1 from pg_stat_activity where application_name=${q(app)} and wait_event_type='Lock');`)==='t')}
 finally{await h.release()}
 const r=await pending;assert.doesNotMatch(r.stderr,/40P01|57014/);return r
}
async function activate(f){await setRelative(f,'p.activation_at');const m=f.matches[0];await list(m.low,m.conversation);return m}
async function connect(f,m){
 for(const u of [m.low,m.high])await member(u,`select public.set_match_vote(${q(m.match)},'keep',0,gen_random_uuid());`)
 await setRelative(f,'p.expires_at');assert.equal(await owner(`select private.lifecycle_finalize(${q(m.match)});`),'kept')
 return await owner(`select id from private.connections where conversation_id=${q(m.conversation)};`)
}
test('secure messaging: actual member permissions, lifecycle and independent sessions',{skip:!enabled,timeout:420000},async t=>{
 const before=await protectedData()
 await t.test('complete guarded owner acceptance and cleanup',async()=>{assert.equal((await messagingAcceptance()).manual_messaging_passed,true)})
 await messagingFixture(async f=>{
  const [m,other]=f.matches
  await t.test('scheduled but unreleased before A rejects send, list and counters',async()=>{
   await denied(m.low,sendSql(m.conversation,'Synthetic before A',key()));await denied(m.high,listSql(m.conversation))
   assert.equal(await owner(`select count(*) from private.messages;`),'0')
  })
  await setRelative(f,'p.activation_at')
  const nonce=key();let first
  await t.test('exactly at A both participants send and anonymity is enforced',async()=>{
   first=await send(m.low,m.conversation,'Synthetic first',nonce)
   assert.deepEqual(Object.keys(first).sort(),['created_at','id','sender'])
   await send(m.high,m.conversation,'Synthetic second',nonce)
   const p=await list(m.low,m.conversation)
   assert.deepEqual(p.messages.map(v=>v.sender),['self','other'])
   assert.deepEqual((await list(m.high,m.conversation)).messages.map(v=>v.sender),['other','self'])
   assert.equal(await owner(`select bool_and(created_at=published_at) from private.messages x join private.daily_matches m on m.conversation_id=x.conversation_id;`),'t')
  })
  await t.test('same actor nonce returns original receipt; conflicting body rejected; peer nonce independent',async()=>{
   assert.deepEqual(await send(m.low,m.conversation,'Synthetic first',nonce),first)
   await denied(m.low,sendSql(m.conversation,'Synthetic conflict',nonce),'22023')
   assert.equal((await list(m.low,m.conversation)).messages.length,2)
  })
  await t.test('Unicode whitespace, controls, null, oversized and absent nonce are rejected',async()=>{
   for(const body of [null,'',' \t\r\n','\u00a0\u200b\u2060\ufeff','bad\u0001control','bad\u0085control','x'.repeat(4001),'😀'.repeat(4001)])await denied(m.low,sendSql(m.conversation,body,key()),'22023')
   await denied(m.low,sendSql(m.conversation,'Synthetic',null),'22023')
   assert.equal((await list(m.low,m.conversation)).messages.length,2)
  })
  await t.test('bounded 4000 Unicode characters, multiline and literal SQL text preserve exact content',async()=>{
   for(const body of ['😀'.repeat(4000),"Synthetic ');select 1;--\n<untrusted>\ttext"])await send(m.low,m.conversation,body)
   const p=await list(m.low,m.conversation);assert.equal(p.messages[2].body,'😀'.repeat(4000));assert.match(p.messages[3].body,/untrusted/)
  })
  await t.test('identical server timestamps retain deterministic gap-free pagination',async()=>{
   const all=await list(m.low,m.conversation),ids=[];let cursor=null
   do {const p=await list(m.low,m.conversation,cursor,1);ids.push(...p.messages.map(v=>v.id));cursor=p.next_cursor}while(cursor)
   assert.deepEqual(ids,all.messages.map(v=>v.id));assert.equal(new Set(all.messages.map(v=>v.created_at)).size,1)
   assert.equal(await owner(`select array_agg(sequence order by sequence)::text from private.messages where conversation_id=${q(m.conversation)};`),'{1,2,3,4}')
  })
  await t.test('foreign/unknown cursors and invalid page sizes rejected without cross-conversation leakage',async()=>{
   const otherMsg=await send(other.low,other.conversation,'Synthetic other conversation')
   for(const cursor of [otherMsg.id,key()])await denied(m.low,listSql(m.conversation,cursor),'22023')
   for(const limit of [null,0,-1,101])await denied(m.low,listSql(m.conversation,null,limit),'22023')
   assert.equal((await list(m.low,m.conversation,first.id,100)).messages.length,3)
  })
  await t.test('nonmember reads, sends and nonce replay all denied; no differentiated relationship disclosure',async()=>{
   for(const cid of [m.conversation,key()])for(const sql of [listSql(cid),sendSql(cid,'Synthetic first',nonce)])await denied(other.low,sql)
  })
  await t.test('anon/service/worker cannot invoke member RPCs; direct private tables and helper capabilities denied',async()=>{
   for(const role of ['anon','authenticated','service_role','matching_shadow_worker']) {
    for(const sql of ['select * from private.messages;','select * from private.conversation_message_counters;',`select private.messaging_cleanup_fixture(${q(f.round)});`,`select private.messaging_authorize(${q(m.conversation)},${q(m.low)});`,`insert into private.messages default values;`,`update private.messages set body='Synthetic';`,'delete from private.messages;'])
     assert.equal(state(await psql(`set local role ${role};${sql}`,{role:null,raw:true})),'42501')
    if(role!=='authenticated')for(const sql of [listSql(m.conversation),sendSql(m.conversation,'Synthetic',key())])assert.equal(state(await psql(`set local role ${role};${sql}`,{role:null,raw:true})),'42501')
   }
   assert.equal(state(await psql(listSql(m.conversation),{role:null,raw:true})),'42501')
  })
  await t.test('immutable messages reject privileged accidental edit/delete and third-member insertion',async()=>{
   await assert.rejects(owner(`update private.messages set body='Synthetic edit' where id=${q(first.id)};`),/42501/)
   await assert.rejects(owner(`delete from private.messages where id=${q(first.id)};`),/42501/)
   await assert.rejects(owner(`insert into private.messages(conversation_id,sender_id,sequence,body,created_at,client_request_id) values(${q(m.conversation)},${q(other.low)},99,'Synthetic forged',clock_timestamp(),gen_random_uuid());`),/23514/)
  })
  await t.test('failed transaction rolls back message and counter; retry commits once with no sequence gap',async()=>{
   const k=key();const r=await member(m.low,sendSql(m.conversation,'Synthetic rollback',k)+`select 1/0;`,true);assert.equal(state(r),'22012')
   await send(m.low,m.conversation,'Synthetic rollback',k)
   assert.equal(await owner(`select array_agg(sequence order by sequence)::text from private.messages where conversation_id=${q(m.conversation)};`),'{1,2,3,4,5}')
  })
  await t.test('Pause disables future matching while existing authorized messaging persists',async()=>{
   await owner(clockSql(f,'20:01',auth(m.low,'select public.pause_matching(1,gen_random_uuid());')))
   await send(m.low,m.conversation,'Synthetic after pause');assert.equal((await list(m.high,m.conversation)).messages.length,6)
  })
  await t.test('just before E admitted; at E and after E send/list/replay denied without finalizer',async()=>{
   await setRelative(f,"p.expires_at-interval '1 microsecond'");await send(m.high,m.conversation,'Synthetic before E')
   for(const expression of ['p.expires_at',"p.expires_at+interval '1 second'"]) {
    await setRelative(f,expression);await denied(m.low,sendSql(m.conversation,'Synthetic at E',key()));await denied(m.high,listSql(m.conversation));await denied(m.low,sendSql(m.conversation,'Synthetic first',nonce))
   }
  })
 })
 for(const [label,mutation] of [
  ['suspended',u=>`update private.matching_account_state set suspended_at=clock_timestamp() where user_id=${q(u)};`],
  ['deletion-pending',u=>`update private.matching_account_state set deleting_at=clock_timestamp() where user_id=${q(u)};`],
  ['safety-excluded',u=>`update private.matching_account_state set safety_excluded=true where user_id=${q(u)};`],
  ['missing safety',u=>`delete from private.matching_account_state where user_id=${q(u)};`]])
  await t.test(`${label} restricts both participants and clearing cannot resurrect a safety-closed chat`,()=>messagingFixture(async f=>{
   const m=await activate(f);const nonce=key();await send(m.low,m.conversation,'Synthetic before restriction',nonce)
   await owner(clockSql(f,'20:01',mutation(m.high)))
   for(const u of [m.low,m.high]){await denied(u,listSql(m.conversation));await denied(u,sendSql(m.conversation,'Synthetic after restriction',key()))}
   await denied(m.low,sendSql(m.conversation,'Synthetic before restriction',nonce))
   if(label!=='missing safety'){
    await owner(clockSql(f,'20:02',`update private.matching_account_state set suspended_at=null,deleting_at=null,safety_excluded=false where user_id=${q(m.high)};`))
    await denied(m.low,listSql(m.conversation))
   }
  }))
 await t.test('Block in either direction revokes read/send/retry; Unblock never reopens',()=>messagingFixture(async f=>{
  const m=await activate(f);await send(m.low,m.conversation,'Synthetic before Block')
  await owner(clockSql(f,'20:01',auth(m.high,`select public.block_matching_user(${q(m.low)},1,gen_random_uuid());`)))
  for(const u of [m.low,m.high]){await denied(u,listSql(m.conversation));await denied(u,sendSql(m.conversation,'Synthetic after Block',key()))}
  await owner(clockSql(f,'20:02',auth(m.high,`select public.unblock_matching_user(${q(m.low)},2,gen_random_uuid());`)));await denied(m.low,listSql(m.conversation))
 }))
 await t.test('mutual Keep retains conversation and ordered history; permanent messaging beyond E; End revokes both',()=>messagingFixture(async f=>{
  const m=await activate(f);await send(m.low,m.conversation,'Synthetic temporary')
  const c=await connect(f,m);await send(m.high,m.conversation,'Synthetic permanent')
  assert.deepEqual((await list(m.low,m.conversation)).messages.map(v=>v.body),['Synthetic temporary','Synthetic permanent'])
  await member(m.high,`select public.end_connection(${q(c)},true,gen_random_uuid());`)
  for(const u of [m.low,m.high]){await denied(u,listSql(m.conversation));await denied(u,sendSql(m.conversation,'Synthetic ended',key()))}
 }))
 await t.test('Keep plus Let go closes content immediately after resolution',()=>messagingFixture(async f=>{
  const m=await activate(f);await send(m.low,m.conversation,'Synthetic closed history')
  await member(m.low,`select public.set_match_vote(${q(m.match)},'keep',0,gen_random_uuid());`)
  await member(m.high,`select public.set_match_vote(${q(m.match)},'let_go',0,gen_random_uuid());`)
  await setRelative(f,'p.expires_at');assert.equal(await owner(`select private.lifecycle_finalize(${q(m.match)});`),'closed')
  for(const u of [m.low,m.high])await denied(u,listSql(m.conversation))
 }))
 await t.test('legacy bare release receipt cannot authorize messaging even for a valid permanent lifecycle fixture',()=>messagingFixture(async f=>{
  const cid=await owner(`select conversation_id from private.daily_matches where id=${q(f.older)};`)
  assert.equal(await owner(`select state from private.daily_matches where id=${q(f.older)};`),'kept')
  await setRelative(f,'p.activation_at')
  await member(f.users[0],`select public.get_conversation_summary(${q(cid)});`)
  await denied(f.users[0],listSql(cid));await denied(f.users[1],sendSql(cid,'Synthetic legacy denied',key()))
 },{olderMinutes:0}))
 // Every race uses separate psql backends and observes contender's actual lock wait.
 for(const mode of ['distinct sends','same nonce','conflicting nonce'])await t.test(`race: ${mode}`,()=>messagingFixture(async f=>{
  const m=await activate(f),k=key(),h=await held(auth(m.low,sendSql(m.conversation,'Synthetic racing first',k)))
  const r=await contender(h,auth(mode==='distinct sends'?m.high:m.low,sendSql(m.conversation,mode==='same nonce'?'Synthetic racing first':'Synthetic racing second',mode==='distinct sends'?key():k)))
  assert.equal(r.code,mode==='conflicting nonce'?3:0)
  if(mode==='conflicting nonce')assert.equal(state(r),'22023')
  assert.equal((await list(m.low,m.conversation)).messages.length,mode==='distinct sends'?2:1);races.push(mode)
 }))
 await t.test('race: Block commits while send waits; fresh authorization rejects send',()=>messagingFixture(async f=>{
  const m=await activate(f),h=await held(clockSql(f,'20:01',auth(m.high,`select public.block_matching_user(${q(m.low)},1,gen_random_uuid());`)))
  assert.equal(state(await contender(h,auth(m.low,sendSql(m.conversation,'Synthetic blocked waiter',key())))),'42501');races.push('block_before_send')
 }))
 await t.test('race: admitted send commits first, Block follows and immediately revokes history',()=>messagingFixture(async f=>{
  const m=await activate(f),h=await held(auth(m.low,sendSql(m.conversation,'Synthetic admitted before Block',key())))
  assert.equal((await contender(h,clockSql(f,'20:01',auth(m.high,`select public.block_matching_user(${q(m.low)},1,gen_random_uuid());`)))).code,0)
  await denied(m.low,listSql(m.conversation));races.push('send_before_block')
 }))
 await t.test('race: End Connection commits before queued send',()=>messagingFixture(async f=>{
  const m=await activate(f),c=await connect(f,m),h=await held(auth(m.high,`select public.end_connection(${q(c)},true,gen_random_uuid());`))
  assert.equal(state(await contender(h,auth(m.low,sendSql(m.conversation,'Synthetic ended waiter',key())))),'42501');races.push('end_before_send')
 }))
 await t.test('race: admitted permanent send serializes before End; closure revokes all history',()=>messagingFixture(async f=>{
  const m=await activate(f),c=await connect(f,m),h=await held(auth(m.low,sendSql(m.conversation,'Synthetic before End',key())))
  assert.equal((await contender(h,auth(m.high,`select public.end_connection(${q(c)},true,gen_random_uuid());`))).code,0)
  await denied(m.high,listSql(m.conversation));races.push('send_before_end')
 }))
 await t.test('race: safety restriction commits before queued send',()=>messagingFixture(async f=>{
  const m=await activate(f),h=await held(clockSql(f,'20:01',`update private.matching_account_state set safety_excluded=true where user_id=${q(m.high)};`))
  assert.equal(state(await contender(h,auth(m.low,sendSql(m.conversation,'Synthetic restricted waiter',key())))),'42501');races.push('safety_before_send')
 }))
 await t.test('race: request arrives before E but waits for gate beyond E; reject admission and retry',()=>messagingFixture(async f=>{
  const m=await activate(f),k=key();await send(m.low,m.conversation,'Synthetic retry at expiry',k)
  await owner(`update private.synthetic_publication_scopes s set test_now=p.expires_at-interval '3 seconds',clock_mode='elapsed',clock_anchor=clock_timestamp() from private.synthetic_publications p where s.round_id=p.round_id and s.round_id=${q(f.round)};`)
  const h=await held('select private.lifecycle_gate();')
  const app='messaging-expiry-'+key().slice(0,8)
  const pending=psql(`set local lock_timeout='14s';set application_name=${q(app)};${auth(m.low,sendSql(m.conversation,'Synthetic retry at expiry',k))}`,{role:null,raw:true})
  try{
   await waitUntil(async()=>await owner(`select exists(select 1 from pg_stat_activity where application_name=${q(app)} and wait_event_type='Lock');`)==='t')
   await waitUntil(async()=>await owner(`select private.synthetic_publication_now(${q(f.round)})>=(select expires_at from private.daily_matches where id=${q(m.match)});`)==='t')
  }finally{await h.release()}
  assert.equal(state(await pending),'42501');await denied(m.high,sendSql(m.conversation,'Synthetic fresh after E',key()));races.push('waiting_retry_after_E')
 }))
 await t.test('race: message admitted pre-E commits after E; finalizer waits and preserves the immutable record',()=>messagingFixture(async f=>{
  const m=await activate(f)
  await owner(`update private.synthetic_publication_scopes s set test_now=p.expires_at-interval '4 seconds',clock_mode='elapsed',clock_anchor=clock_timestamp() from private.synthetic_publications p where s.round_id=p.round_id and s.round_id=${q(f.round)};`)
  const h=await held(auth(m.low,sendSql(m.conversation,'Synthetic admitted before E',key())))
  await waitUntil(async()=>await owner(`select private.synthetic_publication_now(${q(f.round)})>=(select expires_at from private.daily_matches where id=${q(m.match)});`)==='t')
  assert.equal((await contender(h,`select private.lifecycle_finalize(${q(m.match)});`)).code,0)
  assert.equal(await owner(`select count(*) from private.messages x join private.daily_matches m on m.conversation_id=x.conversation_id where m.id=${q(m.match)} and x.created_at<m.expires_at;`),'1')
  await denied(m.low,listSql(m.conversation));races.push('admitted_message_commit_after_E')
 }))
 await t.test('transactional messaging cleanup rolls back completely on later cleanup failure',()=>messagingFixture(async f=>{
  const m=await activate(f);await send(m.low,m.conversation,'Synthetic cleanup rollback')
  const r=await psql(`select private.messaging_cleanup_fixture(${q(f.round)});select 1/0;`,{role:null,raw:true});assert.equal(state(r),'22012')
  assert.equal((await list(m.low,m.conversation)).messages.length,1)
  assert.equal(await owner(`select tgenabled from pg_trigger where tgrelid='private.messages'::regclass and tgname='messaging_record_guard';`),'O')
 }))
 await t.test('RLS/no policies, fixed definer search paths, no Realtime membership or direct grants',async()=>{
  assert.equal(await owner(`select bool_and(relrowsecurity) from pg_class where oid in('private.messages'::regclass,'private.conversation_message_counters'::regclass);`),'t')
  assert.equal(await owner(`select count(*) from pg_policies where schemaname='private' and tablename in('messages','conversation_message_counters');`),'0')
  assert.equal(await owner(`select bool_and(prosecdef and proconfig @> array['search_path=""']) from pg_proc where oid in('public.send_message(uuid,text,uuid)'::regprocedure,'public.list_messages(uuid,uuid,integer)'::regprocedure);`),'t')
  assert.equal(await owner(`select count(*) from pg_publication_tables where schemaname='private' and tablename in('messages','conversation_message_counters');`),'0')
 })
 await t.test('all fixtures/messages/counters removed; original six protected records and history unchanged',async()=>await assertMessagingClean(before))
 await writeFile(new URL('../docs/messaging-backend-test-evidence.json',import.meta.url),JSON.stringify({synthetic_only:true,production_release_enabled:false,independent_session_races:races,races_passed:races.length,deadlocks:0,controlled_time:true,protected_unchanged:true,messages_after_cleanup:0},null,2)+'\n')
})
