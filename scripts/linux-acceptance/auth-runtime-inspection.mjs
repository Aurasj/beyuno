// No observer/browser/cleanup capability, SQL, fetch, Docker exec or lock acquisition.
import assert from 'node:assert/strict'
import {verifiedRuntime} from './runtime-readiness.mjs'
import {captureServices,serviceKinds} from './auth-artifacts.mjs'
import {PROJECT,API,hash} from './manifest.mjs'
import {createAuthDiagnostics} from './auth-diagnostics.mjs'
export async function inspectAuthRuntime({command,review,diagnostics=createAuthDiagnostics('auth_runtime_inspection'),runtime=verifiedRuntime,services=captureServices,signal}={}){
 diagnostics.check('input',()=>{assert.equal(command.command,'inspect-runtime');assert.equal(command.group,'auth');assert.equal(command.ownerAuthorized,'inspect-runtime:auth','OWNER_RUNTIME_APPROVAL_REQUIRED')})
 const checkReview=()=>diagnostics.check('reviewed_code',()=>{assert.match(command.reviewed??'',/^[a-f0-9]{64}$/);assert.equal(command.reviewed,review(),'REVIEW_CHANGED')})
 checkReview()
 const observed=await runtime({diagnostics,signal})
 diagnostics.check('runtime_identity',()=>{assert.equal(observed.project,PROJECT);assert.equal(observed.endpoint,API);assert.equal(observed.started,true);assert.equal(observed.smoke,'verified_clean');assert.equal(observed.pending,false);assert.match(observed.identity?.containerId,/^[a-f0-9]{64}$/);assert.match(observed.identity?.policyDigest,/^[a-f0-9]{64}$/);assert.ok(typeof observed.identity?.daemonId==='string'&&observed.identity.daemonId.length>=12)})
 const inventory=await diagnostics.checkAsync('service_inventory',()=>services({diagnostics,signal}))
 diagnostics.check('service_inventory',()=>{assert.deepEqual(inventory.map(s=>s.kind),serviceKinds);for(const s of inventory){assert.match(s.id,/^[a-f0-9]{64}$/);assert.match(s.imageId,/^sha256:[a-f0-9]{64}$/);assert.match(s.configurationDigest,/^[a-f0-9]{64}$/)}})
 const after=await runtime({diagnostics,signal});diagnostics.check('runtime_identity',()=>assert.deepEqual(after,observed,'RUNTIME_CHANGED'))
 const repeated=await diagnostics.checkAsync('service_inventory',()=>services({diagnostics,signal}))
 diagnostics.check('service_inventory',()=>assert.deepEqual(repeated,inventory,'SERVICE_EPOCH_CHANGED'));checkReview()
 return {mode:'auth-runtime-metadata-only',project:PROJECT,endpoint:API,reviewed:command.reviewed,runtimeReviewed:hash(inventory),databaseCleanliness:'not_verified',liveAuth:'not_dispatched',...diagnostics.report(true)}
}
