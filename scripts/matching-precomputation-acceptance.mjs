import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {assertLocalDocker,sqlLiteral as q,psql} from './matching-worker-local-db.mjs'
import {createFixture,cleanupFixture} from './matching-worker-fixtures.mjs'
import {precompute,adoptCutoff} from './matching-shadow-precomputation.mjs'
import {owner,auth,clockSql,freeze} from './matching-precomputation-fixtures.mjs'
import {fingerprints} from './research/matching-publication-experiments.mjs'

export async function acceptance() {
  assertLocalDocker()
  assert.equal(await owner('select count(*) from private.matching_shadow_scopes;'),'0','existing shadow work must be inspected first')
  const before=await fingerprints(),observations=[]
  assert.equal(before.users.count,6,'expected six protected local accounts')
  for(const changed of [false,true]) {
    const f=await createFixture(4,{provisional:true})
    try {
      const initial=await precompute(f.round)
      assert.equal(initial.pair_count,2);assert.equal(initial.reference,'independent_oracle_passed')
      await owner(clockSql(f,'19:53',auth(f.users[0],`update public.profiles set bio='Different wording',city='Another city' where id=auth.uid();`)))
      const irrelevant=await precompute(f.round);assert.equal(irrelevant.status,'cached')
      if(changed)await owner(clockSql(f,'19:54:59',auth(f.users[0],`update public.dating_preferences set preferred_genders=array['man'] where user_id=auth.uid();`)))
      await freeze(f)
      const adopted=await adoptCutoff(f.round);assert.equal(adopted.cache_hit,!changed);assert.equal(adopted.pair_count,changed?1:2)
      const replay=await adoptCutoff(f.round);assert.equal(replay.replayed,true)
      await owner(clockSql(f,'19:55:01',`select private.matching_set_account_state(${q(f.users[1])},1,null,null,true);`))
      const veto=JSON.parse(await psql(`select private.worker_revalidate(${q(f.round)});`));assert.equal(veto.status,'recompute')
      observations.push({provisional_pairs:initial.pair_count,irrelevant_reuse:true,cache_hit:adopted.cache_hit,authoritative_pairs:adopted.pair_count,
        replayed:true,safety_veto:veto.status,precompute_ms:initial.pipeline_ms,cutoff_pipeline_ms:adopted.pipeline_ms,release_enabled:false})
      assert.equal(await owner(`select count(*) from private.daily_matches where round_id=${q(f.round)};`),'0')
    } finally {await cleanupFixture(f.round)}
  }
  const after=await fingerprints()
  assert.deepEqual(after,before)
  assert.equal(await owner('select (select count(*) from private.matching_precomputations)+(select count(*) from private.matching_shadow_scopes);'),'0')
  return {observations,existing_accounts:after.users.count,protected_fingerprints_unchanged:true,before,after,synthetic_cleanup:true,release_enabled:false}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  if(process.argv.slice(2).join(' ')!=='--synthetic-shadow')throw new Error('explicit_shadow_command_required')
  acceptance().then(r=>console.log(JSON.stringify(r))).catch(()=>{console.error('Synthetic acceptance failed safely; inspect the registered fixture. No release occurred.');process.exitCode=1})
}
