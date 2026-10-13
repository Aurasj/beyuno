import test from 'node:test'
import assert from 'node:assert/strict'
import {solverDigest,validateCached} from '../scripts/matching-shadow-precomputation.mjs'
import {runBoundedSolver} from '../scripts/matching-worker-core.mjs'
const ids=['10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000004']
const data={schema:'shadow-v1',policy:'phase-2.4-shadow',round_id:'10000000-0000-4000-8000-000000000005',round_date:'2027-03-28',roster_count:4,eligible_count:4,capacity:26,
 candidates:ids.map(id=>({id,age:30,gender:'non_binary',preferred_genders:['non_binary'],min_age:18,max_age:100,intention:'figuring_out',flex:false,excluded_ids:[],waitingDays:0,recentMatchCount:0})),
 edges:ids.flatMap((a,i)=>ids.slice(i+1).map(b=>[a,b]))}
test('cached exact pairs/objectives pass the independent oracle; feasible but suboptimal corruption fails closed',async()=>{
 const envelope=await runBoundedSolver(data)
 assert.equal(validateCached(data,envelope.result).reference,'cached_independent_oracle_passed')
 assert.throws(()=>validateCached(data,{pairs:[data.edges[0]],waitingDaysServed:0,recentMatchesServed:0,scarcityScore:2}),/cached_oracle_mismatch/)
 assert.throws(()=>validateCached(data,{...envelope.result,pairs:[[ids[0],ids[0]]]}),/invalid_pair/)
})
test('solver code and runtime fingerprint is stable and collision-resistant in format',async()=>{
 const a=await solverDigest();assert.match(a,/^[a-f0-9]{64}$/);assert.equal(await solverDigest(),a)
})
