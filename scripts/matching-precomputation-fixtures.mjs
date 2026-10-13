// Trusted synthetic test utilities. Clock replacements are transaction-local DDL,
// restored before COMMIT. No runtime/browser time override is installed.
import {randomUUID} from 'node:crypto'
import {psql,sqlLiteral as q} from './matching-worker-local-db.mjs'
export const owner=sql=>psql(sql,{role:null})
export const auth=(u,sql)=>`select set_config('request.jwt.claims',jsonb_build_object('sub',${q(u)},'role','authenticated')::text,true);set local role authenticated;${sql} reset role;`
export function clockSql(f,time,sql) {
  return `do $body$ declare original text; begin
   perform pg_advisory_xact_lock(2101,1);
   select pg_get_functiondef('private.matching_history_now()'::regprocedure) into original;
   perform set_config('test.precomputation_clock',(((select round_date from private.matching_rounds where id=${q(f.round)})+time ${q(time)}) at time zone 'Europe/Bucharest')::text,true);
   execute $definition$create or replace function private.matching_history_now() returns timestamptz language sql volatile set search_path='' as $clock$select current_setting('test.precomputation_clock')::timestamptz$clock$$definition$;
   execute ${q(sql)}; execute original;
  end $body$;`
}
export async function freeze(f) {
  await owner(clockSql(f,'19:55',`select private.matching_prepare_shadow((select round_date from private.matching_rounds where id=${q(f.round)}),1);
   update private.matching_shadow_scopes s set simulated_at=r.planned_publish_at from private.matching_rounds r where r.id=s.round_id and s.round_id=${q(f.round)};`))
}
export async function addOlder(f,minutes=0) {
  const match=randomUUID(),round=randomUUID(),conversation=randomUUID(),release=randomUUID(),[a,b]=f.users
  await owner(`select pg_advisory_xact_lock(2101,1);
   insert into private.matching_rounds(id,round_date,policy_version) select ${q(round)},round_date-1,'phase-2.4.2-fixture' from private.matching_rounds where id=${q(f.round)};
   insert into private.conversations(id,user_low,user_high) values(${q(conversation)},least(${q(a)}::uuid,${q(b)}::uuid),greatest(${q(a)}::uuid,${q(b)}::uuid));
   insert into private.matching_release_receipts select ${q(release)},${q(round)},'synthetic_fixture',planned_publish_at+interval '${minutes} minutes'-interval '24 hours' from private.matching_rounds where id=${q(f.round)};
   insert into private.daily_matches(id,round_id,conversation_id,user_low,user_high,release_id,published_at,state)
   select ${q(match)},${q(round)},${q(conversation)},least(${q(a)}::uuid,${q(b)}::uuid),greatest(${q(a)}::uuid,${q(b)}::uuid),${q(release)},published_at,'open' from private.matching_release_receipts where id=${q(release)};
   insert into private.match_votes select ${q(match)},u,'keep',1,published_at+interval '1 second' from private.matching_release_receipts cross join unnest(array[${q(a)}::uuid,${q(b)}::uuid]) u where id=${q(release)};`)
  return match
}
export function finalizeSql(f,match) {
  return `do $body$ declare original text;begin
   perform pg_advisory_xact_lock(2101,1);
   select pg_get_functiondef('private.lifecycle_now()'::regprocedure) into original;
   perform set_config('test.precomputation_lifecycle_clock',(select planned_publish_at::text from private.matching_rounds where id=${q(f.round)}),true);
   execute $definition$create or replace function private.lifecycle_now() returns timestamptz language sql volatile set search_path='' as $clock$select current_setting('test.precomputation_lifecycle_clock')::timestamptz$clock$$definition$;
   perform private.lifecycle_finalize(${q(match)});execute original;
  end $body$;`
}
export async function race(first,second,{secondRole='matching_shadow_worker'}={}) {
  let signal;const ready=new Promise(resolve=>{signal=resolve})
  const firstSession=psql(`${first}select 'precompute_ready';select pg_sleep(0.8);`,{role:null,raw:true,onOutput:s=>{if(s.includes('precompute_ready'))signal()}})
  await Promise.race([ready,firstSession.then(r=>{throw new Error(`holder_failed_${r.code}`)})])
  const secondSession=psql(second,{role:secondRole,raw:true})
  const results=await Promise.all([firstSession,secondSession])
  for(const r of results)if(/40P01|57014/.test(r.stderr))throw new Error('deadlock_or_timeout')
  return results
}
