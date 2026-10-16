import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {hash,validateResult} from '../scripts/matching-worker-core.mjs'
import {decodeOperationalManifest} from '../scripts/matching-operational.mjs'
import {parseOperationalAcceptance} from '../scripts/matching-operational-acceptance.mjs'
import {parseOperationalMigration,operationalMigration} from '../scripts/matching-operational-migrate.mjs'
const candidate=id=>({id,age:30,gender:'non_binary',preferred_genders:['non_binary'],min_age:18,max_age:100,intention:'figuring_out',flex:false,excluded_ids:[],waitingDays:2,recentMatchCount:1})
const a='00000000-0000-4000-8000-000000000001',b='00000000-0000-4000-8000-000000000002'
const data=()=>({schema:'operational-v1',policy:'phase-4.0-operational',deadline_policy:'daily-fixed-expiration-v2',round_id:a,round_date:'2027-03-27',capacity:128,roster_count:2,eligible_count:2,candidates:[candidate(a),candidate(b)],edges:[[a,b]]})
const claim=d=>{const payload_text=JSON.stringify(d);return{payload_text,digest:hash(payload_text)}}
test('operational manifests verify complete byte digest, canonical identities and bounded capacity',()=>{
 assert.deepEqual(decodeOperationalManifest(claim(data())),data())
 for(const d of [{...data(),eligible_count:1},{...data(),capacity:1000},{...data(),schema:'invented'},{...data(),candidates:[candidate(b),candidate(a)]},{...data(),edges:[[a,b],[a,b]]}])assert.throws(()=>decodeOperationalManifest(claim(d)))
 assert.throws(()=>decodeOperationalManifest({...claim(data()),digest:'bad'}))
})
test('candidate export rejects corrupted waiting, recent history and undersized adults',()=>{
 for(const patch of [{waitingDays:-1},{recentMatchCount:8},{age:17},{excluded_ids:Array(129).fill(a)},{flex:'yes'},
  {min_age:17},{max_age:121},{gender:'inferred'},{preferred_genders:['woman','woman']},{intention:'invented'},{bio:'unexpected private field'}]){
  const d=data();d.candidates[0]={...d.candidates[0],...patch};assert.throws(()=>decodeOperationalManifest(claim(d)))
 }
})
test('feasibility validation rejects missing users, duplicate pair membership and inconsistent objectives',()=>{
 const d=data(),result={pairs:[[a,b]],waitingDaysServed:4,recentMatchesServed:2,scarcityScore:2},envelope={candidate_ids:[a,b],result}
 assert.deepEqual(validateResult(d,envelope),result)
 for(const e of [{...envelope,candidate_ids:[a]},{...envelope,result:{...result,pairs:[[a,b],[a,b]]}},{...envelope,result:{...result,waitingDaysServed:0}}])assert.throws(()=>validateResult(d,e))
})
test('owner commands reject implicit runs, remote targets, arbitrary identities and extra arguments',async()=>{
 assert.doesNotThrow(()=>parseOperationalAcceptance(['--local-synthetic-operational','acceptance']))
 assert.doesNotThrow(()=>parseOperationalMigration(['--local-operational-migration','rehearse']))
 for(const args of [[],['acceptance'],['--local-synthetic-operational','acceptance','--user',a],['--local-synthetic-operational','acceptance','https://cloud.invalid']])assert.throws(()=>parseOperationalAcceptance(args))
 for(const args of [[],['--local-operational-migration','reset'],['--local-operational-migration','apply','remote']])assert.throws(()=>parseOperationalMigration(args))
 await assert.rejects(operationalMigration(undefined),/explicit_local_migration_required/)
 await assert.rejects(operationalMigration('reset'),/explicit_local_migration_required/)
})
test('migration preserves the synthetic subtype CHECK and seals production enablement',async()=>{
 const [legacy,authority,workflow]=await Promise.all([
  readFile(new URL('../supabase/migrations/20261012220000_matching_lifecycle.sql',import.meta.url),'utf8'),
  readFile(new URL('../supabase/migrations/20261016010000_operational_release_authority.sql',import.meta.url),'utf8'),
  readFile(new URL('../supabase/migrations/20261016011000_operational_fairness_publication.sql',import.meta.url),'utf8'),
 ])
 assert.match(legacy,/source text not null check\(source='synthetic_fixture'\)/)
 assert.match(authority,/production_enabled boolean not null default false check\(not production_enabled\)/)
 assert.doesNotMatch(authority+workflow,/disable trigger|update auth\.users|update public\.profiles|delete from auth\.users|truncate/i)
 assert.match(authority,/foreign key\(synthetic_id,round_id,published_at\) references private\.matching_release_receipts/)
 assert.match(workflow,/t>=r\.stale_at/)
})
