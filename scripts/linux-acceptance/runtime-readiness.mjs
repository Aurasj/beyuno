// Metadata-only runtime gate shared by acceptance and the separately approved probe.
import assert from 'node:assert/strict'
import {inspectFresh} from '../linux-fresh.mjs'
import {readRecord} from '../linux-fresh/state.mjs'
import {rejectPhotoOverrides} from '../private-photo/targets.mjs'
import {PROJECT,API} from './manifest.mjs'
import {checked,checkedAsync} from './auth-diagnostics.mjs'
export async function verifiedRuntime({diagnostics,environment=process.env,hostPlatform=process.platform,uid=process.getuid?.(),tty=process.stdin.isTTY,inspect=inspectFresh,readState=readRecord}={}){
 checked(diagnostics,'terminal',()=>{assert.equal(hostPlatform,'linux','LINUX_REQUIRED');assert.equal(uid,1000,'FIXED_OWNER_REQUIRED');assert.equal(tty,true,'OWNER_TERMINAL_REQUIRED')})
 checked(diagnostics,'environment',()=>rejectPhotoOverrides(environment))
 return checkedAsync(diagnostics,'runtime_identity',async()=>{
  const {docker}=await inspect(diagnostics?{diagnostics:diagnostics.runtime}:{})
  const smoke=readState('smoke.json'),startup=readState('startup.json')
  assert.equal(smoke?.status,'verified_clean','SMOKE_PROOF_REQUIRED');assert.equal(startup?.status,'started','STARTUP_REQUIRED')
  for(const name of ['daemonId','containerId','policyDigest'])assert.equal(smoke[name],docker.identity[name],'RUNTIME_IDENTITY_REJECTED')
  assert.ok(!readState('operation.lock')&&!readState('recovery.lock'),'PENDING_OPERATION_REJECTED')
  return {project:PROJECT,endpoint:API,identity:docker.identity,started:true,smoke:smoke.status,pending:false}
 })
}
