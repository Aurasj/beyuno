import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {photoPreservation} from '../scripts/private-photo/fixtures.mjs'
import {psql} from '../scripts/matching-worker-local-db.mjs'
import {prepareOperational,contractSql} from '../scripts/matching-operational.mjs'
import {operationalFixture,cleanupOperationalFixture,setOperationalTime,operationalMembers,withOperationalHistory,auth,owner,q} from '../scripts/matching-operational-fixtures.mjs'
const memberJson=async(u,sql)=>JSON.parse((await owner(auth(u,sql))).split('\n').at(-1))

test('publication waiting at the admission gate until 22:00 is rejected, despite starting before cutoff',{
 skip:process.env.RUN_LOCAL_MATCHING_DB_TESTS!=='1',timeout:30000,
},async()=>{
 const before=await photoPreservation()
 assert.equal(before.protected.users.count,6)
 const f=await operationalFixture(2)
 let holder,publication
 try{
  const p=await prepareOperational(f.round)
  await setOperationalTime(f,'21:59:57',{elapsed:true})
  let signal;const ready=new Promise(r=>{signal=r})
  holder=psql("select private.lifecycle_gate();select 'boundary_gate_ready';select pg_sleep(3.5);",{
   role:null,raw:true,onOutput:s=>{if(s.includes('boundary_gate_ready'))signal()},
  })
  await Promise.race([ready,holder.then(()=>{throw Error('gate_holder_ended_early')})])
  publication=contractSql(p.publish,{raw:true})
  assert.equal((await holder).code,0)
  const rejected=await publication
  assert.match(rejected.stderr,/22023/)
  assert.doesNotMatch(rejected.stderr,/40P01|55P03|57014/)
  assert.equal(await owner(`select count(*) from private.operational_releases where round_id=${q(f.round)};`),'0')
  assert.equal(await owner(`select count(*) from private.daily_matches where round_id=${q(f.round)};`),'0')
 }finally{
  await Promise.allSettled([holder,publication].filter(Boolean))
  await cleanupOperationalFixture(f)
  assert.deepEqual(await photoPreservation(),before,'strict_boundary_test_preservation_failed')
 }
})

test('operational relationships preserve milestone/enrollment and bilateral photo boundaries, including revocation',{
 skip:process.env.RUN_LOCAL_MATCHING_DB_TESTS!=='1',timeout:30000,
},async()=>{
 const before=await photoPreservation(),f=await operationalFixture(2)
 try{
  const p=await prepareOperational(f.round);await contractSql(p.publish)
  const [m]=await operationalMembers(f)
  const photo=u=>memberJson(u,`select public.get_conversation_photo_approval(${q(m.conversation)});`)
  assert.equal((await photo(m.low)).eligible,false)
  for(const u of f.users)await owner(auth(u,Array.from({length:10},()=>`select public.send_message(${q(m.conversation)},'Synthetic boundary message',gen_random_uuid());`).join('')))
  for(const u of f.users){
   assert.equal((await memberJson(u,`select public.get_conversation_reveal_progress(${q(m.conversation)});`)).unlocked_level,4)
   const disclosure=await memberJson(u,`select public.get_conversation_disclosure(${q(m.conversation)});`)
   assert.equal(disclosure.disclosure_enabled,true);assert.equal(disclosure.photo_access,false)
   assert.ok(Object.keys(disclosure.fields).every(k=>['interests','first_name','age','bio'].includes(k)))
   const state=await photo(u);assert.equal(state.eligible,true);assert.equal(state.access,false)
   await owner(auth(u,`select public.set_conversation_photo_approval(${q(m.conversation)},true,${state.revision},gen_random_uuid(),${q(state.version)});`))
  }
  assert.equal((await photo(m.low)).access,true)
  await withOperationalHistory(f,auth(m.high,'select public.revoke_profile_disclosure_enrollment();'))
  await assert.rejects(memberJson(m.low,`select public.get_conversation_disclosure(${q(m.conversation)});`),/42501/)
  assert.equal((await photo(m.low)).access,false)
  assert.equal((await memberJson(m.low,`select public.get_conversation_summary(${q(m.conversation)});`)).kind,'temporary')
  const revision=await owner(`select revision from private.matching_participation where user_id=${q(m.low)};`)
  await withOperationalHistory(f,auth(m.low,`select public.block_matching_user(${q(m.high)},${revision},gen_random_uuid());`))
  await assert.rejects(photo(m.high),/42501/)
  await assert.rejects(memberJson(m.high,`select public.get_conversation_summary(${q(m.conversation)});`),/42501/)
 }finally{
  await cleanupOperationalFixture(f)
  assert.deepEqual(await photoPreservation(),before,'strict_downstream_preservation_failed')
 }
})

test('a disconnected worker rolls back its uncommitted proposal; a fenced successor recovers',{
 skip:process.env.RUN_LOCAL_MATCHING_DB_TESTS!=='1',timeout:30000,
},async()=>{
 const before=await photoPreservation(),f=await operationalFixture(2)
 let pending
 try{
  await assert.rejects(prepareOperational(f.round,{afterSolve:async({worker,request,claim,result})=>{
   const application='phase40-proposal-crash-'+randomUUID()
   let signal;const ready=new Promise(r=>{signal=r})
   pending=contractSql(`set application_name=${q(application)};
    select private.operational_store(${q(f.round)},${q(worker)},${claim.generation},${claim.fence},${q(request)},${q(JSON.stringify(result))}::jsonb);
    select 'crash_ready:'||pg_backend_pid();select pg_sleep(5);`,{
    raw:true,onOutput:s=>{const found=/crash_ready:(\d+)/.exec(s);if(found)signal(Number(found[1]))},
   })
   const pid=await Promise.race([ready,pending.then(()=>{throw Error('crash_holder_ended_early')})])
   assert.equal(await owner(`select state='leased' and result is null from private.operational_rounds where round_id=${q(f.round)};`),'t')
   assert.equal(await owner(`select pg_terminate_backend(${pid}) from pg_stat_activity where pid=${pid} and application_name=${q(application)};`),'t')
   assert.notEqual((await pending).code,0)
   throw Error('intentional_synthetic_worker_disconnect')
  }}),/intentional_synthetic_worker_disconnect/)
  assert.equal(await owner(`select state='leased' and result is null from private.operational_rounds where round_id=${q(f.round)};`),'t')
  await owner(`update private.operational_rounds set lease_until=clock_timestamp()-interval '1 second' where round_id=${q(f.round)};`)
  const recovered=await prepareOperational(f.round)
  assert.ok(recovered.fence>1)
  assert.equal(JSON.parse(await contractSql(recovered.publish)).pair_count,1)
 }finally{
  if(pending)await pending
  await cleanupOperationalFixture(f)
  assert.deepEqual(await photoPreservation(),before,'strict_disconnect_test_preservation_failed')
 }
})
