import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {safetyFixture,cleanupSafetyFixture,safetyCall,safetySql,owner,q} from '../scripts/safety-fixtures.mjs'
import {photoPreservation} from '../scripts/private-photo/fixtures.mjs'
const key=()=>q(randomUUID())
test('trusted safety staff operations, history and cleanup boundaries',{skip:process.env.RUN_SAFETY_DB!=='1',timeout:120000},async t=>{
 const before=await photoPreservation(),f=await safetyFixture()
 try{
  await safetyCall(f,f.reporter,`select public.submit_safety_report(${q(f.pair.conversation)},'other','',${key()});`)
  const report=await owner(`select id from private.safety_reports where reporter_id=${q(f.reporter)};`)
  await safetyCall(f,f.mods[0],`select public.claim_moderation_report(${q(report)},1,${key()});`)
  await t.test('owner-only offboarding is audited, immediately denies queue/context, and safely reassigns a stranded case',async()=>{
   await assert.rejects(safetyCall(f,f.mods[1],`select private.safety_revoke_moderator(${q(f.mods[0])},'Synthetic offboarding justification.');`),/42501/)
   await owner(`select private.safety_revoke_moderator(${q(f.mods[0])},'Synthetic offboarding justification.');`)
   await assert.rejects(safetyCall(f,f.mods[0],'select public.get_moderation_queue();'),/42501/)
   await assert.rejects(safetyCall(f,f.mods[0],`select public.get_moderation_context(${q(report)},'Synthetic evidence review after offboarding.');`),/42501/)
   await owner(`select private.safety_reassign_report(${q(report)},${q(f.mods[1])},2,'Reassigning a synthetic abandoned case.');`)
   await safetyCall(f,f.mods[1],`select public.decide_moderation_report(${q(report)},3,'no_action','Reviewed the synthetic evidence.',true,${key()});`)
   await assert.rejects(safetyCall(f,f.mods[1],`select public.get_moderation_context(${q(report)},'A resolved case is not an ongoing access grant.');`),/42501/)
   assert.equal(await owner(`select count(*) from private.safety_audit where report_id=${q(report)} and action='reassign';`),'1')
  })
  await t.test('being a moderator never permits reviewing a case about oneself',async()=>{
   await owner(`select private.safety_grant_moderator(${q(f.reporter)});`)
   await assert.rejects(safetyCall(f,f.reporter,`select public.get_moderation_context(${q(report)},'Synthetic self-review is not permitted.');`),/42501/)
  })
  await t.test('self sanction keyset history includes older decisions; unknown/cross-user cursors fail closed (rollback)',async()=>{
   // These invented cases exist ONLY in this rolled-back NEW synthetic cohort.
   const sql=`do $fixture$ declare i integer;rid uuid;v jsonb;older jsonb;begin
    for i in 1..51 loop
     insert into private.safety_reports(reporter_id,target_id,conversation_id,reason,description,status,resolved_at)
     values(${q(f.reporter)},${q(f.target)},${q(f.pair.conversation)},'other','','resolved',private.safety_now()) returning id into rid;
     insert into private.safety_sanctions(report_id,user_id,moderator_id,kind,started_at,expires_at,state)
     values(rid,${q(f.target)},${q(f.mods[1])},'24h',private.safety_now()-interval '2 days',private.safety_now()-interval '1 day','expired');
    end loop;
    perform set_config('request.jwt.claims',jsonb_build_object('sub',${q(f.target)},'role','authenticated')::text,true);execute 'set local role authenticated';
    v:=public.get_my_safety_center();older:=public.get_my_safety_center((v->>'next_cursor')::uuid);
    if jsonb_array_length(v->'sanctions')<>50 or jsonb_array_length(older->'sanctions')<>1 or older->>'next_cursor' is not null then raise exception using errcode='P0001';end if;
    execute 'reset role';
   end $fixture$;`
   await owner(safetySql(f,sql)+'rollback;')
   await assert.rejects(safetyCall(f,f.reporter,`select public.get_my_safety_center(${key()});`),/42501/)
   assert.equal(await owner(`select count(*) from private.safety_sanctions where user_id=${q(f.target)};`),'0')
  })
  await t.test('mixed cohort moderation ownership cannot be cleaned (rollback)',async()=>{
   const g=await safetyFixture()
   try{
    await assert.rejects(owner(`update private.safety_reports set assigned_to=${q(g.mods[0])} where id=${q(report)};select private.safety_cleanup_fixture(${q(f.round)});`),/42501/)
    assert.equal(await owner(`select count(*) from private.safety_reports where id=${q(report)};`),'1')
   }finally{await cleanupSafetyFixture(g)}
  })
 }finally{await cleanupSafetyFixture(f)}
 if(JSON.stringify(before)!==JSON.stringify(await photoPreservation()))throw Error('strict_protected_preservation_failed')
})
