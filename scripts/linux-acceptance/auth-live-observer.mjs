import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {baselineSql} from './auth-observer.mjs'
import {enrollmentScope,postEnrollmentSql,verifyPostEnrollment} from './auth-snapshot.mjs'
import {establishQuiescence} from './auth-quiescence.mjs'
import {checked,checkedAsync} from './auth-diagnostics.mjs'
import {PROJECT,API,hash,freeze} from './manifest.mjs'
import {counts,assertClean,validateObservation,fingerprints} from './observation.mjs'
export function createAuthObserver({journal,boundary,migrations,probe,mail,browserState,inspectServices,services,catalogDigest,wait,diagnostics}){
 let directoryAnchor
 return async function observe({nonce=randomUUID(),signal}={}){
  const runtime=await checkedAsync(diagnostics,'runtime_identity',()=>boundary.inspectRuntime()),initial=journal.read(),run=initial.current
  const baseline=run.events.find(e=>e.kind==='baseline')?.data.fingerprints
  async function sample(){
   await checkedAsync(diagnostics,'service_inventory',async()=>assert.deepEqual(await inspectServices({signal,diagnostics}),services,'SERVICE_EPOCH_CHANGED'))
   const current=journal.read(),scope=baseline?enrollmentScope(current):null
   const inputs=baseline?null:await checkedAsync(diagnostics,'database_inputs',migrations)
   const sql=checked(diagnostics,'database_prepare',()=>baseline?postEnrollmentSql(scope,nonce):baselineSql(inputs,nonce))
   const database=await checkedAsync(diagnostics,'database_catalog',()=>boundary.readDatabase({runtime,sql,nonce,signal}))
   checked(diagnostics,'database_catalog',()=>{
   assert.equal(database.nonce,nonce,'FRESH_OBSERVATION_REQUIRED');assert.equal(database.readOnly,true);assert.equal(database.database,'postgres')
   assert.equal(database.schemaDigest,catalogDigest,'CATALOG_ANCHOR_CHANGED')
   if(baseline)verifyPostEnrollment(database,scope,baseline)
   else assert.equal(database.zeroBaseline,true,'ZERO_BASELINE_REQUIRED')
   })
   // SQL must establish no unrelated users/logical objects BEFORE physical probing.
   const storage=await checkedAsync(diagnostics,'physical_storage',async()=>{
    const value=await probe.storage({signal});assert.equal(value.empty,true,'PHYSICAL_STORAGE_ABSENCE_REQUIRED')
    directoryAnchor??=run.events.find(e=>e.kind==='baseline')?.data.physicalDirectoryDigest??value.directoryDigest
    assert.equal(value.directoryDigest,directoryAnchor,'STORAGE_DIRECTORY_CHANGED');return value
   })
   const mailProof=await checkedAsync(diagnostics,'mailpit',()=>mail.inventory({signal})),smtpActive=await checkedAsync(diagnostics,'smtp_activity',()=>probe.smtp({signal}))
   return {database,storage,mail:mailProof,smtpActive,servicesDigest:hash(services)}
  }
  const proof=await checkedAsync(diagnostics,'background_quiescence',()=>establishQuiescence({journal,sample,browserState,signal,...(wait?{wait}:{})}))
  const db=proof.database
  const value={project:PROJECT,endpoint:API,identity:runtime.identity,readOnly:true,observedAt:db.observedAt??new Date().toISOString(),nonce,
   ...Object.fromEntries(fingerprints.map(k=>[k,db[k]])),migrationCount:51,betaInitialized:false,productionEnabled:false,unownedRows:0,
   users:db.users??[],auditEvidence:db.auditEvidence??[],objects:[],physicalKeys:[],resources:proof.mail.resources,
   counts:{...Object.fromEntries(counts.map(k=>[k,0])),...(db.databaseCounts??{}),mailMessages:proof.mail.resources.length},
   dispatchQuiescent:true,physicalDirectoryDigest:proof.storage.directoryDigest,quiescenceDigest:proof.quiescenceDigest,servicesDigest:proof.servicesDigest}
  await checkedAsync(diagnostics,'runtime_identity',async()=>assert.deepEqual(await boundary.inspectRuntime(),runtime,'OBSERVER_RUNTIME_CHANGED'))
  checked(diagnostics,'final_verification',()=>{validateObservation(value,runtime.identity,baseline);if(!baseline)assertClean(value,runtime.identity)})
  return freeze(value)
 }
}
