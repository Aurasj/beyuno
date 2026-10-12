import { loadTs } from '../tests/load-ts.mjs'
import { graphFor,validateResult } from './matching-worker-core.mjs'
import { enumerateOptima } from './matching-oracle.mjs'
let text=''
for await(const part of process.stdin) {text+=part;if(text.length>1_000_000)process.exit(2)}
try {
  const d=JSON.parse(text),graph=graphFor(d)
  const {buildCompatibilityGraph}=await loadTs('../src/matching/compatibility.ts')
  const users=d.candidates.map(c=>({id:c.id,name:'Synthetic',age:c.age,gender:c.gender,
    onboardingCompleted:true,preferencesCompleted:true,matchingActive:true,hasActiveDailyMatch:false,safetyExcluded:false,
    preferences:{preferred_genders:c.preferred_genders,min_age:c.min_age,max_age:c.max_age,relationship_intention:c.intention},
    waitingDays:c.waitingDays,blockedIds:c.excluded_ids,connectionIds:[],previousMatchIds:[],
    temporaryIntentionFlexibility:{approved:c.flex,roundId:d.round_id}}))
  if(JSON.stringify(buildCompatibilityGraph(users,d.round_id).graph.edges)!==JSON.stringify(graph.edges))throw new Error('compatibility_disagreement')
  const {solveMaximumMatching}=await loadTs('../src/matching/scalable-solver.ts')
  const start=performance.now(), result=solveMaximumMatching(graph)
  const envelope={candidate_ids:d.candidates.map(c=>c.id),result,metrics:{solver_ms:performance.now()-start,rss_bytes:process.memoryUsage().rss},reference:'not_run'}
  validateResult(d,envelope)
  if(graph.vertices.length<=12) {
    const oracle=enumerateOptima(graph)
    if(JSON.stringify(oracle.pairs)!==JSON.stringify(result.pairs)||oracle.waiting!==result.waitingDaysServed||oracle.recent!==result.recentMatchesServed||oracle.scarcity!==result.scarcityScore)throw new Error('oracle_disagreement')
    envelope.reference='independent_oracle_passed'
  }
  process.stdout.write(JSON.stringify(envelope))
} catch {process.exitCode=2}
