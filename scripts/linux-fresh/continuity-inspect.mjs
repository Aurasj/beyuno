// Fixed local metadata-only commands. No SQL, container exec, startup or recovery.
import assert from 'node:assert/strict'
import {lstatSync,openSync,writeFileSync,fsyncSync,closeSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {ROOT,STATE,sha,rejectOverrides} from './policy.mjs'
import {readRecord,ownerFile} from './state.mjs'
import {loadMachinePolicy,livePlatform,runningPlatform} from './startup.mjs'
import {loadRuntimeApproval} from './runtime-compatibility.mjs'
import {CONTINUITY,observedContinuity,resourceSnapshot,validateContinuity} from './continuity.mjs'
import {inspectFresh} from '../linux-fresh.mjs'
import {createDiagnostics,formatFailure} from './diagnostics.mjs'
export const CANDIDATE=STATE+'/runtime-continuity-candidate.json'
export async function continuityMain(args,{platform=process.platform,uid=process.getuid?.(),repo=process.cwd(),tty=process.stdin.isTTY,env=process.env,
 policy=loadMachinePolicy,approval=loadRuntimeApproval,read=readRecord,observe=observedContinuity,inspectPlatform=livePlatform,running=runningPlatform,inputs=inspectFresh,
 absent=path=>{try{lstatSync(path)}catch(e){if(e.code==='ENOENT')return;throw e}throw Error('existing_continuity_record_preserved')},
 save=record=>{const fd=openSync(CANDIDATE,'wx',0o600);try{writeFileSync(fd,JSON.stringify(record,null,2)+'\n');fsyncSync(fd)}finally{closeSync(fd)}ownerFile(CANDIDATE);const dir=openSync(STATE,'r');try{fsyncSync(dir)}finally{closeSync(dir)}},log=console.log,error=console.error}={}) {
 const diagnostics=createDiagnostics('fresh_inspect')
 try {
  diagnostics.check('invocation',()=>{assert.equal(platform,'linux');assert.equal(uid,1000);assert.equal(repo,ROOT);assert.ok(tty);assert.ok(args.length===1&&['prepare','inspect'].includes(args[0]))})
  diagnostics.check('environment',()=>rejectOverrides(env))
  if(args[0]==='prepare') {
   diagnostics.check('runtime_continuity',()=>{absent(CONTINUITY);absent(CANDIDATE)})
   const historicalPolicy=diagnostics.check('machine_policy',policy),historicalApproval=diagnostics.check('runtime_approval',()=>approval(historicalPolicy))
   const record=diagnostics.check('runtime_continuity',()=>observe(historicalPolicy,historicalApproval,read))
   const context=validateContinuity(record,historicalPolicy,historicalApproval,read)
   // Observe resources once, then revalidate the entire platform against that exact snapshot.
   const current=inspectPlatform(context.policy,{running:true,diagnostics})
   record.resources=diagnostics.check('project_inventory',()=>resourceSnapshot(current.readInventory()))
   const verified=running({env,continuedRuntime:true,loadPolicy:()=>historicalPolicy,loadApproval:()=>historicalApproval,
    continuityLoader:(p,a,r)=>validateContinuity(record,p,a,r),diagnostics})
   await inputs({continuedRuntime:true,running:()=>verified,diagnostics})
   diagnostics.check('runtime_continuity',()=>save(record))
   log(JSON.stringify({candidate:'prepared_not_approved',path:CANDIDATE,recordDigest:sha(JSON.stringify(record)),historical_receipts:'preserved',sql_dispatch:'not_reached',database_cleanliness:'not_verified',system_installation:'requires_owner_approval'}))
  } else {
   await inputs({continuedRuntime:true,diagnostics})
   log(JSON.stringify({continued_runtime:'verified',historical_smoke:'verified_clean_receipt_only',sql_dispatch:'not_reached',database_cleanliness:'not_verified',photo_recovery:'not_started'}))
  }
  return 0
 } catch(failure) {error(formatFailure(failure));return 1}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)process.exitCode=await continuityMain(process.argv.slice(2))
