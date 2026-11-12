import {createPrivateKey,sign,createHash,randomUUID} from 'node:crypto'
import {graphFor,validateResult} from '../matching-worker-core.mjs'
import {enumerateOptima} from '../matching-oracle.mjs'
import {buildCompatibilityGraph} from '../../src/matching/compatibility'
export const canonicalSolverEndpoint='https://beyuno.example.invalid/.netlify/functions/beyuno-solver'
const hash=v=>createHash('sha256').update(v).digest('hex')
export function createDelegatedSolver(get,version,{request=fetch,now=Date.now,endpoint=canonicalSolverEndpoint}={}){
 let key
 function ready(){
  if(endpoint!==canonicalSolverEndpoint&&!/^https:\/\/[a-f0-9]{24}--beyuno\.netlify\.invalid\/\.netlify\/functions\/beyuno-solver$/.test(endpoint))throw Error('EDGE_SOLVER_ENDPOINT_REJECTED')
  if(get('BEYUNO_EDGE_SOLVER_MODE')!=='netlify-signed')throw Error('EDGE_SOLVER_MODE_REQUIRED')
  const jwk=JSON.parse(get('BEYUNO_EDGE_SOLVER_PRIVATE_KEY')??'null')
  if(!jwk||jwk.kty!=='OKP'||jwk.crv!=='Ed25519'||!jwk.d)throw Error('EDGE_SOLVER_KEY_REQUIRED')
  key=createPrivateKey({key:jwk,format:'jwk'})
 }
 async function solve(data,{timeoutMs=25000}={}){
  ready()
  if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>25000)throw Error('solver_budget')
  const graph=graphFor(data)
  // Retain the independent compatibility check from the existing worker.
  const users=data.candidates.map(c=>({id:c.id,name:'Synthetic',age:c.age,gender:c.gender,onboardingCompleted:true,preferencesCompleted:true,matchingActive:true,hasActiveDailyMatch:false,safetyExcluded:false,
   preferences:{preferred_genders:c.preferred_genders,min_age:c.min_age,max_age:c.max_age,relationship_intention:c.intention},waitingDays:c.waitingDays,blockedIds:c.excluded_ids,connectionIds:[],previousMatchIds:[],temporaryIntentionFlexibility:{approved:c.flex,roundId:data.round_id}}))
  if(JSON.stringify(buildCompatibilityGraph(users,data.round_id).graph.edges)!==JSON.stringify(graph.edges))throw Error('compatibility_disagreement')
  const aliases=new Map(graph.vertices.map((v,i)=>[v.id,'v'+String(i).padStart(4,'0')]))
  const reverse=new Map([...aliases].map(([id,alias])=>[alias,id]))
  const anonymous={vertices:graph.vertices.map(v=>({...v,id:aliases.get(v.id)})),edges:graph.edges.map(e=>e.map(id=>aliases.get(id)))}
  const id=randomUUID(),body=JSON.stringify({id,version,expires:now()+30000,graph:anonymous})
  const signature=sign(null,Buffer.from(body),key).toString('base64url')
  // One fixed HTTPS call; no automatic retries, URLs, private credentials or
  // participant identities are supplied to Netlify. The proposal is revalidated.
  const r=await request(endpoint,{method:'POST',headers:{'Content-Type':'application/json','X-Beyuno-Signature':signature},body,redirect:'error',signal:AbortSignal.timeout(timeoutMs)})
  if(r.status!==200){await r.body?.cancel();throw Error('solver_compute_unconfirmed')}
  const parts=[];let size=0,value
  try{for await(const part of r.body){size+=part.length;if(size>65536)throw Error('solver_output_limit');parts.push(Buffer.from(part))}value=JSON.parse(Buffer.concat(parts).toString())}
  finally{for(const p of parts)p.fill(0)}
  if(value.code!=='SOLVER_COMPUTED'||value.id!==id||value.version!==version||value.graph_hash!==hash(JSON.stringify(anonymous))||!Array.isArray(value.result?.pairs))throw Error('solver_compute_unconfirmed')
  const result={...value.result,pairs:value.result.pairs.map(pair=>pair.map(alias=>reverse.get(alias)))}
  const envelope={candidate_ids:data.candidates.map(c=>c.id),result,reference:'not_run'}
  validateResult(data,envelope)
  if(graph.vertices.length<=12){const oracle=enumerateOptima(graph);if(JSON.stringify(oracle.pairs)!==JSON.stringify(result.pairs)||oracle.waiting!==result.waitingDaysServed||oracle.recent!==result.recentMatchesServed||oracle.scarcity!==result.scarcityScore)throw Error('oracle_disagreement');envelope.reference='independent_oracle_passed'}
  return envelope
 }
 solve.ready=ready
 return solve
}
