import assert from 'node:assert/strict'
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x)
const key=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$/.test(x)

// Every dispatch is retryable from the durable ledger. A timeout never advances it.
// SQL serializes access closure before this worker; Storage writes remain fenced.
async function readyJob(request,{db,physical,onStage=()=>{}}) {
  const job=await readDeletionJob(request,{db,onStage})
  if(job.quarantine_debt===true)throw Error('privacy_quarantine_erasure_unconfirmed')
  onStage('physical_ready');await physical.ready()
  return job
}
// Shared read-only scope validation for local and hosted operator inspection.
export async function readDeletionJob(request,{db,onStage=()=>{}}) {
  onStage('request_validation')
  assert.ok(uuid(request),'privacy_request_required')
  onStage('job_lookup')
  const job=await db('privacy_job',request)
  onStage('job_validation')
  assert.equal(job.request,request,'privacy_request_mismatch')
  assert.ok(uuid(job.user),'privacy_identity_required')
  assert.ok(['queued','retention_review'].includes(job.state),'privacy_state_rejected')
  assert.ok(Array.isArray(job.objects)&&job.objects.length<=10000,'privacy_objects_rejected')
  if(Object.hasOwn(job,'quarantine_debt'))assert.equal(typeof job.quarantine_debt,'boolean','privacy_quarantine_scope_rejected')
  assert.equal(new Set(job.objects.map(o=>o.key)).size,job.objects.length,'privacy_objects_rejected')
  for(const object of job.objects)assert.ok(key(object.key)&&typeof object.verified==='boolean','privacy_object_rejected')
  return job
}
// Same guards as the worker; no Auth/Storage calls, file probes or ledger writes.
// The concrete privacy_job adapter enforces a read-only SQL transaction.
export async function inspectDeletion(request,deps) {
  await readyJob(request,deps)
  return {pre_erasure_checks:'passed',auth_dispatch:'not_reached',storage_dispatch:'not_reached',physical_absence:'not_checked'}
}
export async function processDeletion(request,{db,storage,auth,physical,onStage=()=>{},renewLease=async()=>{}}) {
  const job=await readyJob(request,{db,physical,onStage})
  // Auth soft deletion preserves foreign-key evidence, clears identity credentials,
  // removes MFA factors and revokes sessions through GoTrue's supported admin API.
  // Even a retry must independently confirm identity/session erasure in final SQL.
  onStage('auth_soft_delete');await renewLease();await auth.softDelete(job.user)
  for(const object of job.objects) {
    // Recheck even previously acknowledged keys: durable evidence is not a cache
    // of current absence. Storage API 404 alone is never physical-object proof.
    onStage('storage_remove');await renewLease();await storage.remove(object.key)
    onStage('physical_absence');await renewLease();assert.equal(await physical.absent(object.key),true,'privacy_physical_absence_unconfirmed')
    onStage('object_verification');await renewLease();await db('privacy_object_verified',request,object.key)
  }
  onStage('finish_operational');await renewLease()
  const result=await db('privacy_finish_operational',request)
  onStage('completion_validation')
  assert.deepEqual(result,{state:'retention_review',erasure_complete:false},'privacy_completion_rejected')
  return result
}

// Key and URL supplied only by the existing verified local server runtime.
export function createPrivacyAuth(key,request=fetch) {
  assert.ok(typeof key==='string'&&key.length>20,'privacy_server_key_required')
  return {async softDelete(id) {
    assert.ok(uuid(id),'privacy_identity_required')
    const response=await request(`http://127.0.0.1:56321/auth/v1/admin/users/${id}`,{
      method:'DELETE',headers:{apikey:key,Authorization:`Bearer ${key}`,'Content-Type':'application/json'},
      body:JSON.stringify({should_soft_delete:true}),redirect:'error',signal:AbortSignal.timeout(10000),
    })
    if(!response.ok)throw Error('privacy_auth_erasure_unconfirmed')
    // Do not log, persist or relay Auth response bodies.
    await response.body?.cancel()
  }}
}
