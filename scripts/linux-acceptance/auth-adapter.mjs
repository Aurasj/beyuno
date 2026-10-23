// Concrete, statically enrolled Auth-only adapter. Construction performs no I/O.
import assert from 'node:assert/strict'
import {createAuthDriver} from '../../tests/linux-e2e/auth.e2e.mjs'
import {createAuthReadBoundary} from './auth-runtime.mjs'
import {captureServices,createArtifactProbe} from './auth-artifacts.mjs'
import {createMailpit} from './auth-mailpit.mjs'
import {createAuthObserver} from './auth-live-observer.mjs'
import {createAuthCleanup} from './auth-cleanup.mjs'
import {baselineSql} from './auth-observer.mjs'
import {verifiedMigrations} from '../linux-fresh/project.mjs'
import {readRecord,acquire} from '../linux-fresh/state.mjs'
import {PROJECT,API,hash,manifestDigest} from './manifest.mjs'
import {assertClean,counts} from './observation.mjs'
import {randomUUID} from 'node:crypto'
import {checked,checkedAsync} from './auth-diagnostics.mjs'
export function requireEnrollment(command){
 assert.ok(['run','cleanup','observe'].includes(command.command),'AUTH_ADAPTER_COMMAND_REJECTED')
 if(command.command==='run'){
  assert.match(command.catalogReviewed??'',/^[a-f0-9]{64}$/,'CATALOG_REVIEW_REQUIRED')
  assert.match(command.runtimeReviewed??'',/^[a-f0-9]{64}$/,'SERVICE_REVIEW_REQUIRED')
  assert.equal(command.isolationReviewed,true,'OWNER_ISOLATION_REVIEW_REQUIRED')
 }
}
export function createAuthAdapter({command,journal,initialRuntime,review,diagnostics,
 servicesInspector=captureServices,migrations=verifiedMigrations,boundaryFactory=createAuthReadBoundary,
 probeFactory=createArtifactProbe,mailFactory=createMailpit,driverFactory=createAuthDriver,observerFactory=createAuthObserver,cleanupFactory=createAuthCleanup,
 readState=readRecord,acquireReadLock=acquire}={}){
 requireEnrollment(command)
 let services,boundary,probe,mail,driver,observer,cleanup,runtime
 const recovery=command.command==='cleanup',ownerAuthorized=recovery?'cleanup:auth':'run:auth'
 const lazyChromium={async launch(options){
  const pkg=await import('playwright/package.json',{with:{type:'json'}});assert.equal(pkg.default.version,'1.64.1','PINNED_PLAYWRIGHT_REQUIRED')
  return (await import('playwright')).chromium.launch(options)
 }}
 function freshReview(){return checked(diagnostics,'reviewed_code',()=>assert.equal(review(),command.reviewed,'REVIEW_CHANGED'))}
 function setup(){
  boundary=boundaryFactory({journal,reviewed:command.reviewed,ownerAuthorized,recovery})
  const verifyRuntime=async()=>{freshReview();const r=await boundary.inspectRuntime();assert.deepEqual(r,runtime,'RUNTIME_CHANGED');assert.deepEqual(await servicesInspector(),services,'SERVICE_EPOCH_CHANGED');return r}
  probe=probeFactory({services,inspectRuntime:verifyRuntime,inspectServices:servicesInspector})
  mail=mailFactory({journal,verifyRuntime})
  const stored=recovery?journal.read().current.events.find(e=>e.kind==='runtime-enrolled')?.data:null
  const catalogDigest=stored?.catalogDigest??command.catalogReviewed
  driver=recovery?null:driverFactory({chromium:lazyChromium,inbox:mail,verifyRuntime,observeMail:async value=>{
   const known=journal.read().current.events.find(e=>e.kind==='mail-evidence'&&e.data.id===value.id)?.data
   assert.deepEqual(known,value,'INDEPENDENT_MAIL_PROOF_REQUIRED');journal.append('running','mail-read',{id:value.id,digest:value.digest})
  }})
  const browserState=()=>recovery?{closed:true,inFlight:0,failed:false,active:false}:driver.networkState()
  observer=observerFactory({journal,boundary,migrations,probe,mail,browserState,inspectServices:servicesInspector,services,catalogDigest})
  if(recovery)cleanup=cleanupFactory({journal,inspectRuntime:verifyRuntime,observe:observer,
   executeAccountDeletion:boundary.executeAccountDeletion,deleteMessage:mail.deleteMessage,reviewed:command.reviewed,ownerAuthorized,
   assertCleanupLock:()=>{const lock=readState('recovery.lock');assert.equal(lock?.pid,process.pid,'OWNED_RECOVERY_LOCK_REQUIRED');assert.equal(readState('operation.lock')?.operation,journal.read().current.lockId,'CLEANUP_LOCK_CHANGED')}})
 }
 return Object.freeze({async preflight(){
  freshReview()
  if(recovery){
   const record=journal.read();assert.equal(record?.current.group,'auth');assert.equal(record.current.reviewed,command.reviewed,'REVIEW_CHANGED')
   assert.ok(record.current.events.some(e=>e.kind==='browser-closed'&&e.data.closed&&e.data.inFlight===0),'BROWSER_SHUTDOWN_PROOF_REQUIRED')
   const enrolled=record.current.events.find(e=>e.kind==='runtime-enrolled')?.data
   assert.ok(enrolled&&enrolled.isolationReviewed,'RUNTIME_ENROLLMENT_REQUIRED')
   services=await servicesInspector();assert.equal(hash(services),enrolled.servicesDigest,'SERVICE_EPOCH_CHANGED')
   setup();runtime=await boundary.inspectRuntime({beforeAdoption:true})
  }else{
   runtime=await checkedAsync(diagnostics,'runtime_identity',()=>initialRuntime({diagnostics}));services=await checkedAsync(diagnostics,'service_inventory',()=>servicesInspector({diagnostics}))
   if(command.command==='run'){assert.equal(hash(services),command.runtimeReviewed,'SERVICE_REVIEW_CHANGED');setup()}
  }
  return runtime
 },async enroll(){
  freshReview();assert.deepEqual(await servicesInspector(),services,'SERVICE_EPOCH_CHANGED')
  return {servicesDigest:hash(services),services,catalogDigest:command.catalogReviewed,isolationReviewed:true}
 },observe:args=>observer(args),
 driver:{requiresSeparateCleanup:true,attach:value=>driver.attach(value),run:(...args)=>driver.run(...args),dispatch:(...args)=>driver.dispatch(...args),close:(...args)=>driver?.close(...args),networkState:()=>driver.networkState(),cleanup:(...args)=>cleanup.cleanup(...args)},
 async observeEnrollment({signal}={}){
  // A separate owner-authorized read-only operation, never a new Auth fixture.
  await this.preflight();checked(diagnostics,'acceptance_state',()=>assert.ok(!journal.read(),'FIRST_ENROLLMENT_ONLY'))
  const release=checked(diagnostics,'observation_lock_acquire',()=>{diagnostics?.lockAttempt();const value=acquireReadLock();diagnostics?.lockAcquired();return value})
  const held=checked(diagnostics,'observation_lock_acquire',()=>readState('operation.lock')),runId=randomUUID()
  const {b,p,m,ephemeral}=checked(diagnostics,'observation_setup',()=>{
   const meta={runId,lockId:held.operation,group:'auth',reviewed:command.reviewed,manifestDigest,identity:runtime.identity,startedAt:new Date().toISOString(),plan:[],status:'started',events:[]}
   const ephemeral={read:()=>({current:meta}),append:()=>assert.fail('READ_ONLY_ENROLLMENT_CANNOT_WRITE_JOURNAL')}
   const b=boundaryFactory({journal:ephemeral,reviewed:command.reviewed,ownerAuthorized:'observe:auth',capability:'observe:auth',diagnostics})
   return {b,ephemeral,p:probeFactory({services,inspectRuntime:b.inspectRuntime,inspectServices:servicesInspector}),m:mailFactory({journal:ephemeral,verifyRuntime:b.inspectRuntime})}
  })
  const nonce=randomUUID(),inputs=await checkedAsync(diagnostics,'database_inputs',migrations)
  const sql=checked(diagnostics,'database_prepare',()=>baselineSql(inputs,nonce))
  const db=await checkedAsync(diagnostics,'database_catalog',()=>b.readDatabase({runtime,nonce,sql,signal}))
  const observe=checked(diagnostics,'observation_setup',()=>observerFactory({journal:ephemeral,boundary:b,migrations,probe:p,mail:m,browserState:()=>({closed:true,inFlight:0,failed:false,active:false}),inspectServices:servicesInspector,services,catalogDigest:db.schemaDigest,diagnostics}))
  const evidence=await observe({nonce,signal});checked(diagnostics,'final_verification',()=>{assertClean(evidence,runtime.identity);assert.ok(counts.every(k=>evidence.counts[k]===0),'ZERO_BASELINE_REQUIRED')});freshReview()
  checked(diagnostics,'observation_lock_release',()=>{
   assert.equal(readState('operation.lock')?.operation,held.operation,'READ_LOCK_CHANGED');diagnostics?.releaseAttempt();release();diagnostics?.releaseConfirmed()
  })
  return checked(diagnostics,'result_reporting',()=>({mode:'read-only-auth-enrollment',project:PROJECT,endpoint:API,reviewed:command.reviewed,catalogReviewed:db.schemaDigest,runtimeReviewed:hash(services),initialAuthAccounts:0,betaInitialized:false,productionEnabled:false,liveAuth:'not_dispatched'}))
 }})
}
