// Memory-only synthetic inputs. Never imports database or fixture tooling.
import {writeFile} from 'node:fs/promises'
import {platform,arch,cpus,totalmem} from 'node:os'
import {runBoundedSolver} from './matching-worker-core.mjs'
import {loadTs} from '../tests/load-ts.mjs'
const results=[]
for(const n of [10,100]){
 const candidates=Array.from({length:n},(_,i)=>({id:`00000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`,age:30,gender:'non_binary',preferred_genders:['non_binary'],min_age:18,max_age:99,intention:'figuring_out',flex:false,excluded_ids:[],waitingDays:i%5,recentMatchCount:i%3}))
 const edges=candidates.flatMap((a,i)=>candidates.slice(i+1).map(b=>[a.id,b.id])),start=performance.now()
 try{const result=await runBoundedSolver({round_id:'capacity-only',candidates,edges});results.push({participants:n,edges:edges.length,status:'solved',pair_count:result.result.pairs.length,wall_ms:performance.now()-start,...result.metrics})}
 catch(error){results.push({participants:n,edges:edges.length,status:'bounded_failure',category:error.message,wall_ms:performance.now()-start})}
}
const {solveMaximumMatching}=await loadTs('../src/matching/scalable-solver.ts'),start=performance.now()
try{solveMaximumMatching({vertices:Array.from({length:1000},(_,i)=>({id:String(i),waitingDays:0,recentMatchCount:0})),edges:[]});throw Error('guard_not_enforced')}
catch(error){if(error.message!=='Synthetic matching supports at most 128 users.')throw error;results.push({participants:1000,status:'guard_rejected',wall_ms:performance.now()-start,solver_executed:false})}
const report={environment:{node:process.version,platform:platform(),arch:arch(),logical_cpus:cpus().length,total_memory_bytes:totalmem()},limits:{participant_guard:128,child_wall_ms:10000,v8_heap_mib:128},memory_note:'rss_bytes is a sample after solving, not peak RSS or an OS memory limit',results}
await writeFile('docs/beyuno-matching-capacity.json',JSON.stringify(report,null,2)+'\n')
console.log(JSON.stringify(report))
