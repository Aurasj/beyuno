// Fixed read-only SQL transport, using existing rootful runtime/provenance gates.
// No arbitrary query argument, shell, credentials or new helper; fixed owner-gated calls only.
import assert from 'node:assert/strict'
import {runningPlatform} from '../linux-fresh/startup.mjs'
import {verifyProject,verifiedMigrations} from '../linux-fresh/project.mjs'
import {readRecord,assertOrphanedLock} from '../linux-fresh/state.mjs'
import {runChild} from '../linux-fresh/process.mjs'
import {rejectPhotoOverrides} from '../private-photo/targets.mjs'
import {checked,checkedAsync} from './auth-diagnostics.mjs'
import {PROJECT,API,hash} from './manifest.mjs'
import {baselineSql} from './auth-observer.mjs'
import {ownedAccountSql} from './auth-cleanup.mjs'
import {enrollmentScope,postEnrollmentSql} from './auth-snapshot.mjs'
export function createAuthReadBoundary({journal,reviewed,ownerAuthorized,recovery=false,capability=recovery?'cleanup:auth':ownerAuthorized==='observe:auth'?'observe:auth':'run:auth',diagnostics,
 platform=runningPlatform,inputs=verifyProject,migrations=verifiedMigrations,readState=readRecord,orphaned=assertOrphanedLock,run=runChild,
 environment=process.env,tty=process.stdin.isTTY,hostPlatform=process.platform}={}){
 async function inspectRuntime({beforeAdoption=false}={}){
  checked(diagnostics,'terminal',()=>{assert.equal(hostPlatform,'linux','LINUX_REQUIRED');assert.equal(tty,true,'OWNER_TERMINAL_REQUIRED')})
  checked(diagnostics,'environment',()=>rejectPhotoOverrides(environment))
  return checkedAsync(diagnostics,'runtime_identity',async()=>{
  assert.ok(['observe:auth','run:auth','cleanup:auth'].includes(capability),'CAPABILITY_REJECTED')
  assert.equal(recovery,capability==='cleanup:auth','CAPABILITY_REJECTED')
  assert.equal(ownerAuthorized,capability,'OWNER_APPROVAL_REQUIRED')
  const current=journal.read()?.current
  assert.equal(current?.group,'auth','AUTH_OPERATION_REQUIRED');assert.equal(current.reviewed,reviewed,'REVIEW_CHANGED')
  const held=readState('operation.lock');assert.equal(held?.operation,current.lockId,'ACCEPTANCE_LOCK_IDENTITY_REJECTED')
  if(recovery){orphaned();if(beforeAdoption)assert.equal(readState('recovery.lock'),null,'UNRELATED_RECOVERY_REJECTED');else assert.equal(readState('recovery.lock')?.pid,process.pid,'OWNED_RECOVERY_LOCK_REQUIRED')}
  else{assert.equal(held.pid,process.pid,'OWNED_OPERATION_LOCK_REQUIRED');assert.equal(readState('recovery.lock'),null,'UNRELATED_RECOVERY_REJECTED')}
  const docker=checked(diagnostics,'runtime_identity',()=>platform(diagnostics?{diagnostics:diagnostics.runtime}:{}));await checkedAsync(diagnostics,'database_inputs',()=>inputs({runtime:true}));await checkedAsync(diagnostics,'database_inputs',migrations)
  assert.deepEqual(docker.identity,current.identity,'RUNTIME_IDENTITY_REJECTED')
  const startup=readState('startup.json'),smoke=readState('smoke.json')
  assert.equal(startup?.status,'started','STARTUP_REQUIRED');assert.equal(smoke?.status,'verified_clean','SMOKE_PROOF_REQUIRED')
  for(const key of ['daemonId','containerId','policyDigest'])assert.equal(smoke[key],docker.identity[key],'SMOKE_IDENTITY_REJECTED')
  // pending:false means only this explicitly verified owned lock is permitted.
  return {project:PROJECT,endpoint:API,identity:docker.identity,started:true,smoke:'verified_clean',pending:false}
  })
 }
 return Object.freeze({inspectRuntime,async readDatabase({runtime,sql,nonce,signal}){
  // sql is checked against our own freshly verified construction, never accepted.
  assert.deepEqual(await inspectRuntime(),runtime,'OBSERVER_RUNTIME_CHANGED')
  const migrationsChecked=await checkedAsync(diagnostics,'database_inputs',migrations),record=journal.read()
  const expected=checked(diagnostics,'database_prepare',()=>{
   const enrolled=record.current.events?.some(e=>e.kind==='baseline');if(capability==='observe:auth')assert.ok(!enrolled,'OBSERVATION_BASELINE_ONLY')
   const fixed=enrolled?postEnrollmentSql(enrollmentScope(record),nonce):baselineSql(migrationsChecked,nonce);assert.equal(sql,fixed,'FIXED_OBSERVER_QUERY_REQUIRED');return fixed
  })
  const docker=checked(diagnostics,'runtime_identity',()=>platform(diagnostics?{diagnostics:diagnostics.runtime}:{}));assert.deepEqual(docker.identity,runtime.identity,'OBSERVER_RUNTIME_CHANGED')
  const command=checked(diagnostics,'database_prepare',()=>docker.psqlCommand('beyuno_linux_auth_observe_'+nonce.replaceAll('-','')))
  const output=await checkedAsync(diagnostics,'database_dispatch',async()=>{diagnostics?.sqlDispatch();const value=await run(command,{input:expected,timeoutMs:20000,signal});diagnostics?.sqlCompleted();return value})
  assert.deepEqual(await inspectRuntime(),runtime,'OBSERVER_RUNTIME_CHANGED')
  return checked(diagnostics,'database_result',()=>{const text=output.trim();assert.ok(text.length>0&&text.length<=131072,'OBSERVER_OUTPUT_REJECTED');return JSON.parse(text)})
 },async executeAccountDeletion({runtime,sql,signal}){
  assert.equal(recovery,true,'SEPARATE_CLEANUP_BOUNDARY_REQUIRED');assert.equal(ownerAuthorized,'cleanup:auth','OWNER_CLEANUP_APPROVAL_REQUIRED')
  assert.deepEqual(await inspectRuntime(),runtime,'CLEANUP_RUNTIME_CHANGED')
  const record=journal.read().current,certificate=record.events.filter(e=>e.kind==='observed').at(-1)?.data.certificate
  assert.ok(certificate,'OWNERSHIP_CERTIFICATE_REQUIRED');assert.equal(certificate.digest,hash(certificate.resources),'CERTIFICATE_REJECTED')
  const target=record.events.filter(e=>e.kind==='cleanup-intent').at(-1)?.data.target
  assert.ok(target?.kind==='account'&&certificate.accounts.some(a=>hash(a)===hash(target)),'EXACT_CLEANUP_INTENT_REQUIRED')
  const expected=ownedAccountSql(target,certificate.accounts);assert.equal(sql,expected,'FIXED_CLEANUP_QUERY_REQUIRED')
  const docker=platform();assert.deepEqual(docker.identity,runtime.identity,'CLEANUP_RUNTIME_CHANGED')
  const output=await run(docker.psqlCommand('beyuno_linux_auth_cleanup_'+record.runId.replaceAll('-','')),{input:expected,timeoutMs:20000,signal})
  assert.ok(output.trim().endsWith('exact_auth_cleanup_committed'),'CLEANUP_ACK_UNCONFIRMED')
  assert.deepEqual(await inspectRuntime(),runtime,'CLEANUP_RUNTIME_CHANGED')
  // This is an acknowledgment, never independent cleanup/rollback proof.
  return {acknowledged:true,cleanup:'requires_independent_verification'}
 }})
}
