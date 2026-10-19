import test from 'node:test'
import assert from 'node:assert/strict'
import {operationalFixture,cleanupOperationalFixture,owner,q,auth} from '../scripts/matching-operational-fixtures.mjs'
import {prepareOperational,publishOperational} from '../scripts/matching-operational.mjs'
import {photoPreservation} from '../scripts/private-photo/fixtures.mjs'
test('missing control rows fail closed without revoking committed conversation authority',{skip:process.env.RUN_LOCAL_MATCHING_DB_TESTS!=='1',timeout:90000},async t=>{
 const before=await photoPreservation(),f=await operationalFixture()
 try{
  await publishOperational(await prepareOperational(f.round))
  const cid=await owner(`select conversation_id from private.daily_matches where ${q(f.users[0])} in(user_low,user_high) and round_id=${q(f.round)};`)
  for(const table of ['beta_environment','operational_boundary'])await t.test(`missing ${table} blocks new scheduler/signup/status operations`,async()=>{
   // Exact singleton fault injection is never committed. Other sessions see the
   // original row, and the global gate serializes matching until rollback.
   const result=await owner(`select private.lifecycle_gate();delete from private.${table} where singleton;
    select private.matching_automation_tick(null)->>'status';
    select private.check_signup_age('{}')->'error'->>'http_code';
    ${auth(f.users[0],`select public.get_conversation_summary(${q(cid)})->>'kind';`)}rollback;`)
   const lines=result.split('\n');assert.equal(lines.includes('disabled'),true);assert.equal(lines.includes('503'),true);assert.equal(lines.at(-1),'temporary')
   await assert.rejects(owner(`select private.lifecycle_gate();delete from private.${table} where singleton;${auth(f.users[0],'select public.get_my_daily_matching();')}`),/42501/)
   assert.equal(await owner(`select count(*) from private.${table} where singleton;`),'1')
  })
 }finally{await cleanupOperationalFixture(f)}
 if(JSON.stringify(before)!==JSON.stringify(await photoPreservation()))throw Error('protected_preservation_failed')
})
