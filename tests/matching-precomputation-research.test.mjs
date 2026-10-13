import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { prepareProjection,ResearchCache,semanticKey,solverFingerprint } from '../scripts/research/matching-precomputation.mjs'
const candidate=id=>({id,age:30,gender:'non_binary',preferred_genders:['non_binary'],min_age:18,max_age:100,intention:'figuring_out',flex:false,excluded_ids:[],waitingDays:0,recentMatchCount:0})
const projection=()=>({round_id:randomUUID(),round_date:'2027-03-28',roster_count:4,candidates:Array.from({length:4},()=>candidate(randomUUID()))})
test('research cache reuses exact effective inputs; irrelevant display fields do not change matching key',async()=>{
  const d=await prepareProjection(projection()),cache=new ResearchCache(await solverFingerprint())
  const a=await cache.checkpoint(d),b=await cache.checkpoint({...d,bio:'Not part of the matching DTO',city:'Display field'})
  assert.equal(b.reused,true);assert.equal(cache.solves,1);assert.deepEqual(cache.authorizeReuse(b,d),a.result)
})
test('new admission, weight, consent, exclusion, calendar or solver changes forbid stale reuse',async()=>{
  const d=await prepareProjection(projection()),source=await solverFingerprint(),cache=new ResearchCache(source),a=await cache.checkpoint(d)
  const larger=await prepareProjection({...d,roster_count:5,candidates:[...d.candidates,candidate(randomUUID())]})
  assert.throws(()=>cache.authorizeReuse(a,larger),/stale/)
  for(const patch of [{waitingDays:1},{recentMatchCount:1},{flex:true},{excluded_ids:[d.candidates[1].id]},{min_age:19}]) {
    const changed=structuredClone(d);Object.assign(changed.candidates[0],patch)
    assert.notEqual(semanticKey(changed,source),a.key)
  }
  assert.notEqual(semanticKey({...d,round_date:'2027-03-29'},source),a.key)
  assert.notEqual(semanticKey(d,'f'.repeat(64)),a.key)
  const next=await cache.checkpoint(larger);assert.equal(next.result.pairs.length,2);assert.equal(next.reference,'independent_oracle_passed')
})
test('dirty events coalesce into one explicit solve and an in-flight old artifact remains unusable',async()=>{
  const d=await prepareProjection(projection()),cache=new ResearchCache(await solverFingerprint())
  for(let i=0;i<50;i++)cache.markDirty()
  const p=cache.checkpoint(d);cache.markDirty();const old=await p
  assert.equal(old.staleDuringCompute,true);assert.throws(()=>cache.authorizeReuse(old,d),/stale/)
  const fresh=await cache.checkpoint(d);assert.equal(fresh.reused,true);assert.equal(cache.solves,1)
  assert.equal(cache.authorizeReuse(fresh,d).pairs.length,2)
})
test('full new solve preserves disjointness and the independent oracle after graph invalidation',async()=>{
  const p=projection(),cache=new ResearchCache(await solverFingerprint()),a=await cache.checkpoint(await prepareProjection(p))
  p.candidates[0].preferred_genders=['man'];cache.markDirty()
  const data=await prepareProjection(p),b=await cache.checkpoint(data)
  assert.equal(a.result.pairs.length,2);assert.equal(b.result.pairs.length,1);assert.equal(b.reference,'independent_oracle_passed')
  assert.equal(new Set(b.result.pairs.flat()).size,2*b.result.pairs.length)
})
