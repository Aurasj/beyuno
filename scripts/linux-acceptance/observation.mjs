// Evidence must come from a separately reviewed read-only observer, never a test's return value.
import assert from 'node:assert/strict'
import {PROJECT,API,hash} from './manifest.mjs'
export const counts=Object.freeze(['authUsers','authIdentities','authSessions','authRefreshTokens','authAuditEntries','authMfaFactors','authResiduals','mailMessages','applicationRows','fixtureScopes','disclosureRecords','photoOperations','moderationRecords','storageObjects','physicalObjects','activeBackendSessions'])
export const fingerprints=Object.freeze(['schemaDigest','migrationsDigest','seedDigest','controlsDigest'])
export function validateObservation(value,identity,baseline){
 assert.equal(value?.project,PROJECT,'PROJECT_REJECTED');assert.equal(value.endpoint,API,'ENDPOINT_REJECTED')
 assert.deepEqual(value.identity,identity,'RUNTIME_IDENTITY_REJECTED')
 assert.equal(value.readOnly,true,'READ_ONLY_EVIDENCE_REQUIRED')
 assert.equal(value.betaInitialized,false,'BETA_ACTIVATION_FORBIDDEN');assert.equal(value.productionEnabled,false,'PUBLICATION_FORBIDDEN')
 assert.equal(value.migrationCount,51,'MIGRATIONS_REJECTED')
 assert.deepEqual(Object.keys(value.counts??{}).sort(),[...counts].sort(),'COMPLETE_COUNTS_REQUIRED')
 for(const name of counts)assert.ok(Number.isSafeInteger(value.counts[name])&&value.counts[name]>=0,'COUNTS_REJECTED')
 for(const name of fingerprints){assert.match(value[name],/^[a-f0-9]{64}$/,'FINGERPRINT_REQUIRED');if(baseline)assert.equal(value[name],baseline[name],'CATALOG_OR_SEAL_CHANGED')}
 for(const name of ['users','objects','resources','physicalKeys'])assert.ok(Array.isArray(value[name]),'INVENTORY_REQUIRED')
 assert.equal(value.users.length,value.counts.authUsers,'AUTH_INVENTORY_INCOMPLETE')
 assert.equal(value.objects.length,value.counts.storageObjects,'STORAGE_INVENTORY_INCOMPLETE')
 assert.equal(value.physicalKeys.length,value.counts.physicalObjects,'PHYSICAL_INVENTORY_INCOMPLETE')
 assert.equal(new Set(value.physicalKeys).size,value.physicalKeys.length,'DUPLICATE_OBJECT')
 assert.equal(value.unownedRows,0,'UNOWNED_DATA_REJECTED')
 assert.ok(Number.isFinite(Date.parse(value.observedAt)),'OBSERVATION_TIME_REQUIRED')
 return value
}
export function assertClean(value,identity,baseline){
 validateObservation(value,identity,baseline)
 assert.ok(counts.every(name=>value.counts[name]===0),'ZERO_BASELINE_REQUIRED')
 assert.equal(value.resources.length,0,'ZERO_FIXTURES_REQUIRED')
 assert.equal(value.physicalKeys.length,0,'PHYSICAL_CLEANUP_UNCONFIRMED')
 assert.equal(value.dispatchQuiescent,true,'DISPATCH_QUIESCENCE_UNCONFIRMED')
 return {fingerprints:Object.fromEntries(fingerprints.map(name=>[name,value[name]])),digest:hash(value)}
}
