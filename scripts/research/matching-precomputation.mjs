// Phase 2.4.1 research only. No database writes, scheduler or publication API.
import { readFile,readdir } from 'node:fs/promises'
import { hash,decodeManifest,runBoundedSolver,validateResult } from '../matching-worker-core.mjs'
import { loadTs } from '../../tests/load-ts.mjs'
let compatibility
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'
  ?Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value

export async function solverFingerprint() {
  const root=new URL('../../src/matching/',import.meta.url)
  const names=(await readdir(root)).filter(n=>n.endsWith('.ts')).sort()
  const sources=await Promise.all(names.map(async n=>[n,await readFile(new URL(n,root),'utf8')]))
  for(const path of ['../../src/onboarding/profile.ts','../../src/preferences/preferences.ts','../matching-worker-core.mjs','../matching-worker-solver.mjs','../../tests/load-ts.mjs','../../package-lock.json']) {
    sources.push([path,await readFile(new URL(path,import.meta.url),'utf8')])
  }
  return hash(JSON.stringify(sources))
}
export async function prepareProjection(projection) {
  compatibility??=loadTs('../src/matching/compatibility.ts')
  const {buildCompatibilityGraph}=await compatibility
  const candidates=structuredClone(projection.candidates).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)
  const users=candidates.map(c=>({id:c.id,name:'Synthetic',age:c.age,gender:c.gender,
    onboardingCompleted:true,preferencesCompleted:true,matchingActive:true,hasActiveDailyMatch:false,safetyExcluded:false,
    preferences:{preferred_genders:c.preferred_genders,min_age:c.min_age,max_age:c.max_age,relationship_intention:c.intention},
    waitingDays:c.waitingDays,blockedIds:c.excluded_ids,connectionIds:[],previousMatchIds:[],
    temporaryIntentionFlexibility:{approved:c.flex,roundId:projection.round_id}}))
  const edges=buildCompatibilityGraph(users,projection.round_id).graph.edges
  const d={schema:'shadow-v1',policy:'phase-2.4-shadow',round_id:projection.round_id,round_date:projection.round_date,
    roster_count:projection.roster_count,eligible_count:candidates.length,capacity:26,candidates,edges}
  const payload_text=JSON.stringify(d)
  return decodeManifest({payload_text,digest:hash(payload_text)})
}
export function semanticKey(data,sourceDigest) {
  // Display content is absent. Calendar, effective matching inputs and source
  // versions remain part of the key even when they happen to produce the same edges.
  const candidates=data.candidates.map(c=>({id:c.id,age:c.age,gender:c.gender,
    preferred_genders:[...c.preferred_genders].sort(),min_age:c.min_age,max_age:c.max_age,intention:c.intention,
    flex:c.flex,excluded_ids:[...c.excluded_ids].sort(),waitingDays:c.waitingDays,recentMatchCount:c.recentMatchCount}))
  return hash(JSON.stringify(canonical({schema:data.schema,policy:data.policy,sourceDigest,
    round_id:data.round_id,round_date:data.round_date,candidates,edges:data.edges})))
}
export class ResearchCache {
  constructor(sourceDigest,{solve=runBoundedSolver,limit=8}={}) {
    if(!/^[0-9a-f]{64}$/.test(sourceDigest)||!Number.isInteger(limit)||limit<1||limit>8)throw new Error('invalid_research_cache')
    this.sourceDigest=sourceDigest;this.solve=solve;this.limit=limit;this.entries=new Map();this.revision=0;this.solves=0
  }
  markDirty() {this.revision++;return this.revision}
  async checkpoint(data) {
    const revision=this.revision,key=semanticKey(data,this.sourceDigest)
    let entry=this.entries.get(key),reused=Boolean(entry)
    if(!entry) {
      const output=await this.solve(data)
      const result=validateResult(data,output)
      entry={result:structuredClone(result),metrics:output.metrics,reference:output.reference}
      this.solves++;this.entries.set(key,entry)
      if(this.entries.size>this.limit)this.entries.delete(this.entries.keys().next().value)
    }
    return {key,revision,reused,staleDuringCompute:revision!==this.revision,...structuredClone(entry)}
  }
  authorizeReuse(artifact,currentData) {
    if(artifact.revision!==this.revision||artifact.staleDuringCompute||artifact.key!==semanticKey(currentData,this.sourceDigest))throw new Error('stale_research_artifact')
    validateResult(currentData,{candidate_ids:currentData.candidates.map(c=>c.id),result:artifact.result})
    return structuredClone(artifact.result)
  }
}
