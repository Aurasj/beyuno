// Same exact solver/objectives and eligibility cross-check; no child process,
// workers, filesystem, credentials or approximate matching implementation.
import {solveMaximumMatching} from '../../src/matching/scalable-solver'
import {buildCompatibilityGraph} from '../../src/matching/compatibility'
import {graphFor,validateResult} from '../matching-worker-core.mjs'
import {enumerateOptima} from '../matching-oracle.mjs'
export function solveEdgeManifest(data: any,{now=()=>performance.now(),budgetMs=1200}={}){
 if(!Number.isFinite(budgetMs)||budgetMs<=0||budgetMs>1200)throw Error('solver_budget')
 const start=now(),graph=graphFor(data)
 const users=data.candidates.map((c:any)=>({id:c.id,name:'Synthetic',age:c.age,gender:c.gender,
  onboardingCompleted:true,preferencesCompleted:true,matchingActive:true,hasActiveDailyMatch:false,safetyExcluded:false,
  preferences:{preferred_genders:c.preferred_genders,min_age:c.min_age,max_age:c.max_age,relationship_intention:c.intention},
  waitingDays:c.waitingDays,blockedIds:c.excluded_ids,connectionIds:[],previousMatchIds:[],
  temporaryIntentionFlexibility:{approved:c.flex,roundId:data.round_id}}))
 if(JSON.stringify(buildCompatibilityGraph(users,data.round_id).graph.edges)!==JSON.stringify(graph.edges))throw Error('compatibility_disagreement')
 const result=solveMaximumMatching(graph)
 const envelope={candidate_ids:data.candidates.map((c:any)=>c.id),result,metrics:{solver_ms:now()-start},reference:'not_run'}
 validateResult(data,envelope)
 if(graph.vertices.length<=12){
  const oracle=enumerateOptima(graph)
  if(JSON.stringify(oracle.pairs)!==JSON.stringify(result.pairs)||oracle.waiting!==result.waitingDaysServed||oracle.recent!==result.recentMatchesServed||oracle.scarcity!==result.scarcityScore)throw Error('oracle_disagreement')
  envelope.reference='independent_oracle_passed'
 }
 const elapsed=now()-start
 // This rejects a late result, not an interruptible CPU sandbox. Hosted 2s CPU
 // termination remains possible and must be reconciled through the existing lease.
 if(!Number.isFinite(elapsed)||elapsed<0||elapsed>budgetMs)throw Error('solver_budget')
 return envelope
}
