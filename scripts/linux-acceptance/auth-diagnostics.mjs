// Fixed identifiers and lifecycle facts only. Never serialize an exception.
import assert from 'node:assert/strict'
import {diagnosticStages} from '../linux-fresh/diagnostics.mjs'
const kinds=['db','auth','storage','kong','inbucket','rest']
export const authStages=Object.freeze([
 'input','reviewed_code','adapter','terminal','environment','runtime_identity',
 ...diagnosticStages('fresh_inspect').map(s=>'runtime_'+s),
 ...kinds.flatMap(k=>['inspect','identity','image','configuration'].map(s=>'service_'+k+'_'+s)),
 'service_inventory','acceptance_state','observation_lock_acquire','observation_setup','database_inputs','database_prepare','database_dispatch','database_result','database_catalog',
 'physical_storage','mailpit','smtp_activity','background_quiescence','final_verification','observation_lock_release','result_reporting','unclassified',
])
const codes={input:'INPUT_REJECTED',reviewed_code:'REVIEW_CHANGED',terminal:'OWNER_TERMINAL_REQUIRED',environment:'ENVIRONMENT_REJECTED',runtime_identity:'RUNTIME_IDENTITY_REJECTED',
 database_dispatch:'DATABASE_QUERY_FAILED',database_result:'DATABASE_RESPONSE_REJECTED',database_catalog:'DATABASE_CATALOG_REJECTED',physical_storage:'STORAGE_INSPECTION_FAILED',mailpit:'MAILPIT_VERIFICATION_FAILED',
 smtp_activity:'SMTP_INSPECTION_FAILED',background_quiescence:'QUIESCENCE_REJECTED',observation_lock_acquire:'OBSERVATION_LOCK_ACQUIRE_FAILED',observation_lock_release:'LOCK_RELEASE_UNCONFIRMED',result_reporting:'RESULT_REPORTING_FAILED'}
const errno=new Set(['EACCES','EPERM','ENOENT','ETIMEDOUT','EEXIST'])
function nativeCode(error){try{const value=Object.getOwnPropertyDescriptor(error,'code')?.value;return errno.has(value)?value:null}catch{return null}}
export function createAuthDiagnostics(mode='auth_observation'){
 assert.ok(['auth_observation','auth_runtime_inspection'].includes(mode),'DIAGNOSTIC_MODE_REJECTED')
 const checks=Object.fromEntries(authStages.map(s=>[s,'not_reached']))
 let failure,sql='not_reached',lock='not_acquired',release='not_attempted'
 function rejected(stage,error){
  checks[stage]='failed'
  if(!failure){const code=nativeCode(error),base=stage==='runtime_docker_socket'?'DOCKER_SOCKET':stage.toUpperCase();failure={stage,code:code?base+'_'+code:codes[stage]??base+'_REJECTED'}}
  throw Error('AUTH_SAFETY_CHECK_FAILED')
 }
 function known(stage){assert.ok(Object.hasOwn(checks,stage),'DIAGNOSTIC_STAGE_REJECTED')}
 const value={
  check(stage,work){known(stage);try{const result=work();if(checks[stage]!=='failed')checks[stage]='passed';return result}catch(error){return rejected(stage,error)}},
  async checkAsync(stage,work){known(stage);try{const result=await work();if(checks[stage]!=='failed')checks[stage]='passed';return result}catch(error){return rejected(stage,error)}},
  sqlDispatch(){assert.equal(mode,'auth_observation','RUNTIME_DIAGNOSTIC_CANNOT_DISPATCH_SQL');sql='possibly_reached'},
  sqlCompleted(){assert.equal(sql,'possibly_reached');sql='completed_read_only'},
  lockAttempt(){assert.equal(mode,'auth_observation','RUNTIME_DIAGNOSTIC_CANNOT_ACQUIRE_LOCK');lock='acquisition_unconfirmed'},
  lockAcquired(){assert.equal(lock,'acquisition_unconfirmed');lock='acquired'},
  releaseAttempt(){assert.equal(lock,'acquired');release='unconfirmed'},
  releaseConfirmed(){assert.equal(release,'unconfirmed');release='confirmed';lock='released'},
  report(success=false){if(success)assert.ok(!failure,'FAILED_DIAGNOSTIC_CANNOT_SUCCEED');else if(!failure){checks.unclassified='failed';failure={stage:'unclassified',code:'UNCLASSIFIED_FAILURE'}}return {result:success?'passed':'no_go',phase:mode,...(!success?failure:{}),checks:{...checks},sql_dispatch:sql,observation_lock:lock,lock_release:release,...(!success?{action:'preserve_records_and_stop'}:{})}},
 }
 value.runtime={check:(s,work)=>value.check('runtime_'+s,work),checkAsync:(s,work)=>value.checkAsync('runtime_'+s,work)}
 return Object.freeze(value)
}
export const checked=(diagnostics,stage,work)=>diagnostics?diagnostics.check(stage,work):work()
export const checkedAsync=(diagnostics,stage,work)=>diagnostics?diagnostics.checkAsync(stage,work):work()
