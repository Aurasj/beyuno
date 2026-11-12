import test from 'node:test'
import assert from 'node:assert/strict'
import {loadTs} from './load-ts.mjs'
const {parseDeletionStatus}=await loadTs('../src/privacy/privacy-service.ts')
test('managed photo and operational stages remain separate from physical and whole-account erasure',()=>{
 const v=parseDeletionStatus({state:'queued',access_closed:true,operational_erasure_verified:false,application_photo_deletion_complete:true,managed_operational_processing_complete:true,physical_erasure_verified:false,erasure_complete:false})
 assert.equal(v.application_photo_deletion_complete,true);assert.equal(v.managed_operational_processing_complete,true)
 assert.equal(v.operational_erasure_verified,false);assert.equal(v.physical_erasure_verified,false);assert.equal(v.erasure_complete,false)
})
test('receipt parser rejects invented physical proof, whole-account completion and inconsistent stages',()=>{
 for(const p of [{physical_erasure_verified:true},{physical_erasure_verified:'false'},{erasure_complete:true},{managed_operational_processing_complete:true},{application_photo_deletion_complete:'true'}])assert.throws(()=>parseDeletionStatus({state:'queued',...p}),/privacy_response_unconfirmed/)
})
