// Owner-invoked consolidated acceptance only. Does not activate services,
// publication, a scheduler, real email, or moderator roles on existing users.
import {spawnSync} from 'node:child_process'
import {pathToFileURL} from 'node:url'
import {preflight} from './chat-local-fixture.mjs'
import {photoPreservation} from './private-photo/fixtures.mjs'
import {owner} from './matching-synthetic-publication-fixtures.mjs'
export const safetyAcceptanceTests=['safety','safety-hooks','safety-routing','safety-concurrency','safety-db','safety-email-db','safety-staff-db','safety-browser'].map(x=>`tests/${x}.test.mjs`)
export const expectedSafetyChecks=71
export function readTestTotals(output){
 const read=k=>Number(output.match(new RegExp(`^# ${k} (\\d+)$`,'m'))?.[1]??NaN)
 const totals={tests:read('tests'),passed:read('pass'),failed:read('fail'),skipped:read('skipped'),cancelled:read('cancelled')}
 if(Object.values(totals).some(x=>!Number.isSafeInteger(x)||x<0))throw Error('test_totals_unavailable')
 return totals
}
export async function safetyAcceptance(){
 await preflight()
 const before=await photoPreservation();if(before.protected.users.count!==6)throw Error('protected_count_precondition')
 if(await owner('select production_enabled from private.operational_boundary;')!=='f')throw Error('publication_seal_failed')
 const run=spawnSync(process.execPath,['--test','--test-concurrency=1','--test-reporter=tap',...safetyAcceptanceTests],{encoding:'utf8',windowsHide:true,timeout:600000,maxBuffer:8*1024*1024,
  env:{...process.env,RUN_SAFETY_DB:'1',RUN_SAFETY_BROWSER:'1'}})
 // Never print raw SQL/browser/provider failures or fixture identities. Preserve
 // strict equality, including Auth timestamps, even when a test process fails.
 const after=await photoPreservation()
 const equal=JSON.stringify(before)===JSON.stringify(after)
 const clean=await owner('select count(*) from private.matching_shadow_scopes;')==='0'
 const disabled=await owner('select production_enabled from private.operational_boundary;')==='f'
 const totals=readTestTotals(run.stdout??'')
 const passed=run.status===0&&!run.error&&equal&&clean&&disabled&&totals.tests===expectedSafetyChecks&&totals.passed===expectedSafetyChecks&&totals.failed===0&&totals.skipped===0&&totals.cancelled===0
 console.log(JSON.stringify({...totals,owner_acceptance_passed:passed,protected_full_rows_equal:equal,synthetic_cleanup:clean,production_enabled:!disabled,
  real_email_delivery:false,local_only:true}))
 if(!passed)throw Error('safety_acceptance_failed')
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{if(process.argv.length!==4||process.argv[2]!=='--local-synthetic-safety'||process.argv[3]!=='acceptance')throw Error('explicit_local_acceptance_required');await safetyAcceptance()}
 catch(e){console.error(JSON.stringify({stage:'safety_acceptance',category:['safety_acceptance_failed','test_totals_unavailable','explicit_local_acceptance_required'].includes(e.message)?e.message:'local_precondition_or_preservation_failed'}));process.exitCode=1}
}
