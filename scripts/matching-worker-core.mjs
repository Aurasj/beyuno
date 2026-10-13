import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
export const hash=text=>createHash('sha256').update(text).digest('hex')
export const compare=(a,b)=>a<b?-1:a>b?1:0
export function decodeManifest(claim) {
  if(typeof claim.payload_text!=='string'||Buffer.byteLength(claim.payload_text)>1_000_000||hash(claim.payload_text)!==claim.digest) throw new Error('manifest_integrity')
  const d=JSON.parse(claim.payload_text)
  if(d.schema!=='shadow-v1'||d.policy!=='phase-2.4-shadow'||!Array.isArray(d.candidates)||!Array.isArray(d.edges)||d.eligible_count!==d.candidates.length||d.roster_count<d.eligible_count) throw new Error('manifest_shape')
  if(d.deadline_policy!==undefined&&d.deadline_policy!=='daily-fixed-expiration-v2')throw new Error('deadline_policy')
  if(!Number.isInteger(d.capacity)||d.capacity<1||d.capacity>26||d.candidates.length>d.capacity||d.candidates.length>128) throw new Error('capacity')
  const ids=d.candidates.map(c=>c.id)
  if(ids.some(id=>!/^[-0-9a-f]{36}$/.test(id))||new Set(ids).size!==ids.length||JSON.stringify([...ids].sort(compare))!==JSON.stringify(ids)) throw new Error('candidate_integrity')
  for(const c of d.candidates) if(!Number.isSafeInteger(c.waitingDays)||c.waitingDays<0||!Number.isInteger(c.recentMatchCount)||c.recentMatchCount<0||c.recentMatchCount>7) throw new Error('fairness_integrity')
  const seen=new Set()
  for(const e of d.edges) {
    if(!Array.isArray(e)||e.length!==2||e[0]>=e[1]||!ids.includes(e[0])||!ids.includes(e[1])||seen.has(JSON.stringify(e))) throw new Error('edge_integrity')
    seen.add(JSON.stringify(e))
  }
  return d
}
export function graphFor(d) {return {vertices:d.candidates.map(c=>({id:c.id,waitingDays:c.waitingDays,recentMatchCount:c.recentMatchCount})),edges:d.edges}}
export function validateResult(d,envelope) {
  if(!envelope||JSON.stringify(envelope.candidate_ids)!==JSON.stringify(d.candidates.map(c=>c.id))) throw new Error('missing_candidates')
  const r=envelope.result
  if(!r||!Array.isArray(r.pairs)||Object.keys(r).sort().join(',')!=='pairs,recentMatchesServed,scarcityScore,waitingDaysServed') throw new Error('result_shape')
  const edges=new Set(d.edges.map(e=>JSON.stringify(e))),used=new Set(),degree=new Map(d.candidates.map(c=>[c.id,0]))
  for(const [a,b] of d.edges) {degree.set(a,degree.get(a)+1);degree.set(b,degree.get(b)+1)}
  let previous=''
  for(const p of r.pairs) {
    const key=JSON.stringify(p)
    if(!edges.has(key)||used.has(p[0])||used.has(p[1])||key<=previous) throw new Error('invalid_pair')
    previous=key;used.add(p[0]);used.add(p[1])
  }
  const matched=d.candidates.filter(c=>used.has(c.id))
  const wait=matched.reduce((n,c)=>n+c.waitingDays,0),recent=matched.reduce((n,c)=>n+c.recentMatchCount,0)
  const scarcity=matched.reduce((n,c)=>n+d.candidates.length-degree.get(c.id),0)
  if(wait!==r.waitingDaysServed||recent!==r.recentMatchesServed||scarcity!==r.scarcityScore) throw new Error('objective_mismatch')
  return r
}
export function runBoundedSolver(data,{timeoutMs=10000,childPath=fileURLToPath(new URL('./matching-worker-solver.mjs',import.meta.url))}={}) {
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,['--max-old-space-size=128',childPath],{stdio:['pipe','pipe','pipe'],env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot}})
    let out='',bytes=0,failed=false
    const fail=category=>{if(failed)return;failed=true;child.kill();reject(new Error(category))}
    const timer=setTimeout(()=>fail('solver_timeout'),timeoutMs)
    child.on('error',()=>fail('solver_process'))
    child.stdout.on('data',chunk=>{bytes+=chunk.length;if(bytes>65536)fail('solver_output_limit');else out+=chunk})
    // Never forward untrusted exception text or candidate data into logs.
    child.stderr.on('data',()=>{})
    child.on('close',code=>{clearTimeout(timer);if(failed)return;if(code!==0)return fail('solver_exit');try{resolve(JSON.parse(out))}catch{fail('solver_output_invalid')}})
    child.stdin.on('error',()=>fail('solver_input'))
    child.stdin.end(JSON.stringify(data))
  })
}
