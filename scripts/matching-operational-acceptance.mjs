// One explicit owner workflow. Automated suites import only its argument parser.
import {execFileSync} from 'node:child_process'
import {pathToFileURL} from 'node:url'
import {assertSixProtectedAccounts} from './matching-worker-local-db.mjs'
export function parseOperationalAcceptance(args){
 if(args.length!==2||args[0]!=='--local-synthetic-operational'||args[1]!=='acceptance')throw Error('explicit_local_synthetic_acceptance_required')
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  parseOperationalAcceptance(process.argv.slice(2))
  if(!process.stdin.isTTY||process.env.NODE_ENV==='production')throw Error('interactive_local_development_required')
  assertSixProtectedAccounts()
  execFileSync(process.execPath,['--test','--test-concurrency=1','tests/matching-operational-db.test.mjs','tests/matching-operational-boundaries-db.test.mjs'],{
   stdio:'inherit',timeout:540000,env:{...process.env,RUN_LOCAL_MATCHING_DB_TESTS:'1'},cwd:process.cwd(),windowsHide:true,
  })
  console.log(JSON.stringify({operational_acceptance_passed:true,production_enabled:false,synthetic_only:true}))
 }catch{console.error('Local operational acceptance stopped safely; inspect the fixed test stage. Do not reset or broadly clean the database.');process.exitCode=1}
}
