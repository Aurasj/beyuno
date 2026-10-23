// Explicit future owner entry point. plan/status are files-only; no SQL/HTTP/Docker.
import {writeSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {groups,PROJECT,API,APP,manifestDigest,parseCommand} from './linux-acceptance/manifest.mjs'
import {createJournal} from './linux-acceptance/state.mjs'
import {runGroup} from './linux-acceptance/runner.mjs'
import {requireLiveAdapter,verifiedRuntime} from './linux-acceptance/live.mjs'
import {resumeCleanup} from './linux-acceptance/recovery.mjs'
import {requireEnrollment} from './linux-acceptance/auth-adapter.mjs'
import {createAuthDiagnostics} from './linux-acceptance/auth-diagnostics.mjs'
import {inspectAuthRuntime} from './linux-acceptance/auth-runtime-inspection.mjs'
export function reportLine(value,{write=writeSync,fd=1}={}){const bytes=Buffer.from(value+'\n');let offset=0;while(offset<bytes.length){const written=write(fd,bytes,offset,bytes.length-offset);if(!Number.isInteger(written)||written<=0||written>bytes.length-offset)throw Error('REPORT_WRITE_FAILED');offset+=written}}
export {reviewPaths,reviewDigest,reviewInventory} from './linux-acceptance/review.mjs'
import {reviewDigest} from './linux-acceptance/review.mjs'
export async function acceptanceMain(args,{log=reportLine,error=value=>reportLine(value,{fd:2}),journal=createJournal(),review=reviewDigest,adapterFor=requireLiveAdapter,preflight=verifiedRuntime,execute=runGroup,cleanup=resumeCleanup,runtimeInspect=inspectAuthRuntime,signal}={}){
 let phase='invocation'
 const diagnostics=['observe','inspect-runtime'].includes(args[1])?createAuthDiagnostics(args[1]==='observe'?'auth_observation':'auth_runtime_inspection'):null
 async function report(value){diagnostics.check('result_reporting',()=>JSON.stringify(value));await diagnostics.checkAsync('result_reporting',()=>log(JSON.stringify({...value,...diagnostics.report(true)})))}
 try{
  const command=diagnostics?diagnostics.check('input',()=>parseCommand(args)):parseCommand(args)
  if(command.command==='plan'){
   log(JSON.stringify({project:PROJECT,endpoint:API,app:APP,manifestDigest,reviewed:review(),groups,liveExecution:'auth_enrolled_requires_separate_observation_and_owner_approvals'}));return 0
  }
  if(command.command==='status'){
   phase='state';const record=journal.read()
   log(JSON.stringify({mode:'files-only',status:record?.current.status??'not_started',group:record?.current.group??null,databaseCleanliness:'not_verified'}));return 0
  }
  phase='approval';const approval=()=>{if(command.reviewed!==review())throw Error('REVIEW_CHANGED')};if(diagnostics)diagnostics.check('reviewed_code',approval);else approval()
  if(command.command==='inspect-runtime'){phase='runtime_inspection';const value=await runtimeInspect({command,review,diagnostics,signal});await report(value);return 0}
  if(command.group==='auth')requireEnrollment(command)
  phase='adapter';const construct=()=>{const resolved=adapterFor(command.group);return typeof resolved==='function'?resolved({command,journal,initialRuntime:preflight,review,diagnostics}):resolved}
  const adapter=diagnostics?diagnostics.check('adapter',construct):construct()
  if(command.command==='observe'){phase='observation';const value=await adapter.observeEnrollment({signal});await report(value);return 0}
  if(command.command==='cleanup'){
   phase='cleanup';log(JSON.stringify(await cleanup({reviewed:command.reviewed,currentReview:review(),ownerAuthorized:`cleanup:${command.group}`,preflight:adapter.preflight??preflight,observe:adapter.observe,driver:adapter.driver,journal,signal})));return 0
  }
  phase='run'
  log(JSON.stringify(await execute({group:command.group,reviewed:command.reviewed,currentReview:review(),ownerAuthorized:`run:${command.group}`,preflight:adapter.preflight??preflight,enroll:adapter.enroll,observe:adapter.observe,driver:adapter.driver,journal,signal})))
  return 0
 }catch{
  if(diagnostics){try{error(JSON.stringify(diagnostics.report()))}catch{/* no raw output fallback */}return 1}
  error(JSON.stringify({phase,code:phase==='adapter'?'LIVE_ADAPTER_NOT_IMPLEMENTED':phase==='approval'?'OWNER_REVIEW_REQUIRED':'ACCEPTANCE_BLOCKED',action:'preserve_records_and_stop'}));return 1
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const abort=new AbortController();process.once('SIGINT',()=>abort.abort());process.once('SIGTERM',()=>abort.abort())
 process.exitCode=await acceptanceMain(process.argv.slice(2),{signal:abort.signal})
}
