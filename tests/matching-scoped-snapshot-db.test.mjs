import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createFixture,cleanupFixture} from '../scripts/matching-worker-fixtures.mjs'
import {owner,q,clockSql,freeze} from '../scripts/matching-synthetic-publication-fixtures.mjs'
import {photoPreservation} from '../scripts/private-photo/fixtures.mjs'

test('registered shadow preparation touches only fresh registered synthetic accounts',{skip:process.env.RUN_LOCAL_MATCHING_DB_TESTS!=='1',timeout:90000},async t=>{
 const before=await photoPreservation(),f=await createFixture(2,{provisional:true})
 try{
  await t.test('unknown scopes and browser/service/worker roles are denied',async()=>{
   await assert.rejects(owner(`select private.matching_prepare_registered_shadow(${q(randomUUID())},1);`),/42501/)
   for(const role of ['anon','authenticated','service_role','matching_shadow_worker','matching_contract_worker'])await assert.rejects(owner(`set local role ${role};select private.matching_prepare_registered_shadow(${q(f.round)},1);`),/42501/)
  })
  await t.test('bad provenance cannot acquire an input snapshot',async()=>{
   await assert.rejects(owner(`select private.lifecycle_gate();update private.matching_shadow_scopes set fixture_started_at=clock_timestamp()+interval '1 hour' where round_id=${q(f.round)};select private.matching_prepare_registered_shadow(${q(f.round)},1);`),/42501/)
   assert.equal(await owner(`select count(*) from private.matching_round_participants where round_id=${q(f.round)};`),'0')
  })
  await t.test('only the complete two-account registered cohort is snapshotted',async()=>{
   await freeze(f)
   assert.equal(await owner(`select count(*)=2 and bool_and(p.user_id=any(s.fixture_users)) from private.matching_round_participants p join private.matching_shadow_scopes s on s.round_id=p.round_id where p.round_id=${q(f.round)};`),'t')
  })
  await t.test('retries are stable and obsolete generations fail closed',async()=>{
   const call=clockSql(f,'19:55',`select private.matching_prepare_registered_shadow(${q(f.round)},1);`)
   assert.equal(await owner(call),await owner(call))
   await assert.rejects(owner(clockSql(f,'19:55',`select private.matching_prepare_registered_shadow(${q(f.round)},2);`)),/40001/)
  })
 }finally{await cleanupFixture(f.round)}
 if(JSON.stringify(before)!==JSON.stringify(await photoPreservation()))throw Error('protected_or_fixture_preservation_failed')
})
