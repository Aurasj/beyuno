import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {safetyFixture,cleanupSafetyFixture,safetyCall,safetySql,safetyDecision,owner,q} from '../scripts/safety-fixtures.mjs'
import {photoPreservation} from '../scripts/private-photo/fixtures.mjs'
import {setOperationalTime,fixtureLogin} from '../scripts/matching-operational-fixtures.mjs'
const enabled=process.env.RUN_SAFETY_DB==='1'
const key=()=>q(randomUUID())
const center=(f,u,options)=>safetyCall(f,u,'select public.get_my_safety_center();',options)
const deny=(f,u,sql,code='42501',options)=>assert.rejects(safetyCall(f,u,sql,options),new RegExp(code))
const summary=(f,u)=>safetyCall(f,u,`select public.get_conversation_summary(${q(f.pair.conversation)});`)
async function scoped(fn){const f=await safetyFixture();try{await fn(f)}finally{await cleanupSafetyFixture(f)}}
test('Phase 5 local safety integration',{skip:!enabled,timeout:360000},async t=>{
 const before=await photoPreservation();assert.equal(before.protected.users.count,6)
 await t.test('private RLS, helper grants and anonymous RPC denial',async()=>{
  assert.equal(await owner("select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='private' and c.relname like 'safety_%' and c.relkind='r' and (not c.relrowsecurity or has_table_privilege('authenticated',c.oid,'select,insert,update,delete') or has_table_privilege('anon',c.oid,'select,insert,update,delete'));"),'0')
  assert.equal(await owner("select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname like 'safety_%' and (has_function_privilege('authenticated',p.oid,'execute') or has_function_privilege('anon',p.oid,'execute'));"),'0')
  await assert.rejects(owner('set local role anon;select public.get_my_safety_center();'),/42501/)
 })
 await scoped(async f=>{
  const cid=q(f.pair.conversation)
  await t.test('report with no messages, neutral receipt; no sanction, Block or closure',async()=>{
   assert.equal(await owner(`select count(*) from private.messages where conversation_id=${cid};`),'0')
   const request=key(),sql=`select public.submit_safety_report(${cid},'harassment','',${request});`
   assert.deepEqual(await safetyCall(f,f.reporter,sql),{received:true});assert.deepEqual(await safetyCall(f,f.reporter,sql),{received:true})
   assert.equal((await center(f,f.target)).restricted,false);await summary(f,f.target)
   assert.equal(await owner(`select count(*) from private.user_blocks where blocker_id=${q(f.reporter)};`),'0')
  })
  await t.test('duplicate reports coalesce without receipt flooding; new reasons remain available',async()=>{
   for(let i=0;i<3;i++)await safetyCall(f,f.reporter,`select public.submit_safety_report(${cid},'harassment','Same concern',${key()});`)
   assert.equal(await owner(`select count(*) from private.safety_reports where reporter_id=${q(f.reporter)};`),'1')
   assert.equal(await owner(`select count(*) from private.safety_receipts where actor_id=${q(f.reporter)};`),'1')
   await safetyCall(f,f.reporter,`select public.submit_safety_report(${cid},'privacy','A separate concern',${key()});`)
   assert.equal(await owner(`select count(*) from private.safety_reports where reporter_id=${q(f.reporter)};`),'2')
  })
  await t.test('invalid reasons, oversized descriptions, nonmember and unreleased identifiers rejected',async()=>{
   await deny(f,f.reporter,`select public.submit_safety_report(${cid},'unknown','',${key()});`,'22023')
   await deny(f,f.reporter,`select public.submit_safety_report(${cid},'fraud',repeat('x',2001),${key()});`,'22023')
   await deny(f,f.mods[0],`select public.submit_safety_report(${cid},'other','',${key()});`)
   await deny(f,f.reporter,`select public.submit_safety_report(${key()},'other','',${key()});`)
  })
  await t.test('no frontend metadata privilege, reporter cannot inspect queue, evidence or audit',async()=>{
   await deny(f,f.reporter,'select public.get_moderation_queue();')
   await deny(f,f.reporter,'select * from private.safety_reports;')
   await deny(f,f.reporter,`select private.safety_grant_moderator(${q(f.reporter)},true);`)
  })
  const report=await owner(`select id from private.safety_reports where reporter_id=${q(f.reporter)} and reason='harassment';`)
  await t.test('moderator claim uses revisions and justified, bounded, audited context',async()=>{
   await deny(f,f.mods[0],`select public.get_moderation_context(${q(report)},'Investigating the described report.');`)
   await safetyCall(f,f.mods[0],`select public.claim_moderation_report(${q(report)},1,${key()});`)
   await deny(f,f.mods[1],`select public.claim_moderation_report(${q(report)},1,${key()});`,'40001')
   await deny(f,f.mods[0],`select public.get_moderation_context(${q(report)},'short');`,'22023')
   await safetyCall(f,f.reporter,`select public.send_message(${cid},'Synthetic context for human review.',${key()});`)
   const context=await safetyCall(f,f.mods[0],`select public.get_moderation_context(${q(report)},'Investigating the described report.');`)
   assert.equal(context.messages.length,1);assert.deepEqual(Object.keys(context.messages[0]).sort(),['body','created_at','id','sequence','speaker'])
   assert.equal(await owner(`select count(*) from private.safety_audit where report_id=${q(report)} and action='context' and evidence_count=1 and char_length(note)>=20;`),'1')
   await assert.rejects(owner(`update private.safety_audit set note='' where report_id=${q(report)};`),/42501/)
   await assert.rejects(owner(`delete from private.safety_audit where report_id=${q(report)};`),/42501/)
  })
  await t.test('manual confirmation required; no-action decision has no restriction and is durably audited',async()=>{
   await deny(f,f.mods[0],`select public.decide_moderation_report(${q(report)},2,'24h','Synthetic reviewed evidence.',false,${key()});`,'22023')
   await safetyCall(f,f.mods[0],`select public.decide_moderation_report(${q(report)},2,'no_action','Synthetic reviewed evidence.',true,${key()});`)
   assert.equal((await center(f,f.target)).restricted,false)
   assert.equal(await owner(`select decision from private.safety_audit where report_id=${q(report)} and action='decision';`),'no_action')
  })
 })
 for(const [kind,seconds] of [['24h',86400],['7d',604800],['30d',2592000]])await scoped(async f=>{
  let sanction
  await t.test(`${kind} is an exact elapsed duration, denies messages, votes, disclosure, owner and peer photos`,async()=>{
   ;({sanction}=await safetyDecision(f,kind))
   assert.equal(await owner(`select extract(epoch from expires_at-started_at)=${seconds} from private.safety_sanctions where id=${q(sanction)};`),'t')
   assert.equal((await center(f,f.target)).restricted,true)
   await deny(f,f.target,`select public.send_message(${q(f.pair.conversation)},'Blocked by moderation.',${key()});`)
   await deny(f,f.reporter,`select public.get_conversation_disclosure(${q(f.pair.conversation)});`)
   await deny(f,f.target,`select public.set_conversation_decision(${q(f.pair.conversation)},'keep',0,${key()});`)
   await assert.rejects(owner(safetySql(f,`select private.photo_authorize(${q(f.target)});`)),/42501/)
   await deny(f,f.reporter,`select public.get_conversation_photo_approval(${q(f.pair.conversation)});`)
   assert.equal(await owner(`select (private.matching_current_facts(${q(f.target)})->>'restricted')::boolean;`),'t')
   const notices=(await center(f,f.target)).notices;assert.equal(notices[0].kind,kind)
   assert.deepEqual(Object.keys(notices[0]).sort(),['created_at','event','expires_at','id','independent_review','kind'])
  })
  await t.test(`${kind} expires at the boundary; Pause remains Pause; old conversations do not gain time`,async()=>{
   const end=await owner(`select to_char(expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS')||'Z' from private.safety_sanctions where id=${q(sanction)};`)
   const revision=await owner(`select revision from private.matching_participation where user_id=${q(f.target)};`)
   await safetyCall(f,f.target,`select public.pause_matching(${revision},${key()});`)
   assert.equal((await center(f,f.target,{time:end})).restricted,false)
   assert.equal(await owner(`select not enabled from private.matching_participation where user_id=${q(f.target)};`),'t')
   assert.equal(await owner(`select state from private.safety_sanctions where id=${q(sanction)};`),'expired')
   await setOperationalTime(f,'20:00',{date:end.slice(0,10)})
   await assert.rejects(summary(f,f.target),/42501/)
  })
  await t.test(`${kind} expired sanctions still permit one ordinary appeal and uphold cannot reapply them`,async()=>{
   const request=key();const sql=`select public.submit_safety_appeal(${q(sanction)},'Please review this synthetic decision.',${request});`
   const end=await owner(`select to_char(expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS')||'Z' from private.safety_sanctions where id=${q(sanction)};`)
   await safetyCall(f,f.target,sql,{time:end});await safetyCall(f,f.target,sql,{time:end})
   await deny(f,f.target,`select public.submit_safety_appeal(${q(sanction)},'Another appeal.',${key()});`,'PT409',{time:end})
   const appeal=await owner(`select id from private.safety_appeals where sanction_id=${q(sanction)};`)
   await deny(f,f.mods[0],`select public.review_safety_appeal(${q(appeal)},1,'uphold',null,'Synthetic independent review.',true,${key()});`,'42501',{time:end})
   await safetyCall(f,f.mods[1],`select public.review_safety_appeal(${q(appeal)},1,'uphold',null,'Synthetic independent review.',true,${key()});`,{time:end})
   assert.equal(await owner(`select state='expired' from private.safety_sanctions where id=${q(sanction)};`),'t')
  })
 })
 await scoped(async f=>{
  const {sanction}=await safetyDecision(f,'ban')
  await t.test('permanent ban terminally closes and still allows a private self appeal',async()=>{
   assert.equal((await center(f,f.target)).restricted,true)
   assert.equal(await owner(`select state from private.conversations where id=${q(f.pair.conversation)};`),'closed')
   await safetyCall(f,f.target,`select public.submit_safety_appeal(${q(sanction)},'Please reconsider the synthetic evidence.',${key()});`)
   await deny(f,f.reporter,`select public.submit_safety_appeal(${q(sanction)},'Not my sanction.',${key()});`)
  })
  const appeal=await owner(`select id from private.safety_appeals where sanction_id=${q(sanction)};`)
  await t.test('overturn clears only this sanction; no terminal relationship is resurrected',async()=>{
   await safetyCall(f,f.mods[1],`select public.review_safety_appeal(${q(appeal)},1,'overturn',null,'Reviewed synthetic evidence independently.',true,${key()});`)
   assert.equal((await center(f,f.target)).restricted,false)
   await assert.rejects(summary(f,f.target),/42501/)
   assert.equal(await owner(`select state from private.safety_sanctions where id=${q(sanction)};`),'overturned')
  })
  await t.test('exceptional reconsideration is separately privileged, audited and never reactivates overturned sanctions',async()=>{
   await owner(`update private.safety_moderators set can_reconsider=false where user_id=${q(f.mods[0])};`)
   await deny(f,f.mods[0],`select public.review_safety_appeal(${q(appeal)},2,'uphold',null,'New critical synthetic evidence requires reconsideration of this case.',true,${key()},true);`)
   await safetyCall(f,f.mods[1],`select public.review_safety_appeal(${q(appeal)},2,'reduce','24h','New critical synthetic evidence requires reconsideration of this case.',true,${key()},true);`)
   assert.equal(await owner(`select state from private.safety_sanctions where id=${q(sanction)};`),'overturned')
   assert.equal(await owner(`select count(*) from private.safety_audit where action='reconsider' and decision='reduce';`),'1')
  })
 })
 await scoped(async f=>{
  await t.test('Block separate from Report; historical reporting works without restoring conversation access',async()=>{
   const request=key(),sql=`select public.block_conversation_person(${q(f.pair.conversation)},true,${request});`
   await safetyCall(f,f.reporter,sql);await safetyCall(f,f.reporter,sql)
   assert.equal(await owner(`select count(*) from private.safety_reports where reporter_id=${q(f.reporter)};`),'0')
   await assert.rejects(summary(f,f.target),/42501/)
   await safetyCall(f,f.reporter,`select public.submit_safety_report(${q(f.pair.conversation)},'other','',${key()});`)
   const rev=await owner(`select revision from private.matching_participation where user_id=${q(f.reporter)};`)
   await safetyCall(f,f.reporter,`select public.unblock_matching_user(${q(f.target)},${rev},${key()});`)
   await assert.rejects(summary(f,f.target),/42501/)
  })
 })
 await scoped(async f=>{
  await t.test('a suspended user can still Pause and Block, but cannot freshly Start/Resume',async()=>{
   await safetyDecision(f,'24h')
   const rev=await owner(`select revision from private.matching_participation where user_id=${q(f.target)};`)
   await deny(f,f.target,`select public.resume_matching(${rev},${key()});`)
   await deny(f,f.target,`select public.start_matching(${rev},${key()},'second-chances-v1');`)
   await safetyCall(f,f.target,`select public.block_conversation_person(${q(f.pair.conversation)},true,${key()});`)
   assert.equal(await owner(`select state from private.conversations where id=${q(f.pair.conversation)};`),'closed')
   const nextRev=await owner(`select revision from private.matching_participation where user_id=${q(f.target)};`)
   await safetyCall(f,f.target,`select public.pause_matching(${nextRev},${key()});`)
   assert.equal(await owner(`select not enabled from private.matching_participation where user_id=${q(f.target)};`),'t')
  })
 })
 await scoped(async f=>{
  await t.test('authenticated HTTP contract uses only fresh synthetic identity and denies nonmoderators',async()=>{
   const client=await fixtureLogin(f,f.reporter)
   try{
    const r=await client.rpc('submit_safety_report',{p_conversation:f.pair.conversation,p_reason:'other',p_description:'',p_request_id:randomUUID()});assert.equal(r.error,null);assert.deepEqual(r.data,{received:true})
    const denied=await client.rpc('get_moderation_queue');assert.equal(denied.error?.code,'42501')
    const self=await client.rpc('get_my_safety_center',{p_cursor:null});assert.equal(self.error,null);assert.equal(self.data.next_cursor,null)
    const mod=await fixtureLogin(f,f.mods[0])
    try{
     const queue=await mod.rpc('get_moderation_queue',{p_cursor:null});assert.equal(queue.error,null);assert.equal(queue.data.reports.length,1)
     const report=queue.data.reports[0]
     const claimed=await mod.rpc('claim_moderation_report',{p_report:report.id,p_expected_revision:report.revision,p_request_id:randomUUID()});assert.equal(claimed.error,null)
     const context=await mod.rpc('get_moderation_context',{p_report:report.id,p_justification:'Reviewing the synthetic report context.',p_cursor:null});assert.equal(context.error,null);assert.equal(context.data.messages.length,0)
    }finally{await mod.auth.signOut()}
   }finally{await client.auth.signOut()}
  })
 })
 assert.equal(await owner('select count(*) from private.matching_shadow_scopes;'),'0')
 assert.equal(await owner('select production_enabled from private.operational_boundary;'),'f')
 if(JSON.stringify(await photoPreservation())!==JSON.stringify(before))throw Error('strict_protected_preservation_failed')
 await t.test('exact synthetic cleanup, strict full protected equality and disabled publication',()=>assert.ok(true))
})
