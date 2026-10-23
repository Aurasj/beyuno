// Read-only audit retention and artifact absence proofs; never deletes evidence.
import assert from 'node:assert/strict'
import {validateObservation,counts} from './observation.mjs'
import {hash,freeze} from './manifest.mjs'
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
export function auditCertificate(observation,certificate){
 assert.ok(Array.isArray(observation.auditEvidence),'AUDIT_INVENTORY_REQUIRED')
 assert.equal(observation.auditEvidence.length,observation.counts.authAuditEntries,'AUDIT_INVENTORY_INCOMPLETE')
 const ids=new Set()
 const records=observation.auditEvidence.map(row=>{
  assert.match(row.id,uuid);assert.match(row.digest,/^[a-f0-9]{64}$/)
  assert.ok(!ids.has(row.id),'DUPLICATE_AUDIT');ids.add(row.id)
  assert.ok(certificate.accounts.some(a=>a.id===row.actorId),'FOREIGN_AUDIT_REJECTED')
  assert.ok(Date.parse(row.createdAt)>=Date.parse(certificate.startedAt)&&Date.parse(row.createdAt)<=Date.parse(observation.observedAt),'STALE_AUDIT_REJECTED')
  return {id:row.id,actorId:row.actorId,createdAt:row.createdAt,digest:row.digest}
 }).sort((a,b)=>a.id.localeCompare(b.id))
 return freeze({records,digest:hash(records)})
}
export function assertAuthAbsence(observation,identity,baseline,retained){
 validateObservation(observation,identity,baseline)
 assert.equal(retained.digest,hash(retained.records),'AUDIT_CERTIFICATE_REJECTED')
 assert.deepEqual(observation.auditEvidence?.map(row=>({id:row.id,actorId:row.actorId,createdAt:row.createdAt,digest:row.digest})).sort((a,b)=>a.id.localeCompare(b.id)),retained.records,'AUDIT_EVIDENCE_CHANGED')
 assert.equal(observation.counts.authAuditEntries,retained.records.length,'AUDIT_INVENTORY_INCOMPLETE')
 for(const name of counts.filter(n=>n!=='authAuditEntries'))assert.equal(observation.counts[name],0,'AUTH_CLEANUP_INCOMPLETE')
 for(const name of ['users','objects','resources','physicalKeys'])assert.deepEqual(observation[name],[],'AUTH_ORPHAN_REJECTED')
 assert.equal(observation.dispatchQuiescent,true,'DISPATCH_QUIESCENCE_UNCONFIRMED')
 return {cleanup:'independently_verified',retainedAudit:retained.digest,digest:hash(observation)}
}
