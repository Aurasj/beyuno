// Offline proposal-review aid ONLY. No runtime imports, network, filesystem,
// credentials, approval flags or business dispatch. Never an erasure verifier.
const fields=['processedObjects','quarantineObjects','deleteAcknowledgements','authenticatedAbsences','uncertainWrites','activeProcessing','cleanupDebt','fenceBefore','fenceAfter','inventoryComplete','inventoryUnique','accessRevoked','newWritesBlocked','authorityVerified','positiveControlPassed','lateWritesSettled','providerTermsReviewed','providerCoverageAssessmentRecorded','absenceSemantics']
const counts=fields.slice(0,9),booleans=fields.slice(9,-1)
function result(state,missing){return Object.freeze({mode:'offline_owner_review_only',observations:state,missing_controls:Object.freeze(missing),existing_evidence_contract:'unchanged',runtime_authority:false,approved:false,physical_erasure_verified:false,erasure_complete:false,business_dispatch:'not_reached'})}
export function reviewPhotoDeletionObservations(value){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==fields.length||Object.keys(value).some(k=>!fields.includes(k)))return result('invalid',['OBSERVATION_SCHEMA'])
 if(counts.some(k=>!Number.isSafeInteger(value[k])||value[k]<0||value[k]>10000)||booleans.some(k=>typeof value[k]!=='boolean')||!['typed_authenticated_not_found','generic_http_not_found','denied','present','unconfirmed'].includes(value.absenceSemantics))return result('invalid',['OBSERVATION_TYPES_OR_BOUNDS'])
 const total=value.processedObjects+value.quarantineObjects,missing=[]
 if(total<1||total>10000)return result('invalid',['PHOTO_SCOPE_OR_LIMIT'])
 const need=(ok,code)=>{if(!ok)missing.push(code)}
 need(value.inventoryComplete&&value.inventoryUnique,'EXACT_INVENTORY')
 need(value.accessRevoked&&value.newWritesBlocked,'REVOCATION_AND_WRITE_BARRIER')
 need(value.authorityVerified&&value.positiveControlPassed,'STORAGE_READ_AUTHORITY')
 need(value.fenceBefore>0&&value.fenceBefore===value.fenceAfter,'STABLE_FENCE')
 need(value.lateWritesSettled&&value.uncertainWrites===0&&value.activeProcessing===0,'SETTLED_WRITES_AND_PROCESSING')
 need(value.deleteAcknowledgements===total,'EXACT_DELETE_ACKNOWLEDGEMENTS')
 need(value.authenticatedAbsences===total&&value.absenceSemantics==='typed_authenticated_not_found','TYPED_AUTHORITATIVE_ABSENCE')
 need(value.cleanupDebt===0,'CLEANUP_DEBT')
 need(value.providerTermsReviewed&&value.providerCoverageAssessmentRecorded,'PROVIDER_DUE_DILIGENCE')
 return result(missing.length?'incomplete':'ready_for_policy_review',missing)
}
