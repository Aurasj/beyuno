import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {writeFile} from 'node:fs/promises'
import {publicationFixture,cleanupPublicationFixture,setTime,setRelative,summaries,summary,member,protectedData,assertClean,owner,auth,clockSql,q,psql,freeze} from '../scripts/matching-synthetic-publication-fixtures.mjs'
import {publishRound} from '../scripts/matching-synthetic-publication.mjs'
import {dailyAcceptance} from '../scripts/matching-daily-expiration.mjs'
import {precompute,adoptCutoff} from '../scripts/matching-shadow-precomputation.mjs'
const enabled=process.env.RUN_LOCAL_MATCHING_DB_TESTS==='1',races=[]
const fixture=async(work,options={})=>{const f=await publicationFixture({dailyFixed:true,...options});try{return await work(f)}finally{await cleanupPublicationFixture(f.round)}}
async function waitUntil(fn,ms=10000){const start=performance.now();while(performance.now()-start<ms){if(await fn())return;await new Promise(r=>setTimeout(r,60))}throw Error('bounded_wait_expired')}
async function held(statement){
 let signal;const ready=new Promise(r=>{signal=r})
 const controller=psql("set application_name='daily-expiration-controller';select pg_advisory_lock(246,2);select 'controller:'||pg_backend_pid();select pg_sleep(15);",{role:null,raw:true,onOutput:s=>{const m=/controller:(\d+)/.exec(s);if(m)signal(Number(m[1]))}})
 const pid=await Promise.race([ready,controller.then(()=>{throw Error('controller_ended')})])
 let notify;const written=new Promise(r=>{notify=r})
 const writer=psql(`set local lock_timeout='14s';${statement}select 'written';select pg_advisory_xact_lock(246,2);`,{role:null,raw:true,onOutput:s=>{if(s.includes('written'))notify()}})
 await Promise.race([written,writer.then(r=>{throw Error('writer_failed_'+r.stderr)})])
 return {release:async()=>{await owner(`select pg_cancel_backend(${pid}) where exists(select 1 from pg_stat_activity where pid=${pid} and application_name='daily-expiration-controller');`);await controller;const r=await writer;assert.equal(r.code,0,r.stderr);assert.doesNotMatch(r.stderr,/40P01|57014/)}}
}
async function contender(h,statement,{role='matching_shadow_worker'}={}){
 const app='daily-expiration-contender-'+randomUUID().slice(0,8)
 const pending=psql(`set local lock_timeout='14s';set application_name=${q(app)};${statement}`,{role,raw:true})
 await waitUntil(async()=>await owner(`select exists(select 1 from pg_stat_activity where application_name=${q(app)} and wait_event_type='Lock');`)==='t')
 await h.release();const result=await pending;assert.doesNotMatch(result.stderr,/40P01|57014/);return result
}
test('daily fixed expiration: private lifecycle, frozen eligibility and genuine sessions',{skip:!enabled,timeout:280000},async t=>{
 const before=await protectedData()
 await t.test('owner acceptance: 20:03 prior activation, next-day 20:00 expiry, 20:04 new atomic round',async()=>{assert.equal((await dailyAcceptance()).synthetic_cleanup,true)})
 for(const [label,date,seconds] of [['winter','2027-01-15',86210],['summer','2027-07-15',86210],['spring DST','2027-03-27',82610],['autumn DST','2027-10-30',89810]]) {
  await t.test(`${label}: generated deadline is next local day 20:00, not elapsed 24h`,()=>fixture(async f=>{
   await setTime(f,'20:03');const p=await publishRound(f.round);assert.equal((Date.parse(p.expires_at)-Date.parse(p.activation_at))/1000,seconds)
   assert.equal(await owner(`select bool_and(expires_at=((r.round_date+1)+time '20:00') at time zone 'Europe/Bucharest') from private.daily_matches m join private.matching_rounds r on r.id=m.round_id where m.round_id=${q(f.round)};`),'t')
  },{date}))
 }
 await t.test('legacy 20:03 expiry stays immutable and cutoff-excluded under a new fixed round',()=>fixture(async f=>{
  assert.equal(await owner(`select bool_and(not cutoff_eligible and exclusion_reason='active_temporary') from private.matching_round_participants where round_id=${q(f.round)} and user_id=any(array[${f.users.slice(0,2).map(u=>q(u)+'::uuid')}]);`),'t')
  await setTime(f,'20:04');assert.equal((await publishRound(f.round)).pair_count,1)
  assert.equal(await owner(`select extract(epoch from expires_at-published_at) from private.daily_matches where id=${q(f.older)};`),'86400.000000')
  await assert.rejects(owner(`update private.daily_matches set expiration_local_date=(select round_date+1 from private.matching_rounds where id=${q(f.round)}) where id=${q(f.older)};`),/23514/)
 },{olderMinutes:3}))
 await t.test('previous chat activated at 20:00 remains provisionally eligible and finalizes normally',()=>fixture(async f=>{
  assert.equal(await owner(`select bool_and(cutoff_eligible) from private.matching_round_participants where round_id=${q(f.round)} and user_id=any(array[${f.users.slice(0,2).map(u=>q(u)+'::uuid')}]);`),'t')
  await setTime(f,'20:00');assert.equal((await publishRound(f.round)).pair_count,2)
  assert.equal(await owner(`select state from private.daily_matches where id=${q(f.older)};`),'closed')
 },{olderMinutes:0,olderDaily:true}))
 for(const keeps of [1,2])await t.test(`${keeps} prior Keep votes finalize without peer-vote disclosure`,()=>fixture(async f=>{
  await owner(`insert into private.match_votes select ${q(f.older)},u,'keep',1,m.published_at+interval '1 second' from private.daily_matches m cross join unnest(array[${f.users.slice(0,keeps).map(u=>q(u)+'::uuid')}]) u where m.id=${q(f.older)};`)
  await setTime(f,'20:04');assert.equal((await publishRound(f.round)).pair_count,2)
  assert.equal(await owner(`select state from private.daily_matches where id=${q(f.older)};`),keeps===2?'kept':'closed')
  assert.equal(await owner(`select count(*) from private.connections where origin_match_id=${q(f.older)};`),keeps===2?'1':'0')
 },{olderMinutes:3,olderDaily:true}))
 await t.test('pending pre-expiry Keep commits after E; finalizer waits and considers it',()=>fixture(async f=>{
  await setTime(f,'19:59:56',true)
  await member(f.users[0],`select public.set_match_vote(${q(f.older)},'keep',0,gen_random_uuid());`)
  const h=await held(`do $$begin perform set_config('request.jwt.claims',jsonb_build_object('sub',${q(f.users[1])},'role','authenticated')::text,true);end$$;set local role authenticated;select public.set_match_vote(${q(f.older)},'keep',0,gen_random_uuid());reset role;`)
  await waitUntil(async()=>await owner(`select private.synthetic_publication_now(${q(f.round)})>=(select expires_at from private.daily_matches where id=${q(f.older)});`)==='t')
  const r=await contender(h,`select private.synthetic_publication_finalize_older(${q(f.round)});`);assert.equal(r.code,0,r.stderr)
  assert.equal(await owner(`select state from private.daily_matches where id=${q(f.older)};`),'kept')
  assert.equal(await owner(`select count(*) from private.connections where origin_match_id=${q(f.older)};`),'1');races.push('pending_vote_commits_after_fixed_E')
 },{olderMinutes:3,olderDaily:true}))
 await t.test('Pause pending before finalization blocks publisher, then whole graph recomputes',()=>fixture(async f=>{
  await adoptCutoff(f.round)
  await setTime(f,'20:04')
  const h=await held(clockSql(f,'19:56',auth(f.users[0],'select public.pause_matching(1,gen_random_uuid());')))
  const app='daily-expiration-publisher-'+randomUUID().slice(0,8)
  const blocked=psql(`set application_name=${q(app)};select private.synthetic_publication_finalize_older(${q(f.round)});`,{raw:true})
  await waitUntil(async()=>await owner(`select exists(select 1 from pg_stat_activity where application_name=${q(app)} and wait_event_type='Lock');`)==='t')
  await h.release();assert.equal((await blocked).code,0)
  const p=await publishRound(f.round);assert.equal(p.pair_count,1);assert.ok(Number(await owner(`select input_generation from private.matching_rounds where id=${q(f.round)};`))>1)
  assert.equal(await owner(`select count(*) from private.matching_shadow_proposals where round_id=${q(f.round)} and invalidated_at is not null;`),'1');races.push('pause_before_finalization_and_recompute')
 },{olderMinutes:3,olderDaily:true}))
 await t.test('policy change invalidates cached calculation before cutoff, never frozen snapshots',()=>fixture(async f=>{
  await setTime(f,'19:50');const old=await precompute(f.round)
  await owner(`update private.matching_rounds set deadline_policy='daily-fixed-expiration-v2' where id=${q(f.round)};`)
  const fresh=await precompute(f.round);assert.notEqual(fresh.status,'cached');assert.ok(fresh.revision>old.revision)
  await freeze(f);await setTime(f,'20:04');assert.equal((await publishRound(f.round)).pair_count,2)
  await assert.rejects(owner(`update private.matching_rounds set deadline_policy='elapsed-24h-v1' where id=${q(f.round)};`),/23514/)
 },{dailyFixed:false,cached:false,freezeSnapshot:false}))
 await t.test('post-cutoff Start cannot enter frozen roster',()=>fixture(async f=>{
  await owner(clockSql(f,'19:54',`delete from private.matching_participation where user_id=${q(f.users[0])};`))
  await freeze(f)
  await owner(clockSql(f,'19:56',auth(f.users[0],"select public.start_matching(0,gen_random_uuid(),'second-chances-v1');")))
  await setTime(f,'20:04');assert.equal((await publishRound(f.round)).pair_count,1)
  assert.ok((await summaries(f)).every(m=>m.low!==f.users[0]&&m.high!==f.users[0]))
 },{cached:false,freezeSnapshot:false}))
 await t.test('post-cutoff round-consent withdrawal removes participant without late re-admission',()=>fixture(async f=>{
  const date=await owner(`select round_date from private.matching_rounds where id=${q(f.round)};`)
  await owner(clockSql(f,'19:54',auth(f.users[0],`select public.set_matching_round_consent(${q(date)},0,true,null,null,false);`)))
  await freeze(f)
  await owner(clockSql(f,'19:56',auth(f.users[0],`select public.set_matching_round_consent(${q(date)},1,false,null,null,false);`)))
  await setTime(f,'20:04');assert.equal((await publishRound(f.round)).pair_count,1)
 },{cached:false,freezeSnapshot:false}))
 await t.test('fixed deadline votes and access reject at E; late finalization does not extend it',()=>fixture(async f=>{
  await setTime(f,'20:04');await publishRound(f.round);const [m]=await summaries(f)
  await setRelative(f,'p.activation_at');await summary(m.low,m.conversation)
  await setRelative(f,"p.expires_at-interval '1 microsecond'")
  await member(m.low,`select public.set_match_vote(${q(m.match)},'keep',0,gen_random_uuid());`)
  await setRelative(f,'p.expires_at')
  assert.match((await member(m.high,`select public.set_match_vote(${q(m.match)},'keep',0,gen_random_uuid());`,true)).stderr,/42501/)
  assert.match((await summary(m.low,m.conversation,true)).stderr,/42501/)
  assert.equal(await owner(`select private.lifecycle_finalize(${q(m.match)});`),'closed')
  assert.match((await summary(m.high,m.conversation,true)).stderr,/42501/)
 }))
 await t.test('private deadlines cannot be altered; anonymous/third party and direct clients denied',()=>fixture(async f=>{
  await publishRound(f.round);const [m]=await summaries(f)
  await assert.rejects(owner(`update private.synthetic_publications set expiration_local_date=expiration_local_date+1 where round_id=${q(f.round)};`),/23514/)
  await assert.rejects(owner(`update private.daily_matches set expiration_local_date=expiration_local_date+1 where id=${q(m.match)};`),/23514/)
  await setRelative(f,'p.activation_at')
  assert.match((await summary(f.users.find(u=>u!==m.low&&u!==m.high),m.conversation,true)).stderr,/42501/)
  assert.match((await psql(`set local role anon;select public.get_conversation_summary(${q(m.conversation)});`,{role:null,raw:true})).stderr,/42501/)
  for(const role of ['anon','authenticated','service_role','matching_shadow_worker'])assert.match((await psql(`set local role ${role};select private.round_deadline(${q(f.round)},clock_timestamp());`,{role:null,raw:true})).stderr,/42501/)
 }))
 await t.test('a previous legacy expiry beyond stale is excluded and cannot cause postponement',()=>fixture(async f=>{
  await setTime(f,'21:59');assert.equal((await publishRound(f.round)).pair_count,1)
  assert.equal(await owner(`select state from private.daily_matches where id=${q(f.older)};`),'open')
 },{olderMinutes:121}))
 await t.test('new publication past stale fails without a release',()=>fixture(async f=>{
  await setTime(f,'22:00:01');assert.equal((await publishRound(f.round)).status,'stale')
  assert.equal(await owner(`select count(*) from private.synthetic_publications where round_id=${q(f.round)};`),'0')
 }))
 await t.test('Block before prior expiration closes it and withdraws both frozen candidates',()=>fixture(async f=>{
  await setTime(f,'19:56')
  await owner(clockSql(f,'19:56',auth(f.users[0],`select public.block_matching_user(${q(f.users[1])},1,gen_random_uuid());`)))
  assert.equal(await owner(`select state from private.daily_matches where id=${q(f.older)};`),'safety_closed')
  const cid=await owner(`select conversation_id from private.daily_matches where id=${q(f.older)};`)
  assert.match((await summary(f.users[1],cid,true)).stderr,/42501/)
  await setTime(f,'20:04');assert.equal((await publishRound(f.round)).pair_count,1)
 },{olderMinutes:3,olderDaily:true}))
 await t.test('uncommitted pre-stale admission crossing boundary is not a visibility certificate',()=>fixture(async f=>{
  await setTime(f,'20:04');await publishRound(f.round);const [m]=await summaries(f)
  await setTime(f,'21:59:56',true)
  const h=await held(`set local role matching_shadow_worker;select private.synthetic_publication_observe(${q(f.round)});reset role;`)
  assert.equal(await owner(`select state from private.synthetic_publications where round_id=${q(f.round)};`),'scheduled')
  await waitUntil(async()=>await owner(`select private.synthetic_publication_now(${q(f.round)})>(select stale_at from private.matching_rounds where id=${q(f.round)});`)==='t')
  const r=await contender(h,`do $$begin perform set_config('request.jwt.claims',jsonb_build_object('sub',${q(m.low)},'role','authenticated')::text,true);end$$;set local role authenticated;select public.get_conversation_summary(${q(m.conversation)});`,{role:null})
  assert.equal(r.code,0,r.stderr);assert.equal(JSON.parse(r.stdout.trim()).kind,'temporary')
  assert.equal(await owner(`select observed_at<=stale_at from private.synthetic_publications p join private.matching_rounds r on r.id=p.round_id where p.round_id=${q(f.round)};`),'t')
  races.push('pre_stale_admission_transaction_commits_after_boundary_counterexample')
 }))
 await t.test('fixed round admitted before stale remains accessible afterward with unchanged identity',()=>fixture(async f=>{
  await setTime(f,'20:04');const p=await publishRound(f.round);const [m]=await summaries(f)
  await setRelative(f,'p.activation_at');await summary(m.low,m.conversation)
  await setTime(f,'22:00:01');assert.equal(JSON.parse(await summary(m.high,m.conversation)).kind,'temporary')
  const replay=await publishRound(f.round);assert.equal(replay.release_id,p.release_id);assert.equal(replay.expires_at,p.expires_at)
 }))
 await assertClean(before)
 await writeFile(new URL('../docs/matching-daily-expiration-test-evidence.json',import.meta.url),JSON.stringify({deadline_policy:'daily-fixed-expiration-v2',genuine_session_races:races,race_count:races.length,deadlocks:0,protected_data_unchanged:true,synthetic_cleanup:true,production_release_enabled:false,hard_stale_visibility_proven:false},null,2)+'\n')
})
