import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {operationalFixture,cleanupOperationalFixture,owner,q,auth,withOperationalHistory,setOperationalTime,fixtureLogin} from '../scripts/matching-operational-fixtures.mjs'
import {prepareOperational,publishOperational} from '../scripts/matching-operational.mjs'
import {photoPreservation} from '../scripts/private-photo/fixtures.mjs'
const enabled=process.env.RUN_LOCAL_MATCHING_DB_TESTS==='1'
test('Phase 4.1 safe eligibility integration',{skip:!enabled,timeout:180000},async t=>{
 const before=await photoPreservation();assert.equal(before.protected.users.count,6)
 async function scoped(work){const f=await operationalFixture();try{await work(f)}finally{await cleanupOperationalFixture(f)}}
 await t.test('clean initialization refuses this nonempty local environment; production stays sealed',async()=>{
  await assert.rejects(owner('select private.beta_initialize_clean();'),/42501/)
  assert.equal(await owner('select clean_initialized from private.beta_environment;'),'f')
  assert.equal(await owner('select production_enabled from private.operational_boundary;'),'f')
 })
 await t.test('new setup auto-participates only within trusted admission; Pause is never auto-resumed',()=>scoped(async f=>{
  const u=f.users[0];await setOperationalTime(f,'19:50')
  await withOperationalHistory(f,`delete from private.matching_participation where user_id=${q(u)};select private.beta_admit_contract(${q(f.round)},${q(u)});`)
  assert.equal(await owner(`select enabled from private.matching_participation where user_id=${q(u)};`),'t')
  await withOperationalHistory(f,`update private.matching_participation set enabled=false where user_id=${q(u)};select private.beta_auto_participate(${q(u)});`)
  assert.equal(await owner(`select enabled from private.matching_participation where user_id=${q(u)};`),'f')
  await withOperationalHistory(f,`delete from private.matching_participation where user_id=${q(u)};update public.profiles set onboarding_completed_at=null where id=${q(u)};select private.beta_auto_participate(${q(u)});`)
  assert.equal(await owner(`select count(*) from private.matching_participation where user_id=${q(u)};`),'0')
 }))
 await t.test('19:55 is exclusive and uses Bucharest local dates across DST',async()=>{
  assert.equal(await owner("select private.matching_next_round('2026-10-24 19:54:59 Europe/Bucharest')='2026-10-24'::date and private.matching_next_round('2026-10-24 19:55 Europe/Bucharest')='2026-10-25'::date and private.matching_next_round('2026-03-28 19:55 Europe/Bucharest')='2026-03-29'::date;"),'t')
 })
 await t.test('an admitted account without preferences sees setup, not an intentional Pause',()=>scoped(async f=>{
  const u=f.users[0];await setOperationalTime(f,'19:50')
  await withOperationalHistory(f,`delete from private.matching_participation where user_id=${q(u)};delete from public.dating_preferences where user_id=${q(u)};select private.beta_admit_contract(${q(f.round)},${q(u)});`)
  const result=JSON.parse((await owner(auth(u,'select public.get_my_daily_matching();'))).split('\n').at(-1))
  assert.equal(result.state,'setup');assert.equal(result.enabled,false);assert.equal(result.conversation_id,null)
 }))
 for(const restriction of ['suspended_at','deleting_at','safety_excluded'])await t.test(`automatic participation fails closed for ${restriction}`,()=>scoped(async f=>{
  const u=f.users[0];await setOperationalTime(f,'19:50')
  await withOperationalHistory(f,`delete from private.matching_participation where user_id=${q(u)};update private.matching_account_state set ${restriction}=${restriction==='safety_excluded'?'true':'clock_timestamp()'} where user_id=${q(u)};select private.beta_admit_contract(${q(f.round)},${q(u)});`)
  assert.equal(await owner(`select count(*) from private.matching_participation where user_id=${q(u)};`),'0')
 }))
 await t.test('automatic participation still requires authoritative safety state',()=>scoped(async f=>{
  const u=f.users[0];await setOperationalTime(f,'19:50')
  await withOperationalHistory(f,`delete from private.matching_participation where user_id=${q(u)};delete from private.matching_account_state where user_id=${q(u)};select private.beta_admit_contract(${q(f.round)},${q(u)});`)
  assert.equal(await owner(`select count(*) from private.matching_participation where user_id=${q(u)};`),'0')
 }))
 await t.test('a noncontiguous input chain fails the entire freeze instead of inventing history',()=>scoped(async f=>{
  await owner(`select private.lifecycle_gate();insert into private.matching_input_versions(user_id,version,admitted_at,facts)
   select user_id,version+2,admitted_at,facts from private.matching_input_versions where user_id=${q(f.users[0])} order by version desc limit 1;
   update private.matching_input_heads set version=version+2 where user_id=${q(f.users[0])};`)
  await assert.rejects(prepareOperational(f.round),/22023/)
  assert.equal(await owner(`select count(*) from private.operational_inputs where round_id=${q(f.round)};`),'0')
 }))
 await t.test('export revalidation detects corrupted heads even after a valid proposal was prepared',()=>scoped(async f=>{
  const prepared=await prepareOperational(f.round)
  await owner(`select private.lifecycle_gate();update private.matching_input_heads set version=version+1 where user_id=${q(f.users[0])};`)
  await assert.rejects(publishOperational(prepared),/22023/)
  assert.equal(await owner(`select count(*) from private.operational_releases where round_id=${q(f.round)};`),'0')
 }))
 await t.test('Today is delayed before completion, unmatched only after a terminal receipt; navigation is member-only',()=>scoped(async f=>{
  for(const u of f.users)await owner(`select private.beta_admit_contract(${q(f.round)},${q(u)});`)
  const load=u=>owner(auth(u,'select public.get_my_daily_matching();')).then(s=>JSON.parse(s.split('\n').at(-1)))
  assert.equal((await load(f.users[0])).state,'delayed')
  const p=await prepareOperational(f.round);await publishOperational(p)
  const status=await load(f.users[0]);assert.equal(status.state,'matched');assert.ok(status.conversation_id)
  const mid=await owner(`select id from private.daily_matches where conversation_id=${q(status.conversation_id)};`)
  assert.equal((await owner(auth(f.users[0],`select public.resolve_my_match(${q(mid)});`))).split('\n').at(-1),status.conversation_id)
  await assert.rejects(owner(auth(f.users.find(u=>!p.result.pairs.find(pair=>pair.includes(f.users[0])).includes(u)),`select public.resolve_my_match(${q(mid)});`)),/42501/)
  await assert.rejects(owner(auth(f.users[0],`select public.resolve_my_match(${q(randomUUID())});`)),/42501/)
 }))
 await t.test('new Today and match-resolution RPCs work over PostgREST with a genuine fresh-user JWT',()=>scoped(async f=>{
  for(const u of f.users)await owner(`select private.beta_admit_contract(${q(f.round)},${q(u)});`)
  const client=await fixtureLogin(f,f.users[0])
  try{
   const first=await client.rpc('get_my_daily_matching');if(first.error)throw Error('daily_http_rpc_unavailable')
   assert.equal(first.data.state,'delayed');assert.equal(first.data.conversation_id,null)
   await publishOperational(await prepareOperational(f.round))
   const current=await client.rpc('get_my_daily_matching');if(current.error)throw Error('daily_http_rpc_unavailable')
   assert.equal(current.data.state,'matched')
   const match=await owner(`select id from private.daily_matches where conversation_id=${q(current.data.conversation_id)};`)
   const resolved=await client.rpc('resolve_my_match',{p_match:match});if(resolved.error)throw Error('match_http_rpc_unavailable')
   assert.equal(resolved.data===current.data.conversation_id,true)
   const denied=await client.rpc('resolve_my_match',{p_match:randomUUID()});assert.equal(denied.error?.code,'42501');assert.equal(denied.data,null)
  }finally{await client.auth.signOut()}
 }))
 await t.test('new helpers and private tables are unavailable to ordinary clients',async()=>{
  assert.equal(await owner("select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and (p.proname like 'beta_%' or p.proname='operational_publish_core') and (has_function_privilege('authenticated',p.oid,'execute') or has_function_privilege('anon',p.oid,'execute') or has_function_privilege('service_role',p.oid,'execute'));"),'0')
  await assert.rejects(owner('set local role anon;select public.get_my_daily_matching();'),/42501/)
 })
 if(JSON.stringify(await photoPreservation())!==JSON.stringify(before))throw Error('protected_preservation_failed')
 assert.equal(await owner('select count(*) from private.beta_account_origins;'),'0')
})
