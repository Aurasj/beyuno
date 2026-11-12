import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {reviewPhotoDeletionObservations as review} from '../scripts/photo-erasure-review/observations.mjs'
const complete=()=>({processedObjects:3,quarantineObjects:2,deleteAcknowledgements:5,authenticatedAbsences:5,uncertainWrites:0,activeProcessing:0,cleanupDebt:0,fenceBefore:7,fenceAfter:7,inventoryComplete:true,inventoryUnique:true,accessRevoked:true,newWritesBlocked:true,authorityVerified:true,positiveControlPassed:true,lateWritesSettled:true,providerTermsReviewed:true,providerCoverageAssessmentRecorded:true,absenceSemantics:'typed_authenticated_not_found'})
test('complete proposed observations NEVER approve or satisfy physical-erasure contract',()=>{const v=complete(),before=JSON.stringify(v),r=review(v);assert.equal(r.observations,'ready_for_policy_review');assert.equal(r.runtime_authority,false);assert.equal(r.approved,false);assert.equal(r.physical_erasure_verified,false);assert.equal(r.erasure_complete,false);assert.equal(r.business_dispatch,'not_reached');assert.equal(JSON.stringify(v),before);assert.ok(Object.isFrozen(r));assert.ok(Object.isFrozen(r.missing_controls))})
for(const [name,patch,code]of [
 ['partial inventory',{inventoryComplete:false},'EXACT_INVENTORY'],
 ['duplicate inventory',{inventoryUnique:false},'EXACT_INVENTORY'],
 ['session access not revoked',{accessRevoked:false},'REVOCATION_AND_WRITE_BARRIER'],
 ['new writes still allowed',{newWritesBlocked:false},'REVOCATION_AND_WRITE_BARRIER'],
 ['expired or wrong storage authority',{authorityVerified:false},'STORAGE_READ_AUTHORITY'],
 ['permission denial masquerading as absence',{positiveControlPassed:false},'STORAGE_READ_AUTHORITY'],
 ['revision changed during delete',{fenceAfter:8},'STABLE_FENCE'],
 ['unknown PUT acknowledgement',{uncertainWrites:1},'SETTLED_WRITES_AND_PROCESSING'],
 ['expired lease with unsettled write',{lateWritesSettled:false},'SETTLED_WRITES_AND_PROCESSING'],
 ['in-flight processing',{activeProcessing:1},'SETTLED_WRITES_AND_PROCESSING'],
 ['delete success without full coverage',{deleteAcknowledgements:4},'EXACT_DELETE_ACKNOWLEDGEMENTS'],
 ['unacknowledged absence',{authenticatedAbsences:4},'TYPED_AUTHORITATIVE_ABSENCE'],
 ['generic gateway404',{absenceSemantics:'generic_http_not_found'},'TYPED_AUTHORITATIVE_ABSENCE'],
 ['bucket denial',{absenceSemantics:'denied'},'TYPED_AUTHORITATIVE_ABSENCE'],
 ['uncertain cleanup debt',{cleanupDebt:1},'CLEANUP_DEBT'],
 ['unreviewed provider contract',{providerTermsReviewed:false},'PROVIDER_DUE_DILIGENCE'],
 ['unassessed partial file or retention coverage',{providerCoverageAssessmentRecorded:false},'PROVIDER_DUE_DILIGENCE']
])test(name+' remains incomplete and fail-closed',()=>{const r=review({...complete(),...patch});assert.equal(r.observations,'incomplete');assert.ok(r.missing_controls.includes(code));assert.equal(r.runtime_authority,false);assert.equal(r.physical_erasure_verified,false)})
test('rejects malformed counts, boolean coercion and out-of-scope data without echoing values',()=>{for(const v of [null,[],{}, {...complete(),processedObjects:0,quarantineObjects:0},{...complete(),activeProcessing:-1},{...complete(),fenceBefore:NaN},{...complete(),cleanupDebt:Infinity},{...complete(),processedObjects:10001},{...complete(),processedObjects:0.5},{...complete(),inventoryComplete:'true'},{...complete(),password:'SYNTHETIC_PRIVATE_VALUE'},{...complete(),absenceSemantics:'SYNTHETIC_PRIVATE_VALUE'}]){const r=review(v);assert.equal(r.observations,'invalid');assert.doesNotMatch(JSON.stringify(r),/SYNTHETIC_PRIVATE_VALUE|password/);assert.equal(r.runtime_authority,false)}})
test('proposal is inert, unapproved and explicit about physical/cryptographic limits',async()=>{const p=JSON.parse(await readFile('scripts/photo-erasure-review/owner-policy-proposal.json'));assert.equal(p.approved,false);assert.equal(p.installable,false);assert.equal(p.account_erasure_complete_authorised,false);assert.equal(p.live_photo_activation_authorised,false);assert.equal(p.crypto_erasure_recommended_for_this_release,false);assert.equal(p.escalation_is_not_physical_erasure_deadline,true)})
