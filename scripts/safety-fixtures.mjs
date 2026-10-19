// Local, freshly registered synthetic cohorts only. No arbitrary account CLI.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {operationalFixture,cleanupOperationalFixture,operationalMembers,owner,q,auth} from './matching-operational-fixtures.mjs'
import {prepareOperational,publishOperational} from './matching-operational.mjs'
export {owner,q}
export async function safetyFixture(){
 const f=await operationalFixture()
 try{
  await publishOperational(await prepareOperational(f.round))
  const [pair]=await operationalMembers(f)
  const mods=f.users.filter(u=>u!==pair.low&&u!==pair.high)
  Object.assign(f,{pair,reporter:pair.low,target:pair.high,mods})
  await owner(mods.map(u=>`select private.safety_grant_moderator(${q(u)},true);`).join(''))
  return f
 }catch(e){await cleanupSafetyFixture(f);throw e}
}
export async function cleanupSafetyFixture(f){
 await owner(`select private.safety_cleanup_fixture(${q(f.round)});`)
 await cleanupOperationalFixture(f)
}
export function safetySql(f,sql,{user=null,time=null}={}){
 assert.ok(f.round&&f.users?.length===4)
 if(user)assert.ok(f.users.includes(user),'exact_synthetic_member_required')
 if(time)assert.match(time,/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d(?::?\d\d)?| Europe\/Bucharest)$/)
 // Both overrides are transaction-local rehearsals: gate first, restore both
 // definitions before COMMIT. No time override is exposed through a member RPC.
 return `do $setup$ begin perform private.lifecycle_gate();perform private.synthetic_publication_provenance(${q(f.round)});
 perform set_config('safety.old_clock',pg_get_functiondef('private.safety_now()'::regprocedure),true);
 perform set_config('safety.old_history',pg_get_functiondef('private.matching_history_now()'::regprocedure),true);
 perform set_config('safety.test_clock',${time?q(time)+'::timestamptz':`private.operational_now(${q(f.round)})`}::text,true);
 execute $def$create or replace function private.safety_now() returns timestamptz language sql volatile set search_path='' as $clock$select current_setting('safety.test_clock')::timestamptz$clock$$def$;
 execute $def$create or replace function private.matching_history_now() returns timestamptz language sql volatile set search_path='' as $clock$select current_setting('safety.test_clock')::timestamptz$clock$$def$;
 end $setup$;
 ${user?auth(user,sql):sql}
 reset role;
 do $restore$ begin execute current_setting('safety.old_clock');execute current_setting('safety.old_history');end $restore$;`
}
export async function safetyCall(f,user,sql,options={}){
 const output=await owner(safetySql(f,sql,{...options,user}))
 return JSON.parse(output.split('\n').filter(Boolean).at(-1)||'null')
}
export async function safetyDecision(f,kind,{reason='harassment',moderator=f.mods[0],target=f.target,reporter=f.reporter}={}){
 await safetyCall(f,reporter,`select public.submit_safety_report(${q(f.pair.conversation)},${q(reason)},'',${q(randomUUID())});`)
 const report=await owner(`select id from private.safety_reports where reporter_id=${q(reporter)} and target_id=${q(target)} and status<>'resolved' and reason=${q(reason)};`)
 assert.ok(report)
 await safetyCall(f,moderator,`select public.claim_moderation_report(${q(report)},1,${q(randomUUID())});`)
 await safetyCall(f,moderator,`select public.decide_moderation_report(${q(report)},2,${q(kind)},'Synthetic evidence reviewed carefully.',true,${q(randomUUID())});`)
 return {report,sanction:await owner(`select id from private.safety_sanctions where report_id=${q(report)};`)}
}
