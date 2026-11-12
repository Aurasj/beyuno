// Synthetic-only local compatibility proof. Never use as a production endpoint.
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
export function localProof(request){
  const u=new URL(request.url)
  return process.env.BEYUNO_NETLIFY_PROOF==='local-only'&&!process.env.NETLIFY&&!process.env.AWS_LAMBDA_FUNCTION_NAME
    &&['localhost','127.0.0.1'].includes(u.hostname)&&request.method==='POST'
}
export const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}})
export function metrics(start,cpu){
  const usage=process.cpuUsage(cpu)
  return {elapsed_ms:performance.now()-start,parent_cpu_ms:(usage.user+usage.system)/1000,
    parent_rss_bytes:process.memoryUsage().rss,parent_lifetime_max_rss_kib:process.resourceUsage().maxRSS}
}
export function syntheticGraph(size){
  if(![0,4,12,26,64,128].includes(size))throw Error('synthetic_size')
  const candidates=Array.from({length:size},(_,i)=>({id:`00000000-0000-4000-8000-${(i+1).toString(16).padStart(12,'0')}`,
    age:30,gender:'non_binary',preferred_genders:['non_binary'],min_age:18,max_age:100,intention:'figuring_out',flex:false,
    excluded_ids:[],waitingDays:i%5,recentMatchCount:i%3}))
  return {schema:'operational-v1',policy:'phase-4.0-operational',deadline_policy:'daily-fixed-expiration-v2',
    round_id:'ffffffff-ffff-4fff-8fff-ffffffffffff',round_date:'2099-01-01',capacity:128,
    roster_count:size,eligible_count:size,candidates,
    edges:candidates.flatMap((a,i)=>candidates.slice(i+1).map(b=>[a.id,b.id]))}
}
// Proof package integrity only, not a production proposal/release identity.
export async function packageDigest(){
  const paths=['scripts/matching-worker-core.mjs','scripts/matching-worker-solver.mjs','scripts/matching-oracle.mjs',
    'src/matching/scalable-solver.ts','src/matching/compatibility.ts','tests/load-ts.mjs','package-lock.json']
  const h=createHash('sha256')
  for(const p of paths){h.update(p);h.update(await readFile(new URL('../../'+p,import.meta.url)))}
  return h.digest('hex')
}
