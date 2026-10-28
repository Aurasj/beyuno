// Explicit terminal commands. Startup is separate; no reset, migration or activation API.
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import {prepareProject,verifyProject,verifiedMigrations} from './linux-fresh/project.mjs'
import {fixtureSql,freshChecks,recoverySql} from './linux-fresh/checks.mjs'
import {runningPlatform} from './linux-fresh/startup.mjs'
import {guardedSmoke,verifyRecovery,assertSmokeAllowed,readRecord} from './linux-fresh/state.mjs'
import {runChild} from './linux-fresh/process.mjs'
import {createDiagnostics,formatFailure} from './linux-fresh/diagnostics.mjs'
import {ROOT} from './linux-fresh/policy.mjs'
export function parseFreshCommand(args) {
 if(args.length!==2||args[0]!=='--fresh-synthetic-linux'||!['prepare','inspect','check','verify-clean'].includes(args[1]))throw Error('explicit_fresh_linux_command_required')
 return args[1]
}
export async function inspectFresh({diagnostics=createDiagnostics('fresh_inspect'),interactive=false,continuedRuntime=false,platform=process.platform,repo=process.cwd(),tty=process.stdin.isTTY,running=runningPlatform,verifyInputs=verifyProject,loadMigrations=verifiedMigrations,readState=readRecord}={}) {
 diagnostics.check('invocation',()=>{
  assert.ok(platform==='linux'&&process.env.NODE_ENV!=='production'&&(!interactive||tty),'interactive_linux_development_required')
  assert.equal(repo,ROOT,'fixed_repository_required')
  assert.ok(!continuedRuntime||!interactive,'continued_runtime_not_fresh_test')
 })
 const docker=running({diagnostics,...(continuedRuntime?{continuedRuntime:true}: {})})
 await diagnostics.checkAsync('project_inputs',()=>verifyInputs({runtime:true}))
 const migrations=await diagnostics.checkAsync('migration_inputs',loadMigrations)
 if(!interactive)diagnostics.check('operation_state',()=>{
  assertSmokeAllowed(readState('smoke.json'))
  assert.equal(readState('operation.lock'),null,'pending_operation_blocks_inspection')
  assert.equal(readState('recovery.lock'),null,'pending_recovery_blocks_inspection')
 })
 return {docker,migrations}
}
export async function runFreshCheck({signal,recovery=false,diagnostics=createDiagnostics(recovery?'fresh_recovery':'fresh_smoke'),inspect=inspectFresh,smoke=guardedSmoke,recover=verifyRecovery,run=runChild,fixture=fixtureSql,recoveryQuery=recoverySql,lifecycle={executionAttempted:false}}={}) {
 const {docker,migrations}=await inspect({diagnostics,interactive:true})
 diagnostics.check('smoke_eligibility',()=>assert.ok(!docker.identity.continuityDigest,'populated_runtime_cannot_run_fresh_checks'))
 const execute=async(name,query)=>{
  const prepared=diagnostics.check('sql_prepare',()=>({command:docker.psqlCommand(name),input:query()}))
  // An attempted client dispatch is conservatively uncertain even on a spawn error.
  lifecycle.executionAttempted=true
  return diagnostics.checkAsync('sql_execution',()=>run(prepared.command,{input:prepared.input,timeoutMs:45000,signal}))
 }
 if(recovery) {
  await recover(name=>execute('beyuno_linux_read_only_verify',()=>recoveryQuery(migrations,name)),{identity:docker.identity,diagnostics})
  return {mode:'fresh-read-only-verification',cleanliness:'verified',local_interlock:'released',database_mutations:false}
 } else {
  await smoke(name=>execute(name,()=>fixture(migrations)),{identity:docker.identity,diagnostics})
  return {mode:'fresh-synthetic-linux',checks:freshChecks,initial_auth_accounts:0,rollback:'verified',beta_initialized:false,production_enabled:false}
 }
}
export async function freshMain(args,{signal,prepare=prepareProject,inspect=inspectFresh,run=runFreshCheck,log=console.log,error=console.error}={}) {
 const lifecycle={executionAttempted:false}
 try {
  const command=createDiagnostics('command').check('command',()=>parseFreshCommand(args))
  if(command==='prepare')await prepare()
  else if(command==='inspect') {
   await inspect({diagnostics:createDiagnostics('fresh_inspect')})
   log(JSON.stringify({mode:'fresh-linux-inspection',pre_sql_checks:'passed',sql_dispatch:'not_reached',database_cleanliness:'not_verified'}))
  } else log(JSON.stringify(await run({signal,recovery:command==='verify-clean',lifecycle})))
  return 0
 } catch(failure) {
  error(formatFailure(failure))
  error(JSON.stringify({sql_dispatch:lifecycle.executionAttempted?'attempted':'not_reached',cleanup:lifecycle.executionAttempted?'unconfirmed':'existing_records_authoritative'}))
  error(lifecycle.executionAttempted
   ?'SQL dispatch was attempted. Rollback/cleanup is UNCONFIRMED; preserve operation records and block mutations. Recovery requires separate owner approval. Never reset or delete the database.'
   :'Stopped before SQL dispatch in this invocation. Preserve any existing operation records; do not reset, clear records, or automatically run recovery.')
  return 1
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const abort=new AbortController()
 process.once('SIGINT',()=>abort.abort());process.once('SIGTERM',()=>abort.abort())
 process.exitCode=await freshMain(process.argv.slice(2),{signal:abort.signal})
}
