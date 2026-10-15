// Trusted local fixtures, never imported by React. No arbitrary identity CLI.
import assert from 'node:assert/strict'
import {createFixture,cleanupFixture} from './matching-worker-fixtures.mjs'
import {owner,auth,clockSql,freeze,addOlder} from './matching-precomputation-fixtures.mjs'
import {solverDigest,precompute} from './matching-shadow-precomputation.mjs'
import {sqlLiteral as q,psql} from './matching-worker-local-db.mjs'
import {fingerprints} from './research/matching-publication-experiments.mjs'
import {markEqualityFailure,markAcceptanceFailure} from './acceptance-diagnostics.mjs'
export {owner,auth,clockSql,freeze,q,psql}
export async function publicationFixture({count=4,isolated=false,cached=true,elapsed=false,date,olderMinutes,dailyFixed=false,olderDaily=false,freezeSnapshot=true}={}) {
 if(!Number.isInteger(count)||count<1||count>26)throw Error('publication_fixture_size')
 const f=await createFixture(count,{provisional:true,isolated})
 try {
  const solver=await solverDigest()
  if(date)await owner(`update private.matching_rounds set round_date=${q(date)} where id=${q(f.round)};
   update private.matching_shadow_scopes s set simulated_at=r.planned_publish_at-interval '10 minutes' from private.matching_rounds r where s.round_id=r.id and r.id=${q(f.round)};`)
  await owner(`insert into private.synthetic_publication_scopes(round_id,solver_digest,test_now,clock_mode)
  select id,${q(solver)},planned_publish_at,${q(elapsed?'elapsed':'controlled')} from private.matching_rounds where id=${q(f.round)};
  select private.synthetic_publication_provenance(${q(f.round)});`)
  if(dailyFixed) {
   await setTime(f,'19:50')
   await owner(`update private.matching_rounds set deadline_policy='daily-fixed-expiration-v2' where id=${q(f.round)};`)
   await setTime(f,'20:00',elapsed)
  }
  if(olderMinutes!==undefined)f.older=olderDaily?await addDailyOlder(f,olderMinutes):await addOlder(f,olderMinutes)
  if(cached)f.precompute=await precompute(f.round)
  if(freezeSnapshot)await freeze(f)
  f.solver=solver;return f
 }catch(e){await cleanupPublicationFixture(f.round);throw e}
}
async function addDailyOlder(f,minutes) {
 const {randomUUID}=await import('node:crypto')
 const match=randomUUID(),round=randomUUID(),conversation=randomUUID(),release=randomUUID(),[a,b]=f.users
 await owner(`select pg_advisory_xact_lock(2101,1);
 insert into private.matching_rounds(id,round_date,policy_version,deadline_policy)
 select ${q(round)},round_date-1,'phase-2.4.6-fixture','daily-fixed-expiration-v2' from private.matching_rounds where id=${q(f.round)};
 insert into private.conversations(id,user_low,user_high) values(${q(conversation)},least(${q(a)}::uuid,${q(b)}::uuid),greatest(${q(a)}::uuid,${q(b)}::uuid));
 insert into private.matching_release_receipts select ${q(release)},${q(round)},'synthetic_fixture',planned_publish_at+interval '${Number(minutes)} minutes' from private.matching_rounds where id=${q(round)};
 insert into private.daily_matches(id,round_id,conversation_id,user_low,user_high,release_id,published_at,state)
 select ${q(match)},${q(round)},${q(conversation)},least(${q(a)}::uuid,${q(b)}::uuid),greatest(${q(a)}::uuid,${q(b)}::uuid),${q(release)},published_at,'open' from private.matching_release_receipts where id=${q(release)};`)
 return match
}
export async function setTime(f,time,elapsed=false) {
 await owner(`select pg_advisory_xact_lock(2101,1);update private.synthetic_publication_scopes set test_now=
 ((select round_date from private.matching_rounds where id=${q(f.round)})+time ${q(time)}) at time zone 'Europe/Bucharest',
 clock_anchor=clock_timestamp(),clock_mode=${q(elapsed?'elapsed':'controlled')} where round_id=${q(f.round)};`)
}
export async function setRelative(f,expression) {
 await owner(`select pg_advisory_xact_lock(2101,1);update private.synthetic_publication_scopes s set test_now=${expression},clock_anchor=clock_timestamp(),clock_mode='controlled'
 from private.synthetic_publications p where s.round_id=p.round_id and s.round_id=${q(f.round)};`)
}
export async function summaries(f) {
 return JSON.parse(await owner(`select coalesce(jsonb_agg(jsonb_build_object('match',id,'conversation',conversation_id,'low',user_low,'high',user_high,'a',published_at,'e',expires_at) order by user_low),'[]') from private.daily_matches where round_id=${q(f.round)};`))
}
export const member=(u,statement,raw=false)=>psql(`do $$begin perform set_config('request.jwt.claims',jsonb_build_object('sub',${q(u)},'role','authenticated')::text,true);end$$;
 set local role authenticated;${statement}`,{role:null,raw})
export const summary=(u,cid,raw=false)=>member(u,`select public.get_conversation_summary(${q(cid)});`,raw)
export async function cleanupPublicationFixture(round) {
 await cleanupFixture(round)
}
export async function protectedData() {
 const data=await fingerprints()
 // Audit definitions/ledger separately: the one additive migration intentionally changes those.
 delete data.private_functions;delete data.migration_ledger
 data.history=JSON.parse(await owner(`select jsonb_object_agg(label,jsonb_build_object('count',n,'hash',h)) from (
 select 'heads' label,count(*) n,md5(coalesce(string_agg(to_jsonb(t)::text,'' order by user_id),'')) h from private.matching_input_heads t
 union all select 'versions',count(*),md5(coalesce(string_agg(to_jsonb(t)::text,'' order by user_id,version),'')) from private.matching_input_versions t
 union all select 'epoch',count(*),md5(coalesce(string_agg(to_jsonb(t)::text,''),'')) from private.matching_history_epoch t
 union all select 'blocks',count(*),md5(coalesce(string_agg(to_jsonb(t)::text,'' order by blocker_id,blocked_id),'')) from private.user_blocks t) x;`))
 return data
}
export async function assertClean(before) {
 let after
 try{after=await protectedData()}catch(error){throw markAcceptanceFailure(error,'preservation','fingerprint_read_failed')}
 try{assert.deepEqual(after,before)}catch(error){throw markEqualityFailure(error,before,after,'global_protected')}
 try{assert.equal(await owner(`select (select count(*) from private.synthetic_publications)+(select count(*) from private.synthetic_publication_scopes)
 +(select count(*) from private.matching_shadow_scopes)+(select count(*) from private.daily_matches)+(select count(*) from private.matching_release_receipts);`),'0')
 }catch(error){throw markAcceptanceFailure(error,'cleanup','fixture_postcondition_failed')}
}
