import test from 'node:test'
import assert from 'node:assert/strict'
import {operationalFixture,cleanupOperationalFixture,setOperationalTime,withOperationalHistory,owner,q,auth} from '../scripts/matching-operational-fixtures.mjs'
import {contractSql,prepareOperational,publishOperational} from '../scripts/matching-operational.mjs'
import {photoPreservation} from '../scripts/private-photo/fixtures.mjs'
test('canonical consent integration and atomic immutable-consent cleanup',{skip:process.env.RUN_LOCAL_MATCHING_DB_TESTS!=='1',timeout:90000},async t=>{
 const before=await photoPreservation()
 await t.test('existing authenticated round consent is preserved; withdrawal invalidates an unpublished whole generation',async()=>{
  const f=await operationalFixture()
  try{
   await setOperationalTime(f,'19:50')
   await withOperationalHistory(f,auth(f.users[0],`select public.set_matching_round_consent(${q(f.date)},0,true,null,null,true);`))
   await setOperationalTime(f,'20:00');const prepared=await prepareOperational(f.round)
   await withOperationalHistory(f,auth(f.users[0],`select public.set_matching_round_consent(${q(f.date)},1,false,null,null,false);`))
   assert.equal((await publishOperational(prepared)).status,'recompute')
   assert.equal(await owner(`select count(*) from private.operational_releases where round_id=${q(f.round)};`),'0')
   // Cleanup must cascade exact-owned immutable consent through Auth deletion;
   // it must not disable the matching_consents_immutable trigger.
  }finally{await cleanupOperationalFixture(f)}
 })
 await t.test('committed receipt replay stays exact after the admission deadline; core execution stays private',async()=>{
  const f=await operationalFixture()
  try{
   const prepared=await prepareOperational(f.round),receipt=await publishOperational(prepared)
   await setOperationalTime(f,'22:01')
   assert.equal(JSON.stringify(await publishOperational(prepared))===JSON.stringify(receipt),true)
   await assert.rejects(contractSql(prepared.publish.replace('private.operational_publish(','private.operational_publish_core(')),/42501/)
   assert.equal(await owner(`select count(*) from private.operational_releases where round_id=${q(f.round)};`),'1')
  }finally{await cleanupOperationalFixture(f)}
 })
 await t.test('disabled ordinary tick cannot adopt or relabel a registered synthetic round',async()=>{
  const f=await operationalFixture()
  try{
   assert.deepEqual(JSON.parse(await contractSql('select private.matching_automation_tick(null);')),{status:'disabled'})
   assert.equal(await owner(`select mode from private.operational_rounds where round_id=${q(f.round)};`),'contract_test')
  }finally{await cleanupOperationalFixture(f)}
 })
 await t.test('private adoption and original consent helper cannot bypass the public boundary',async()=>{
  assert.equal(await owner("select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname in('beta_original_round_consent','beta_attach_canonical_round','beta_recovery_tick_core') and (has_function_privilege('authenticated',p.oid,'execute') or has_function_privilege('anon',p.oid,'execute') or has_function_privilege('service_role',p.oid,'execute'));"),'0')
  assert.equal(await owner("select tgenabled from pg_trigger where tgname='matching_consents_immutable';"),'O')
 })
 if(JSON.stringify(before)!==JSON.stringify(await photoPreservation()))throw Error('protected_preservation_failed')
})
