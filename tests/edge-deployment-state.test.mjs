import test from 'node:test'
import assert from 'node:assert/strict'
import accepted from '../deployment/supabase-edge/accepted-disabled-functions.json' with {type:'json'}
import {matchingDeploymentPlan} from '../scripts/supabase-edge/deployment-state.mjs'
const at=100000,snapshot=()=>({project:accepted.project,observedAt:at,functions:accepted.functions.map(f=>({name:f.name,id:f.id,version:f.version,status:f.status,verify_jwt:f.verify_jwt,ezbr_sha256:f.artifact_sha256}))})
test('unchanged source permits platform version refreshes without authorizing deployment or activation',()=>{
 const s=snapshot();for(const f of s.functions)f.version+=7
 const plan=matchingDeploymentPlan(s,{now:()=>at});assert.equal(plan.expectedNextVersion,s.functions.find(f=>f.name==='beyuno-matching').version+1);assert.equal(plan.requiresOwnerAuthorization,true);assert.equal(plan.businessActivation,'not_authorized');assert.equal(plan.secretNames,'must_be_verified_separately')
})
test('version counters never excuse code, ID, JWT, status, inventory or project drift',()=>{
 for(const patch of [{ezbr_sha256:'wrong'},{id:'other'},{verify_jwt:true},{status:'DEPLOYING'},{version:0},{version:NaN}]){const s=snapshot();Object.assign(s.functions[0],patch);assert.throws(()=>matchingDeploymentPlan(s,{now:()=>at}))}
 for(const change of [s=>{s.project='other'},s=>{s.functions.pop()},s=>{s.functions[1]=s.functions[0]},s=>{s.observedAt=at-60001},s=>{s.observedAt=at+1}]){const s=snapshot();change(s);assert.throws(()=>matchingDeploymentPlan(s,{now:()=>at}))}
})
test('operational email scheduling remains explicit, inactive, bounded and covered by the existing Vault/queue guards',async()=>{
 const {edgeSchedulePlan,prepareEdgeScheduleSql}=await import('../scripts/supabase-edge/schedule.mjs')
 assert.equal(edgeSchedulePlan().jobs.length,0)
 const p=edgeSchedulePlan({email:true});assert.equal(p.jobs.length,1);assert.equal(p.jobs[0].schedule,'*/5 * * * *');assert.equal(p.maxMonthlyTicks,8928);assert.equal(p.jobs[0].enabled,false);assert.equal(p.jobs[0].automaticRetry,false)
 const sql=prepareEdgeScheduleSql(p);assert.match(sql,/beyuno-email/);assert.match(sql,/active:=false/);assert.match(sql,/EDGE_SCHEDULE_SECRET_METADATA_EXPOSED/);assert.match(sql,/APPROVAL_REQUIRED/)
 assert.equal(edgeSchedulePlan({matching:true,cleanup:true,push:true,email:true}).maxMonthlyTicks,142848)
})
