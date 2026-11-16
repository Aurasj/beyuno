import test from 'node:test'
import assert from 'node:assert/strict'
import {edgeSchedulePlan,prepareEdgeScheduleSql} from '../scripts/supabase-edge/schedule.mjs'

test('privacy queue schedule is bounded, credential-indirected and inactive',()=>{
 const plan=edgeSchedulePlan({matching:true,cleanup:true,privacy:true})
 assert.equal(plan.jobs.length,3)
 const privacy=plan.jobs.find(job=>job.name==='beyuno-edge-privacy')
 assert.deepEqual(privacy,{name:'beyuno-edge-privacy',schedule:'* * * * *',url:'https://exampleprojectrefabc.supabase.co/functions/v1/beyuno-privacy',method:'POST',body:'{}',vaultSecret:'beyuno_edge_privacy_token',enabled:false,automaticRetry:false})
 const sql=prepareEdgeScheduleSql(plan)
 assert.match(sql,/cron\.schedule\('beyuno-edge-privacy'/)
 assert.match(sql,/vault\.decrypted_secrets where name='beyuno_edge_privacy_token'/)
 assert.match(sql,/cron\.alter_job\(job_id,active:=false\)/)
 assert.match(sql,/current_setting\('beyuno\.edge_schedule_approved',true\) is distinct from 'one-approved-installation'/)
 assert.match(sql,/EDGE_SCHEDULE_SECRET_METADATA_EXPOSED/)
 assert.equal(plan.jobs.some(job=>job.enabled),false)
 assert.throws(()=>edgeSchedulePlan({privacy:'true'}))
})

test('the scheduler delegates cutoff and matching idempotency to the database worker contract',()=>{
 const plan=edgeSchedulePlan({matching:true,cleanup:true,privacy:true})
 assert.ok(plan.jobs.every(job=>job.automaticRetry===false))
 assert.ok(plan.jobs.every(job=>job.schedule==='* * * * *'))
 // SQL remains the sole authority for Europe/Bucharest enrollment cutoff;
 // this scheduler does not encode local clock arithmetic or publish itself.
 assert.ok(plan.jobs.some(job=>job.name==='beyuno-edge-matching'))
})
