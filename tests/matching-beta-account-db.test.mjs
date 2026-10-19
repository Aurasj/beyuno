import test from 'node:test'
import assert from 'node:assert/strict'
import {operationalFixture,cleanupOperationalFixture,owner,q,withOperationalHistory} from '../scripts/matching-operational-fixtures.mjs'
import {photoPreservation} from '../scripts/private-photo/fixtures.mjs'

test('new beta account guards and preference defaults remain server enforced',{skip:process.env.RUN_LOCAL_MATCHING_DB_TESTS!=='1',timeout:90000},async t=>{
 const before=await photoPreservation(),f=await operationalFixture(2),u=f.users[0]
 try{
  await owner(`select private.beta_admit_contract(${q(f.round)},${q(u)});`)
  await t.test('unconfirmed accounts cannot automatically participate',async()=>{
   await withOperationalHistory(f,`delete from private.matching_participation where user_id=${q(u)};update auth.users set email_confirmed_at=null where id=${q(u)};select private.beta_auto_participate(${q(u)});`)
   assert.equal(await owner(`select count(*) from private.matching_participation where user_id=${q(u)};`),'0')
  })
  await t.test('database rejects an underage profile before any matching admission',async()=>{
   await assert.rejects(owner(`update public.profiles set birth_date=current_date-interval '17 years' where id=${q(u)};`),/P0001/)
   assert.equal(await owner(`select count(*) from private.matching_participation where user_id=${q(u)};`),'0')
  })
  await t.test('new preference defaults are 18–99 and open; empty genders are rejected',async()=>{
   await withOperationalHistory(f,`delete from public.dating_preferences where user_id=${q(u)};insert into public.dating_preferences(user_id,preferred_genders) values(${q(u)},array['non_binary']);`)
   assert.equal(await owner(`select min_age=18 and max_age=99 and relationship_intention='figuring_out' from public.dating_preferences where user_id=${q(u)};`),'t')
   await assert.rejects(owner(`update public.dating_preferences set preferred_genders='{}' where user_id=${q(u)};`),/23514/)
  })
 }finally{await cleanupOperationalFixture(f)}
 if(JSON.stringify(before)!==JSON.stringify(await photoPreservation()))throw Error('protected_or_fixture_preservation_failed')
})
