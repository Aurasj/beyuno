import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {safetyFixture,cleanupSafetyFixture,safetyCall,safetySql,safetyDecision,owner,q} from '../scripts/safety-fixtures.mjs'
import {psql} from '../scripts/matching-worker-local-db.mjs'
import {photoPreservation} from '../scripts/private-photo/fixtures.mjs'
import {setOperationalTime,nextOperationalDay,auth} from '../scripts/matching-operational-fixtures.mjs'
import {prepareOperational} from '../scripts/matching-operational.mjs'
const enabled=process.env.RUN_SAFETY_DB==='1',key=()=>q(randomUUID())
async function scoped(fn){const f=await safetyFixture();try{await fn(f)}finally{await cleanupSafetyFixture(f)}}
async function claimed(f){
 await safetyCall(f,f.reporter,`select public.submit_safety_report(${q(f.pair.conversation)},'other','',${key()});`)
 const id=await owner(`select id from private.safety_reports where reporter_id=${q(f.reporter)} and status='new';`)
 await safetyCall(f,f.mods[0],`select public.claim_moderation_report(${q(id)},1,${key()});`);return id
}
function decide(report,kind='24h'){return `select public.decide_moderation_report(${q(report)},2,${q(kind)},'Synthetic review with sufficient evidence.',true,${key()});`}
async function held(f,user,sql){
 let readyResolve;const ready=new Promise(r=>{readyResolve=r})
 const done=psql(safetySql(f,sql+"select 'safety_ready';select pg_sleep(1);",{user}),{role:null,onOutput:out=>{if(out.includes('safety_ready'))readyResolve()}})
 await Promise.race([ready,done.then(()=>{throw Error('holder_ended_before_signal')})]);return{done}
}
test('Phase 5 independent-session races and reversible holds',{skip:!enabled,timeout:240000},async t=>{
 const before=await photoPreservation();assert.equal(before.protected.users.count,6)
 await scoped(async f=>{
  let report
  await t.test('simultaneous duplicate reports produce one pending case and one receipt',async()=>{
   const results=await Promise.all([1,2].map(()=>safetyCall(f,f.reporter,`select public.submit_safety_report(${q(f.pair.conversation)},'other','',${key()});`)))
   assert.equal(results.every(r=>r.received===true),true)
   assert.equal(await owner(`select count(*) from private.safety_reports where reporter_id=${q(f.reporter)};`),'1')
   assert.equal(await owner(`select count(*) from private.safety_receipts where actor_id=${q(f.reporter)};`),'1')
   report=await owner(`select id from private.safety_reports where reporter_id=${q(f.reporter)};`)
  })
  await t.test('competing staff claims have exactly one revision winner',async()=>{
   const results=await Promise.allSettled(f.mods.map(u=>safetyCall(f,u,`select public.claim_moderation_report(${q(report)},1,${key()});`)))
   assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
   assert.equal(results.filter(r=>r.status==='rejected'&&/40001/.test(r.reason.message)).length,1)
  })
 })
 await scoped(async f=>{
  await t.test('Auth ban committed during a moderator gate wait denies the subsequent queue read',async()=>{
   const holder=await held(f,null,`update auth.users set banned_until=clock_timestamp()+interval '1 hour' where id=${q(f.mods[0])};`)
   // No clock/setup wrapper acquires the gate for this reader: exercise the
   // actual RPC's post-wait Auth verification, using a separate SQL session.
   const denial=assert.rejects(owner(auth(f.mods[0],'select public.get_moderation_queue();')),/42501/)
   await holder.done;await denial
  })
 })
 await scoped(async f=>{
  const report=await claimed(f)
  await t.test('two concurrent manual decisions serialize; one sanction and one stale revision',async()=>{
   const results=await Promise.allSettled([safetyCall(f,f.mods[0],decide(report)),safetyCall(f,f.mods[0],decide(report,'7d'))])
   assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.filter(r=>r.status==='rejected'&&/40001/.test(r.reason.message)).length,1)
   assert.equal(await owner(`select count(*) from private.safety_sanctions where report_id=${q(report)};`),'1')
  })
 })
 await scoped(async f=>{
  const report=await claimed(f)
  await t.test('sanction holds admission gate: waiting send is denied after the sanction commits',async()=>{
   const holder=await held(f,f.mods[0],decide(report))
   const denial=assert.rejects(safetyCall(f,f.target,`select public.send_message(${q(f.pair.conversation)},'Must not be admitted.',${key()});`),/42501/)
   await holder.done;await denial
   assert.equal(await owner(`select count(*) from private.messages where conversation_id=${q(f.pair.conversation)};`),'0')
  })
 })
 await scoped(async f=>{
  const report=await claimed(f)
  await t.test('a send admitted first commits; a later sanction denies subsequent interaction',async()=>{
   const holder=await held(f,f.target,`select public.send_message(${q(f.pair.conversation)},'Legitimately admitted before suspension.',${key()});`)
   const sanction=safetyCall(f,f.mods[0],decide(report));await holder.done;await sanction
   assert.equal(await owner(`select count(*) from private.messages where conversation_id=${q(f.pair.conversation)};`),'1')
   await assert.rejects(safetyCall(f,f.target,`select public.get_conversation_summary(${q(f.pair.conversation)});`),/42501/)
  })
 })
 await scoped(async f=>{
  await t.test('Block admitted before a waiting vote terminally revokes access',async()=>{
   const holder=await held(f,f.reporter,`select public.block_conversation_person(${q(f.pair.conversation)},true,${key()});`)
   const denial=assert.rejects(safetyCall(f,f.target,`select public.set_conversation_decision(${q(f.pair.conversation)},'keep',0,${key()});`),/42501/)
   await holder.done;await denial
   assert.equal(await owner(`select state from private.conversations where id=${q(f.pair.conversation)};`),'closed')
  })
 })
 await scoped(async f=>{
  for(const u of [f.reporter,f.target])await safetyCall(f,u,`select public.set_conversation_decision(${q(f.pair.conversation)},'keep',0,${key()});`)
  const next=await owner(`select (round_date+1)::text from private.matching_rounds where id=${q(f.round)};`)
  await setOperationalTime(f,'20:00',{date:next})
  await owner(`select private.operational_finalize(${q(f.round)});`)
  assert.equal(await owner(`select state from private.connections where conversation_id=${q(f.pair.conversation)};`),'active')
  const {sanction}=await safetyDecision(f,'7d')
  await t.test('next-round eligibility excludes the suspended member without changing prior fairness outcomes',async()=>{
   const next=await nextOperationalDay(f);await setOperationalTime(next,'20:00')
   const prepared=await prepareOperational(next.round)
   assert.equal(prepared.data.candidates.some(c=>c.id===f.target),false)
   assert.equal(await owner(`select count(*) from private.published_assignments where ${q(f.target)}::uuid in(user_low,user_high);`),'1')
  })
  await t.test('temporary hold preserves an existing Connection, original conversation identity and private votes',async()=>{
   assert.equal(await owner(`select state from private.connections where conversation_id=${q(f.pair.conversation)};`),'active')
   await assert.rejects(safetyCall(f,f.reporter,`select public.get_conversation_summary(${q(f.pair.conversation)});`),/42501/)
   await safetyCall(f,f.target,'select public.revoke_profile_disclosure_enrollment();')
   await safetyCall(f,f.target,`select public.submit_safety_appeal(${q(sanction)},'Please review this synthetic suspension.',${key()});`)
   const appeal=await owner(`select id from private.safety_appeals where sanction_id=${q(sanction)};`)
   await safetyCall(f,f.mods[1],`select public.review_safety_appeal(${q(appeal)},1,'overturn',null,'Synthetic independent evidence warrants overturn.',true,${key()});`)
   const restored=await safetyCall(f,f.reporter,`select public.get_conversation_summary(${q(f.pair.conversation)});`);assert.equal(restored.kind,'connection')
   await assert.rejects(safetyCall(f,f.reporter,`select public.get_conversation_disclosure(${q(f.pair.conversation)});`),/42501/)
  })
  await t.test('End racing Block remains terminal; Unblock and appeal never reopen it',async()=>{
   const results=await Promise.allSettled([
    safetyCall(f,f.target,`select public.end_conversation_connection(${q(f.pair.conversation)},true,${key()});`),
    safetyCall(f,f.reporter,`select public.block_conversation_person(${q(f.pair.conversation)},true,${key()});`),
   ])
   assert.ok(results.some(r=>r.status==='fulfilled'));for(const result of results)if(result.status==='rejected')assert.match(result.reason.message,/42501/)
   assert.equal(await owner(`select state<>'active' from private.connections where conversation_id=${q(f.pair.conversation)};`),'t')
  })
 })
 await scoped(async f=>{
  const report=await claimed(f)
  for(const u of [f.reporter,f.target])await safetyCall(f,u,`select public.set_conversation_decision(${q(f.pair.conversation)},'keep',0,${key()});`)
  const date=await owner(`select (round_date+1)::text from private.matching_rounds where id=${q(f.round)};`)
  await setOperationalTime(f,'20:00',{date})
  await t.test('permanent ban commits before a waiting finalizer: mutual Keep cannot create a live Connection',async()=>{
   const holder=await held(f,f.mods[0],decide(report,'ban'))
   const finalizer=owner(`select private.operational_finalize(${q(f.round)});`)
   await holder.done;await finalizer
   assert.equal(await owner(`select count(*) from private.connections where conversation_id=${q(f.pair.conversation)} and state='active';`),'0')
   assert.equal(await owner(`select state from private.conversations where id=${q(f.pair.conversation)};`),'closed')
  })
 })
 await scoped(async f=>{
  const {sanction}=await safetyDecision(f,'7d')
  await safetyCall(f,f.target,`select public.submit_safety_appeal(${q(sanction)},'Please consider a shorter synthetic duration.',${key()});`)
  const appeal=await owner(`select id from private.safety_appeals where sanction_id=${q(sanction)};`)
  await t.test('appeal reduction is from the original start and cannot extend or clear independent restrictions',async()=>{
   await assert.rejects(safetyCall(f,f.mods[1],`select public.review_safety_appeal(${q(appeal)},1,'reduce','30d','Synthetic independent decision.',true,${key()});`),/22023/)
   await safetyCall(f,f.mods[1],`select public.review_safety_appeal(${q(appeal)},1,'reduce','24h','Synthetic independent decision.',true,${key()});`)
   assert.equal(await owner(`select extract(epoch from expires_at-started_at)=86400 from private.safety_sanctions where id=${q(sanction)};`),'t')
   await owner(safetySql(f,`select private.matching_set_account_state(${q(f.target)},(select revision from private.matching_account_state where user_id=${q(f.target)}),clock_timestamp(),null,false);`))
   await safetyCall(f,f.mods[1],`select public.review_safety_appeal(${q(appeal)},2,'overturn',null,'New critical synthetic evidence requires exceptional reconsideration.',true,${key()},true);`)
   assert.equal(await owner(`select suspended_at is not null from private.matching_account_state where user_id=${q(f.target)};`),'t')
   await assert.rejects(safetyCall(f,f.target,`select public.get_conversation_summary(${q(f.pair.conversation)});`),/42501/)
  })
 })
 await scoped(async f=>{
  await t.test('singleton eligible moderator fallback is recorded and disclosed',async()=>{
   await owner(`update private.safety_moderators set active=false where user_id=${q(f.mods[1])};`)
   const {sanction}=await safetyDecision(f,'24h')
   await safetyCall(f,f.target,`select public.submit_safety_appeal(${q(sanction)},'Please review the synthetic decision.',${key()});`)
   const appeal=await owner(`select id from private.safety_appeals where sanction_id=${q(sanction)};`)
   await safetyCall(f,f.mods[0],`select public.review_safety_appeal(${q(appeal)},1,'uphold',null,'Synthetic single-moderator review.',true,${key()});`)
   const center=await safetyCall(f,f.target,'select public.get_my_safety_center();')
   assert.equal(center.notices.some(n=>n.event==='uphold'&&n.independent_review===false),true)
  })
 })
 for(const date of ['2027-03-27','2027-10-30'])await scoped(async f=>{
  await t.test(`24h suspension across ${date} DST transition remains 86400 seconds`,async()=>{
   await setOperationalTime(f,'20:00',{date})
   const {sanction}=await safetyDecision(f,'24h')
   assert.equal(await owner(`set local time zone 'Europe/Bucharest';select extract(epoch from expires_at-started_at)=86400 and (expires_at at time zone 'Europe/Bucharest')::time<>time '20:00' from private.safety_sanctions where id=${q(sanction)};`),'t')
  })
 })
 if(JSON.stringify(before)!==JSON.stringify(await photoPreservation()))throw Error('strict_protected_preservation_failed')
 assert.equal(await owner('select count(*) from private.matching_shadow_scopes;'),'0')
})
