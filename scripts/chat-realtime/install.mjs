// Explicit local owner command only. No operation, receipt or approval rewriting.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {pathToFileURL} from 'node:url'
import {inspectFresh} from '../linux-fresh.mjs'
import {localInvocation,assertReceipts} from '../linux-dev/runtime.mjs'
import {chatRealtimeMigration as candidate} from '../linux-dev/schema.mjs'
import {upgradeSql,verifySql,marker,operations,validateSource} from './upgrade.mjs'
import {inspectRealtime,liveTenantSql} from './runtime.mjs'
export function diagnostics(result){
 const lines=String(result?.stdout??'').split(/\r?\n/)
 return {operation:lines.filter(s=>operations.some(n=>s==='P54_OP_'+n)).at(-1)??'not_reached',
 sqlstate:String(result?.stderr??'').match(/(?:ERROR|FATAL):\s+([A-Z0-9]{5}):/)?.[1]??null}
}
export async function main(args){
 let stage='preconditions',dispatch='not_reached',result
 const readOnly=args[0]!=='--install'
 try{
  assert.ok(args.length===1&&['--inspect-read-only','--verify-read-only','--install'].includes(args[0]))
  localInvocation()
  stage='source_identity';const source=readFileSync('supabase/pending-migrations/'+candidate.filename,'utf8');validateSource(source)
  stage='runtime_identity';const {docker,migrations}=await inspectFresh();assertReceipts(docker.identity)
  stage='realtime_metadata';const runtime=inspectRealtime(docker.identity)
  stage='sql_construction';const built=readOnly?verifySql(source,migrations,{before:args[0]==='--inspect-read-only'}):upgradeSql(source,migrations)
  const input=readOnly?built.replace("set local statement_timeout='20s';",()=> "set local statement_timeout='20s';"+liveTenantSql):built.replace('select pg_advisory_xact_lock(2101,1);',()=> 'select pg_advisory_xact_lock(2101,1);'+liveTenantSql)
  // Recheck the enrolled runtime immediately before SQL, including the DB epoch/receipts.
  stage='runtime_recheck';const again=await inspectFresh();assertReceipts(again.docker.identity);assert.deepEqual(again.docker.identity,docker.identity);assert.deepEqual(inspectRealtime(docker.identity),runtime)
  const command=docker.psqlCommand(readOnly?'beyuno_realtime54_readonly':'beyuno_realtime54_install')
  stage='sql_execution';dispatch='attempted'
  result=spawnSync(command.file,[...command.args,'-v','VERBOSITY=verbose'],{cwd:command.cwd,env:command.env,input,encoding:'utf8',timeout:120000,maxBuffer:1024*1024,stdio:['pipe','pipe','pipe']})
  assert.ok(!result.error&&!result.signal&&result.status===0)
  stage='acknowledgment';assert.equal(String(result.stdout??'').trim().split(/\r?\n/).at(-1),readOnly?'chat_realtime_54_readonly_verified':marker)
  console.log(JSON.stringify({code:readOnly?'REALTIME54_READONLY_VERIFIED':'REALTIME54_INSTALLED',ledger:args[0]==='--inspect-read-only'?53:54,realtime:runtime.version,candidate:candidate.sha256,existingData:readOnly?'not_modified':'unchanged_in_install_transaction',websocket_delivery:'not_tested'}));return 0
 }catch{
  console.error(JSON.stringify({code:'REALTIME54_NOT_CONFIRMED',stage,sql_dispatch:dispatch,...diagnostics(result),mutation_outcome:readOnly?'not_dispatched':dispatch==='attempted'?'unconfirmed':'not_dispatched',action:'stop_preserve_evidence_obtain_read_only_reconciliation'}));return 1
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)process.exitCode=await main(process.argv.slice(2))
