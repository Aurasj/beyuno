// ONE owner-invoked workflow. This entry point is never called by automated tests.
import {pathToFileURL} from 'node:url'
import {runBetaChecks} from './matching-beta-checks.mjs'
import {owner} from './matching-synthetic-publication-fixtures.mjs'
export function parseBetaAcceptance(args){
 if(args.length!==2||args[0]!=='--local-synthetic-beta'||args[1]!=='acceptance')throw Error('explicit_owner_acceptance_required')
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  parseBetaAcceptance(process.argv.slice(2))
  if(!process.stdin.isTTY||process.env.NODE_ENV==='production')throw Error('interactive_local_required')
  await runBetaChecks('database');await runBetaChecks('media');await runBetaChecks('browser')
  if(await owner('select not production_enabled from private.operational_boundary where singleton;')!=='t')throw Error('production_seal_required')
  console.log(JSON.stringify({owner_acceptance_passed:true,synthetic_cleanup:true,protected_full_rows_equal:true,production_enabled:false}))
 }catch{console.error('Owner acceptance stopped safely; inspect the named stage. Do not reset or broadly delete data.');process.exitCode=1}
}
