import assert from 'node:assert/strict'

const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value)
const stages=new Set(['request_validation','job_lookup','auth_soft_delete','storage_remove','physical_absence','object_verification','finish_operational'])

// One bounded item per invocation. Queue state is durable; worker exceptions
// are mapped to fixed codes and never copied into logs or database evidence.
export async function processPrivacyQueueTick({claimNext,renew,process,complete,fail,onStage=()=>{}}){
  const claim=await claimNext()
  if(claim===null)return {state:'idle',processed:0}
  assert.ok(claim&&uuid(claim.request)&&uuid(claim.claim)&&Number.isSafeInteger(claim.fence)&&claim.fence>0&&Number.isInteger(claim.attempt)&&claim.attempt>=1&&claim.attempt<=8,'privacy_claim_rejected')
  let stage='request_validation'
  const extend=async()=>{if(await renew(claim)!==true)throw Object.assign(new Error('privacy_lease_lost'),{code:'LEASE_LOST'});return true}
  try{
    const result=await process(claim.request,{claim,renew:extend,onStage:value=>{if(stages.has(value)){stage=value;onStage(value)}}})
    if(result?.state!=='retention_review'||result.erasure_complete!==false)throw Object.assign(new Error('privacy_disposition_rejected'),{code:'DISPOSITION'})
    await complete(claim)
    return {state:'retention_review',queue_disposition:'awaiting_retention_review',erasure_complete:false,processed:1}
  }catch(error){
    const failure=error?.code==='LEASE_LOST'?'database_unconfirmed':error?.code==='EVIDENCE'?'evidence_unconfirmed':error?.code==='DEPENDENCY'?'dependency_unavailable':'operation_unconfirmed'
    try{
      const disposition=await fail(claim,{stage:stages.has(stage)?stage:'request_validation',failure})
      if(!['retry','needs_review'].includes(disposition?.state))throw new Error('privacy_failure_disposition_rejected')
      return {state:disposition.state,queue_disposition:disposition.state==='needs_review'?'manual_review_required':'retry_scheduled',processed:1}
    }catch{
      // The lease will expire and be reclaimed safely; do not claim a retry was
      // durably scheduled when its acknowledgement is uncertain.
      return {state:'unconfirmed',queue_disposition:'lease_expiry_recovery_required',processed:1}
    }
  }
}
