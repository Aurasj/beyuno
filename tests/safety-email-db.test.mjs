import test from 'node:test'
import assert from 'node:assert/strict'
import {safetyFixture,cleanupSafetyFixture,safetyDecision,safetySql,owner,q} from '../scripts/safety-fixtures.mjs'
import {photoPreservation} from '../scripts/private-photo/fixtures.mjs'
test('backend email outbox lease fencing and retries',{skip:process.env.RUN_SAFETY_DB!=='1',timeout:60000},async t=>{
 const before=await photoPreservation();assert.equal(await owner('select count(*) from private.safety_email_outbox;'),'0','no_existing_delivery_jobs_required')
 const f=await safetyFixture()
 try{
  await safetyDecision(f,'24h')
  await t.test('only the dedicated backend may claim; no browser or service-key table access',async()=>{
   for(const role of ['anon','authenticated','service_role','matching_contract_worker'])await assert.rejects(owner(`set local role ${role};select private.safety_email_claim();`),/42501/)
  })
  const claim=async time=>JSON.parse(await owner(safetySql(f,'set local role safety_email_backend;select private.safety_email_claim();',{time})))
  const [job]=await claim();assert.ok(job?.id&&job?.token)
  await t.test('leased jobs are not reclaimed before the deadline and wrong fencing tokens fail',async()=>{
   assert.deepEqual(await claim(),[])
   await assert.rejects(owner(`set local role safety_email_backend;select private.safety_email_finish(${q(job.id)},gen_random_uuid(),true);`),/40001/)
  })
  await t.test('expired lease rotates token; successful acknowledgement is durable and idempotent',async()=>{
   const time=await owner(`select to_char(lease_until at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS')||'Z' from private.safety_email_outbox where id=${q(job.id)};`)
   const [retry]=await claim(time);assert.equal(retry.id,job.id);assert.notEqual(retry.token,job.token)
   await assert.rejects(owner(`set local role safety_email_backend;select private.safety_email_finish(${q(job.id)},${q(job.token)},true);`),/40001/)
   const finish=`set local role safety_email_backend;select private.safety_email_finish(${q(job.id)},${q(retry.token)},true);`
   await owner(safetySql(f,finish,{time}));await owner(safetySql(f,finish,{time}))
   assert.deepEqual(await claim(time),[])
   assert.equal(await owner(`select state from private.safety_email_outbox where id=${q(job.id)};`),'delivered')
  })
  await t.test('provider failures retry at most five times and become visibly failed, without an actual email send',async()=>{
   await safetyDecision(f,'7d',{reason:'privacy'})
   for(let attempt=1;attempt<=5;attempt++){
    const jobs=await claim();assert.equal(jobs.length,1);const pending=jobs[0]
    await owner(safetySql(f,`set local role safety_email_backend;select private.safety_email_finish(${q(pending.id)},${q(pending.token)},false);`))
    assert.equal(await owner(`select state from private.safety_email_outbox where id=${q(pending.id)};`),attempt===5?'failed':'pending')
   }
   assert.equal((await claim()).length,0)
  })
 }finally{await cleanupSafetyFixture(f)}
 if(JSON.stringify(before)!==JSON.stringify(await photoPreservation()))throw Error('strict_protected_preservation_failed')
})
