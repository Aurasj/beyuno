// Guarded local owner acceptance. No schedule, production launcher or identity arguments.
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {publicationFixture,cleanupPublicationFixture,setTime,setRelative,summaries,summary,protectedData,assertClean,owner,auth,clockSql,q} from './matching-synthetic-publication-fixtures.mjs'
import {publishRound} from './matching-synthetic-publication.mjs'
import {assertLocalDocker} from './matching-worker-local-db.mjs'
export function parseDailyCommand(args) {
 if(args.length!==2||args[0]!=='--synthetic-daily-expiration'||args[1]!=='acceptance')throw Error('explicit_synthetic_daily_expiration_required')
}
export async function dailyAcceptance() {
 const before=await protectedData();assert.equal(before.users.count,6);await assertClean(before)
 const f=await publicationFixture({dailyFixed:true,olderDaily:true,olderMinutes:3})
 const observations=[]
 try {
  const frozen=JSON.parse(await owner(`select jsonb_build_object('eligible',bool_and(cutoff_eligible),'prior_ends_at_target',bool_and(prior_temporary_expires_at=r.planned_publish_at),'semantics',min(eligibility_semantics)) from private.matching_round_participants p join private.matching_rounds r on r.id=p.round_id where p.round_id=${q(f.round)} and p.user_id=any(array[${f.users.slice(0,2).map(u=>q(u)+'::uuid')}]);`))
  assert.equal(frozen.eligible,true);assert.equal(frozen.prior_ends_at_target,true);assert.equal(frozen.semantics,'daily-fixed-expiration-v2')
  await setTime(f,'19:59:59')
  const early=await publishRound(f.round);assert.notEqual(early.status,'scheduled')
  assert.equal(await owner(`select count(*) from private.synthetic_publications where round_id=${q(f.round)};`),'0')
  assert.equal(await owner(`select state from private.daily_matches where id=${q(f.older)};`),'open')
  await setTime(f,'20:04');const pub=await publishRound(f.round);assert.equal(pub.pair_count,2);assert.equal(pub.status,'scheduled')
  assert.equal(await owner(`select state from private.daily_matches where id=${q(f.older)};`),'closed')
  const pairs=await summaries(f)
  for(const m of pairs)assert.match((await summary(m.low,m.conversation,true)).stderr,/42501/)
  await setRelative(f,'p.activation_at')
  for(const m of pairs)assert.equal(JSON.parse(await summary(m.low,m.conversation)).kind,'temporary')
  assert.equal(new Set(pairs.map(m=>m.a)).size,1);assert.equal(new Set(pairs.map(m=>m.e)).size,1)
  assert.equal(await owner(`select bool_and(m.expires_at=((r.round_date+1)+time '20:00') at time zone 'Europe/Bucharest') from private.daily_matches m join private.matching_rounds r on r.id=m.round_id where m.round_id=${q(f.round)};`),'t')
  assert.equal(await owner(`select count(*) from private.match_participants a join private.match_participants b on a.user_id=b.user_id and a.match_id<b.match_id where a.user_id=any(array[${f.users.map(u=>q(u)+'::uuid')}]) and a.active_during && b.active_during;`),'0')
  const retry=await publishRound(f.round);assert.equal(retry.release_id,pub.release_id);assert.equal(retry.expires_at,pub.expires_at)
  observations.push({prior_activation_local:'20:03',prior_expiration_local:'20:00',frozen_provisionally_eligible:true,no_early_release:true,old_outcome:'closed',new_pairs:2,new_activation_after:'20:04',common_a_e:true,new_expiration_next_day_local:'20:00',no_overlap:true,idempotent_replay:true,nominal_elapsed_seconds:(Date.parse(pairs[0].e)-Date.parse(pairs[0].a))/1000})
 }finally{await cleanupPublicationFixture(f.round)}
 const veto=await publicationFixture({dailyFixed:true,olderDaily:true,olderMinutes:3})
 try {
  await setTime(veto,'20:04');await publishRound(veto.round);const pairs=await summaries(veto)
  await owner(clockSql(veto,'20:04:01',auth(veto.users[0],`select public.block_matching_user(${q(veto.users[1])},1,gen_random_uuid());`)))
  await setRelative(veto,'p.activation_at')
  for(const m of pairs)assert.match((await summary(m.low,m.conversation,true)).stderr,/42501/)
  assert.equal(await owner(`select state from private.synthetic_publications where round_id=${q(veto.round)};`),'cancelled')
  observations.push({pre_activation_block_whole_round_veto:true})
 }finally{await cleanupPublicationFixture(veto.round)}
 await assertClean(before)
 return {observations,deadline_policy:'daily-fixed-expiration-v2',time_mode:'controlled_private_fixture_clock',existing_accounts:6,protected_fingerprints_unchanged:true,synthetic_cleanup:true,production_release_enabled:false,strict_d2_proven:false,hard_stale_visibility_proven:false}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
 try{parseDailyCommand(process.argv.slice(2));assertLocalDocker();console.log(JSON.stringify(await dailyAcceptance()))}
 catch(e){console.error('Synthetic daily-expiration acceptance stopped safely: '+e.message);process.exitCode=1}
}
