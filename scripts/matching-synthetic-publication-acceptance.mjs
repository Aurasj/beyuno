import assert from 'node:assert/strict'
import {publicationFixture,cleanupPublicationFixture,setTime,setRelative,summaries,summary,protectedData,assertClean,owner,auth,clockSql,q,psql} from './matching-synthetic-publication-fixtures.mjs'
import {publishRound} from './matching-synthetic-publication.mjs'
export async function acceptance() {
 const before=await protectedData(),observations=[]
 assert.equal(before.users.count,6)
 assert.equal(await owner('select count(*) from private.matching_shadow_scopes;'),'0')
 const f=await publicationFixture()
 try {
  await setTime(f,'20:03')
  const pub=await publishRound(f.round);assert.equal(pub.status,'scheduled');assert.equal(pub.pair_count,2)
  const matches=await summaries(f);assert.equal(matches.length,2)
  assert.equal(new Set(matches.map(m=>m.a)).size,1);assert.equal(new Set(matches.map(m=>m.e)).size,1)
  assert.equal((Date.parse(matches[0].e)-Date.parse(matches[0].a))/1000,86400)
  for(const m of matches)assert.match((await summary(m.low,m.conversation,true)).stderr,/42501/)
  assert.equal(await owner(`select count(*) from private.published_assignments where round_id=${q(f.round)};`),'0')
  await setRelative(f,'p.activation_at')
  for(const m of matches)assert.equal(JSON.parse(await summary(m.low,m.conversation)).kind,'temporary')
  assert.equal(await owner(`select count(*) from private.published_assignments where round_id=${q(f.round)};`),'2')
  const retry=JSON.parse(await psql(pub.statement));assert.equal(retry.release_id,pub.release_id);assert.equal(retry.activation_at,pub.activation_at)
  await owner(clockSql(f,'20:04',auth(matches[0].low,'select public.pause_matching(1,gen_random_uuid());')))
  assert.equal(JSON.parse(await summary(matches[0].low,matches[0].conversation)).kind,'temporary')
  observations.push({two_pairs:true,common_interval_seconds:86400,no_early_access:true,cache_hit:pub.cache_hit,
   scheduled_later_than_target:true,idempotent_replay:true,pause_preserves_active_chat:true,pipeline_ms:pub.pipeline_ms})
 }finally{await cleanupPublicationFixture(f.round)}
 for(const kind of ['edit','block']) {
  const changed=await publicationFixture()
  try {
   const pub=await publishRound(changed.round);assert.equal(pub.pair_count,2)
   const pairs=await summaries(changed)
   const mutation=kind==='edit'?auth(changed.users[0],`update public.dating_preferences set max_age=99 where user_id=auth.uid();`):
    auth(changed.users[0],`select public.block_matching_user(${q(changed.users[1])},1,gen_random_uuid());`)
   await owner(clockSql(changed,'20:00:01',mutation))
   await setRelative(changed,'p.activation_at')
   for(const m of pairs)assert.match((await summary(m.low,m.conversation,true)).stderr,/42501/)
   assert.equal(await owner(`select state from private.synthetic_publications where round_id=${q(changed.round)};`),'cancelled')
   observations.push({mutation:kind,whole_round_cancelled:true,authorized_pairs:0})
  }finally{await cleanupPublicationFixture(changed.round)}
 }
 await assertClean(before)
 return {observations,existing_accounts:6,protected_fingerprints_unchanged:true,synthetic_cleanup:true,
  time_mode:'controlled_fixture_clock',production_release_enabled:false,strict_d2_proven:false,mvp_synthetic_publication:true}
}
