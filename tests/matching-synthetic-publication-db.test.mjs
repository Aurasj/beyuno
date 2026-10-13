import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {writeFile} from 'node:fs/promises'
import {publicationFixture,cleanupPublicationFixture,setTime,setRelative,summaries,summary,member,protectedData,assertClean,owner,auth,clockSql,q,psql} from '../scripts/matching-synthetic-publication-fixtures.mjs'
import {publishRound} from '../scripts/matching-synthetic-publication.mjs'
import {acceptance} from '../scripts/matching-synthetic-publication-acceptance.mjs'
import {adoptCutoff,solverDigest} from '../scripts/matching-shadow-precomputation.mjs'
const enabled=process.env.RUN_LOCAL_MATCHING_DB_TESTS==='1',races=[]
const fixture=async(work,options={})=>{const f=await publicationFixture(options);try{return await work(f)}finally{await cleanupPublicationFixture(f.round)}}
const vote=(m,u,choice='keep',rev=0,key=randomUUID(),raw=false)=>member(u,`select public.set_match_vote(${q(m.match)},${q(choice)},${rev},${q(key)});`,raw)
async function claim(f,w=randomUUID()) {return {w,c:JSON.parse(await psql(`select private.synthetic_publication_claim(${q(f.round)},${q(w)},${q(await solverDigest())});`))}}
const schedule=(f,w,c,key=randomUUID())=>`select private.synthetic_publication_schedule(${q(f.round)},${q(w)},${c.generation},${c.fence},${q(key)},${q(f.solver)});`
const waitUntil=async(fn,timeout=14000)=>{const start=performance.now();while(performance.now()-start<timeout){if(await fn())return;await new Promise(r=>setTimeout(r,60))}throw Error('bounded_wait_expired')}
async function held(statement,{rollback=false}={}) {
 let signal;const ready=new Promise(r=>{signal=r})
 const controller=psql("set application_name='synthetic-publication-controller';select pg_advisory_lock(245,2);select 'controller:'||pg_backend_pid();select pg_sleep(15);",{role:null,raw:true,onOutput:s=>{const m=/controller:(\d+)/.exec(s);if(m)signal(Number(m[1]))}})
 const pid=await Promise.race([ready,controller.then(()=>{throw Error('controller_ended')})])
 let written;const writerReady=new Promise(r=>{written=r})
 const writer=psql(`set local lock_timeout='14s';${statement}select 'writer:'||pg_backend_pid();select pg_advisory_xact_lock(245,2);${rollback?'rollback;':''}`,{role:null,raw:true,onOutput:s=>{const m=/writer:(\d+)/.exec(s);if(m)written(Number(m[1]))}})
 const writerPid=await Promise.race([writerReady,writer.then(r=>{throw Error('writer_ended_'+r.stderr)})])
 return {writerPid,writer,release:async({crash=false}={})=>{
  if(crash)await owner(`select pg_terminate_backend(${writerPid}) where exists(select 1 from pg_stat_activity where pid=${writerPid});`)
  await owner(`select pg_cancel_backend(${pid}) where exists(select 1 from pg_stat_activity where pid=${pid} and application_name='synthetic-publication-controller');`)
  await controller;const result=await writer
  if(crash)assert.notEqual(result.code,0);else assert.equal(result.code,0,result.stderr)
  assert.doesNotMatch(result.stderr,/40P01|57014/);return result
 }}
}
async function competing(holder,statement,{role='matching_shadow_worker'}={}) {
 const app='synthetic-publication-contender-'+randomUUID().slice(0,8)
 const contender=psql(`set local lock_timeout='14s';set application_name=${q(app)};${statement}`,{role,raw:true})
 await waitUntil(async()=>await owner(`select exists(select 1 from pg_stat_activity where application_name=${q(app)} and wait_event_type='Lock');`)==='t')
 await holder.release();const result=await contender
 assert.doesNotMatch(result.stderr,/40P01|57014/);return result
}
test('synthetic MVP publication, real member RPCs and independent-session races',{skip:!enabled,timeout:500000},async t=>{
 const before=await protectedData(),metrics=[]
 await t.test('single owner acceptance, full two-pair atomic batch and exact protected cleanup',async()=>{const report=await acceptance();assert.equal(report.synthetic_cleanup,true);metrics.push(report.observations[0])})
 await t.test('backend replay after worker exit preserves identity and interval without solver re-entry',()=>fixture(async f=>{
  const first=await publishRound(f.round),second=await publishRound(f.round)
  assert.equal(second.replayed,true);assert.equal(second.release_id,first.release_id);assert.equal(second.activation_at,first.activation_at)
 }))
 await t.test('Pause after A preserves the conversation before either member first opens it',()=>fixture(async f=>{
  await publishRound(f.round);const [m]=await summaries(f);await setRelative(f,"p.activation_at+interval '1 second'")
  await owner(clockSql(f,'20:01',auth(m.low,'select public.pause_matching(1,gen_random_uuid());')))
  assert.equal(await owner(`select state from private.synthetic_publications where round_id=${q(f.round)};`),'activated')
  assert.equal(JSON.parse(await summary(m.high,m.conversation)).kind,'temporary')
 }))
 await t.test('clients cannot publish or read private rows; anonymous and third-party members denied',()=>fixture(async f=>{
  const pub=await publishRound(f.round),[m]=await summaries(f)
  for(const role of ['anon','authenticated','matching_shadow_worker']) {
   const r=await owner(`set local role ${role};select * from private.synthetic_publications;`).then(()=>null,e=>e)
   assert.match(r.message,/42501/)
  }
  for(const role of ['anon','authenticated'])assert.match((await psql(`set local role ${role};select private.synthetic_publication_claim(${q(f.round)},gen_random_uuid(),${q(f.solver)});`,{role:null,raw:true})).stderr,/42501/)
  assert.match((await psql(`set local role anon;select public.get_conversation_summary(${q(m.conversation)});`,{role:null,raw:true})).stderr,/42501/)
  await setRelative(f,'p.activation_at')
  const third=f.users.find(u=>u!==m.low&&u!==m.high)
  assert.match((await summary(third,m.conversation,true)).stderr,/42501/)
  assert.equal(JSON.parse(await summary(m.low,m.conversation)).kind,'temporary');assert.equal(pub.pair_count,2)
 }))
 await t.test('unregistered and protected legacy roster attempts refused without changing legacy accounts',()=>fixture(async f=>{
  await assert.rejects(psql(`select private.synthetic_publication_replay(${q(randomUUID())});`),/42501/)
  const legacy=await owner(`select id from auth.users where created_at<(select fixture_floor from private.synthetic_publication_boundary) order by id limit 1;`)
  try {
   await owner(`update private.matching_shadow_scopes set fixture_users=array[${q(legacy)}::uuid] where round_id=${q(f.round)};`)
   await assert.rejects(psql(`select private.synthetic_publication_claim(${q(f.round)},gen_random_uuid(),${q(f.solver)});`),/42501/)
  }finally{await owner(`update private.matching_shadow_scopes set fixture_users=array[${f.users.map(u=>q(u)+'::uuid')}] where round_id=${q(f.round)};`)}
 }))
 await t.test('missing trusted boundary or null fixture email fails closed and rolls back completely',()=>fixture(async f=>{
  await assert.rejects(owner(`delete from private.synthetic_publication_boundary;select private.synthetic_publication_provenance(${q(f.round)});`),/42501/)
  await assert.rejects(owner(`update auth.users set email=null where id=${q(f.users[0])};select private.synthetic_publication_provenance(${q(f.round)});`),/42501/)
  assert.equal(await owner(`select count(*) from private.synthetic_publication_boundary;`),'1')
  assert.equal(await owner(`select email=${q(f.users[0]+'@worker-fixture.invalid')} from auth.users where id=${q(f.users[0])};`),'t')
 }))
 await t.test('rollback and actual fixture backend death before COMMIT leave no release',()=>fixture(async f=>{
  await adoptCutoff(f.round);const {w,c}=await claim(f),statement=schedule(f,w,c)
  const h=await held('set local role matching_shadow_worker;'+statement)
  assert.equal(await owner(`select count(*) from private.synthetic_publications where round_id=${q(f.round)};`),'0')
  await h.release({crash:true})
  assert.equal(await owner(`select count(*) from private.matching_release_receipts where round_id=${q(f.round)};`),'0')
  const rolled=await psql(statement+'rollback;');assert.match(rolled,/scheduled/)
  assert.equal(await owner(`select count(*) from private.synthetic_publications where round_id=${q(f.round)};`),'0')
 }))
 await t.test('two publishers wait in genuine sessions: one immutable receipt; losing request rejected',()=>fixture(async f=>{
  await adoptCutoff(f.round);const {w,c}=await claim(f),h=await held('set local role matching_shadow_worker;'+schedule(f,w,c))
  const r=await competing(h,schedule(f,w,c));assert.match(r.stderr,/40001/)
  assert.equal(await owner(`select count(*) from private.synthetic_publications where round_id=${q(f.round)};`),'1');races.push('two_publishers')
 }))
 await t.test('two worker claims use durable leases and fresh fencing',()=>fixture(async f=>{
  await adoptCutoff(f.round)
  const h=await held(`set local role matching_shadow_worker;select private.synthetic_publication_claim(${q(f.round)},gen_random_uuid(),${q(f.solver)});`)
  assert.match((await competing(h,`select private.synthetic_publication_claim(${q(f.round)},gen_random_uuid(),${q(f.solver)});`)).stderr,/55P03/);races.push('two_claims')
 }))
 await t.test('expired lease and stale fence cannot schedule; committed retry ignores later lease expiry',()=>fixture(async f=>{
  await adoptCutoff(f.round);const old=await claim(f)
  await owner(`update private.matching_operations set lease_until=clock_timestamp()-interval '1 second',heartbeat_at=clock_timestamp()-interval '2 seconds' where round_id=${q(f.round)} and stage='publish';`)
  await assert.rejects(psql(schedule(f,old.w,old.c)),/40001/)
  const next=await claim(f);assert.equal(next.c.fence,old.c.fence+1)
  await assert.rejects(psql(schedule(f,old.w,old.c)),/40001/)
  const statement=schedule(f,next.w,next.c),first=await psql(statement)
  await owner(`update private.matching_operations set lease_until=clock_timestamp()-interval '1 second',heartbeat_at=clock_timestamp()-interval '2 seconds' where round_id=${q(f.round)} and stage='publish';`)
  assert.equal(await psql(statement),first)
 }))
 for(const kind of ['pause','block','restriction','edit','consent'])await t.test(`committed ${kind} races scheduling: whole proposal invalidated, never pair-drop publication`,()=>fixture(async f=>{
  await adoptCutoff(f.round);const {w,c}=await claim(f)
  const mutation={pause:auth(f.users[0],'select public.pause_matching(1,gen_random_uuid());'),
   block:auth(f.users[0],`select public.block_matching_user(${q(f.users[1])},1,gen_random_uuid());`),
   restriction:`select private.matching_set_account_state(${q(f.users[0])},1,null,null,true);`,
   edit:auth(f.users[0],`update public.dating_preferences set max_age=99 where user_id=auth.uid();`),
   consent:auth(f.users[0],`select public.set_matching_round_consent((select round_date from private.matching_rounds where id=${q(f.round)}),0,false,null,null,false);`)}[kind]
  // Consent RPC cannot read private round metadata as authenticated; pass date as literal.
  const date=await owner(`select round_date from private.matching_rounds where id=${q(f.round)};`)
  const body=kind==='consent'?auth(f.users[0],`select public.set_matching_round_consent(${q(date)}::date,0,false,null,null,false);`):mutation
  const h=await held(clockSql(f,'20:00:01',body)),r=await competing(h,schedule(f,w,c))
  assert.equal(r.code,0,r.stderr);assert.match(r.stdout,/recompute/)
  assert.equal(await owner(`select count(*) from private.synthetic_publications where round_id=${q(f.round)};`),'0');races.push(kind+'_before_schedule')
 }))
 for(const rollback of [false,true])await t.test(`pending preactivation veto ${rollback?'rolls back':'commits'} after A; member waits safely`,()=>fixture(async f=>{
  await setTime(f,'20:00',true);await publishRound(f.round);const [m]=await summaries(f)
  const h=await held(clockSql(f,'20:00:01',auth(m.low,'select public.pause_matching(1,gen_random_uuid());')),{rollback})
  const app='synthetic-publication-member-'+randomUUID().slice(0,8)
  const reader=psql(`set local lock_timeout='14s';set application_name=${q(app)};${auth(m.low,`select public.get_conversation_summary(${q(m.conversation)});`)}`,{role:null,raw:true})
  await waitUntil(async()=>await owner(`select exists(select 1 from pg_stat_activity where application_name=${q(app)} and wait_event_type='Lock');`)==='t')
  await waitUntil(async()=>await owner(`select private.synthetic_publication_now(${q(f.round)})>activation_at from private.synthetic_publications where round_id=${q(f.round)};`)==='t')
  await h.release();const r=await reader
  if(rollback){assert.equal(r.code,0,r.stderr);assert.match(r.stdout,/temporary/)}else assert.match(r.stderr,/42501/)
  races.push(rollback?'pending_veto_rollback_after_a':'pending_veto_commit_after_a')
 }))
 for(const choices of [['keep','keep'],['keep','let_go'],['let_go','keep'],['let_go','let_go'],['keep',null],[null,null]])await t.test(`expiry outcome ${choices.join('+')}: same conversation, private votes, terminal outcome`,()=>fixture(async f=>{
  await publishRound(f.round);const [m]=await summaries(f);await setRelative(f,'p.activation_at')
  await summary(m.low,m.conversation)
  if(choices[0])await vote(m,m.low,choices[0]);if(choices[1])await vote(m,m.high,choices[1])
  const own=JSON.parse(await member(m.low,`select public.get_my_match_vote(${q(m.match)});`));assert.deepEqual(Object.keys(own).sort(),['accepted_at','choice','revision'])
  await setRelative(f,'p.expires_at');assert.match((await vote(m,m.low,'keep',choices[0]?1:0,randomUUID(),true)).stderr,/42501/)
  assert.match((await summary(m.low,m.conversation,true)).stderr,/42501/)
  const outcome=await owner(`select private.lifecycle_finalize(${q(m.match)});`)
  const keep=choices.every(c=>c==='keep');assert.equal(outcome,keep?'kept':'closed')
  assert.equal(await owner(`select private.lifecycle_finalize(${q(m.match)});`),outcome)
  if(keep){assert.equal(JSON.parse(await summary(m.low,m.conversation)).kind,'connection');const connection=await owner(`select id from private.connections where origin_match_id=${q(m.match)};`)
   await member(m.low,`select public.end_connection(${q(connection)},true,gen_random_uuid());`);assert.match((await summary(m.high,m.conversation,true)).stderr,/42501/)
  }else assert.match((await summary(m.high,m.conversation,true)).stderr,/42501/)
 }))
 await t.test('vote revisions, deadline boundary and durable lost-response retry remain unchanged',()=>fixture(async f=>{
  await publishRound(f.round);const [m]=await summaries(f);await setRelative(f,'p.activation_at')
  const key=randomUUID(),first=await vote(m,m.low,'keep',0,key);assert.equal(await vote(m,m.low,'keep',0,key),first)
  await vote(m,m.low,'let_go',1);await assert.rejects(vote(m,m.low,'keep',1),/40001/)
  await setRelative(f,"p.expires_at-interval '1 microsecond'");await vote(m,m.low,'keep',2)
  await setRelative(f,'p.expires_at');assert.equal(await vote(m,m.low,'keep',0,key),first)
  await assert.rejects(vote(m,m.low,'let_go',3),/42501/)
 }))
 await t.test('Block after activation closes both members; unblock cannot resurrect; missing safety denies',()=>fixture(async f=>{
  await publishRound(f.round);const [m]=await summaries(f);await setRelative(f,'p.activation_at');await summary(m.low,m.conversation)
  await owner(clockSql(f,'20:01',auth(m.low,`select public.block_matching_user(${q(m.high)},1,gen_random_uuid());`)))
  assert.match((await summary(m.high,m.conversation,true)).stderr,/42501/)
  await owner(clockSql(f,'20:02',auth(m.low,`select public.unblock_matching_user(${q(m.high)},2,gen_random_uuid());`)))
  assert.match((await summary(m.low,m.conversation,true)).stderr,/42501/)
  const other=(await summaries(f))[1];await owner(clockSql(f,'20:03',`delete from private.matching_account_state where user_id=${q(other.low)};`))
  assert.match((await summary(other.high,other.conversation,true)).stderr,/42501/)
 }))
 for(const date of ['2027-03-27','2027-10-30','2027-01-01','2027-07-01'])await t.test(`scheduled UTC duration on ${date} remains 86400 seconds`,()=>fixture(async f=>{
  await setTime(f,'20:03');await publishRound(f.round)
  assert.equal(await owner(`set timezone='Europe/Bucharest';select bool_and(extract(epoch from expires_at-published_at)=86400) from private.daily_matches where round_id=${q(f.round)};`),'t')
 },{date}))
 await t.test('stale scheduling fails; unobserved late release denied; already admitted round survives 22:00',async()=>{
  await fixture(async f=>{await setTime(f,'21:59:55');assert.equal((await publishRound(f.round)).status,'stale');assert.equal((await summaries(f)).length,0)})
  await fixture(async f=>{await publishRound(f.round);const [m]=await summaries(f);await setTime(f,'22:00:01');assert.match((await summary(m.low,m.conversation,true)).stderr,/42501/);assert.equal(JSON.parse(await psql(`select private.synthetic_publication_observe(${q(f.round)});`)).admitted,false)})
  await fixture(async f=>{await publishRound(f.round);const [m]=await summaries(f);await setRelative(f,'p.activation_at');await summary(m.low,m.conversation);await setTime(f,'22:00:01');assert.equal(JSON.parse(await summary(m.low,m.conversation)).kind,'temporary')})
 })
 await t.test('zero-pair round has one admission receipt and no assignments or invented fairness outcomes',()=>fixture(async f=>{
  const p=await publishRound(f.round);assert.equal(p.pair_count,0);await setRelative(f,'p.activation_at')
  assert.equal(JSON.parse(await psql(`select private.synthetic_publication_observe(${q(f.round)});`)).admitted,true)
  assert.equal(await owner(`select count(*) from private.published_assignments where round_id=${q(f.round)};`),'0')
  assert.equal(await owner(`select bool_and(outcome='pending' and waiting_days is null) from private.matching_round_participants where round_id=${q(f.round)};`),'t')
 },{isolated:true}))
 await t.test('older 20:00 finalization precedes full solve and preserves new Connection exclusions',()=>fixture(async f=>{
  const old=f.older;const pub=await publishRound(f.round);assert.equal(pub.pair_count,2)
  assert.equal(await owner(`select state from private.daily_matches where id=${q(old)};`),'kept')
  assert.ok(!(await summaries(f)).some(m=>[m.low,m.high].sort().join()===f.users.slice(0,2).sort().join()))
 },{olderMinutes:0}))
 await t.test('older 20:03 stays cutoff-excluded at later 20:04 activation; no roster expansion',()=>fixture(async f=>{
  await setTime(f,'20:04');const pub=await publishRound(f.round);assert.equal(pub.pair_count,1)
  assert.equal(await owner(`select bool_and(not cutoff_eligible) from private.matching_round_participants where round_id=${q(f.round)} and user_id=any(array[${f.users.slice(0,2).map(u=>q(u)+'::uuid')}]);`),'t')
  assert.ok((await summaries(f)).every(m=>!f.users.slice(0,2).includes(m.low)&&!f.users.slice(0,2).includes(m.high)))
 },{olderMinutes:3}))
 await assertClean(before)
 await writeFile(new URL('../docs/matching-safe-mvp-test-evidence.json',import.meta.url),JSON.stringify({genuine_session_races:races,race_count:races.length,deadlocks:0,unhandled_serialization_failures:0,metrics,protected_data_unchanged:true,synthetic_cleanup:true,production_release_enabled:false},null,2)+'\n')
})
