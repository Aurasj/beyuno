// Explicit synthetic-only adapter. No production launcher or arbitrary SQL input.
import {pathToFileURL} from 'node:url'
import {contractSql} from './matching-operational.mjs'
import {q,operationalFixture,cleanupOperationalFixture} from './matching-operational-fixtures.mjs'
import {runDailyIteration} from './matching-daily-runner.mjs'
export function localAutomationBackend(){
 const json=async sql=>JSON.parse(await contractSql(sql))
 const n=value=>{if(!Number.isSafeInteger(value)||value<1)throw Error('invalid_fence');return value}
 return {
  tick:root=>{if(!root)throw Error('synthetic_scope_required');return json(`select private.matching_automation_tick(${q(root)});`)},
  claim:(r,w,s)=>json(`select private.operational_claim(${q(r)},${q(w)},${q(s)});`),
  store:(r,w,g,f,k,value)=>json(`select private.operational_store(${q(r)},${q(w)},${n(g)},${n(f)},${q(k)},${q(JSON.stringify(value))}::jsonb);`),
  publish:(r,w,g,f,k)=>json(`select private.operational_publish(${q(r)},${q(w)},${n(g)},${n(f)},${q(k)});`),
  failure:(r,g,f,c)=>contractSql(`select private.matching_record_failure(${q(r)},${n(g)},${n(f)},${q(c)});`),
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(process.argv.slice(2).join(' ')!=='--local-synthetic-automation shadow'){console.error('Explicit synthetic shadow mode required.');process.exitCode=1}
 else {try{const fixture=await operationalFixture();let result;try{result=await runDailyIteration({backend:localAutomationBackend(),root:fixture.round})}finally{await cleanupOperationalFixture(fixture)}console.log(JSON.stringify({status:result.status,synthetic_only:true,cleanup:true,production_enabled:false}))}catch{console.error('Synthetic automation stopped safely.');process.exitCode=1}}
}
