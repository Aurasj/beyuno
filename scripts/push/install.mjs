// Explicit local owner command, adapted from the reviewed migration-54 entrypoint.
// No provider/worker imports, key loading, receipt writes or automatic retry.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {pathToFileURL} from 'node:url'
import {inspectFresh} from '../linux-fresh.mjs'
import {PROJECT} from '../linux-fresh/policy.mjs'
import {localInvocation,assertReceipts} from '../linux-dev/runtime.mjs'
import {pushMigration as candidate,privacyMigration,chatRealtimeMigration} from '../linux-dev/schema.mjs'
import {inspectRealtime,liveTenantSql} from '../chat-realtime/runtime.mjs'
import {upgradeSql,verifySql,validateSources,operations,marker,readonlyMarker} from './upgrade.mjs'
const conditions=new Set(['P55_START_LEDGER','P55_END_LEDGER','P55_LEDGER','P55_PARTIAL_INSTALL','P55_ORIGINAL_EXPORT','P55_DEPENDENCY_FUNCTION','P55_REQUIRED_COLUMN','P55_MIGRATION_PRIVILEGES','P55_PRIVACY_BOUNDARY','P55_NATIVE_DEPENDENCY','P55_PUBLICATION_BOUNDARY','P55_TABLE_SECURITY','P55_WORKER_ROLE','P55_INSTALLED_FUNCTION','P55_FUNCTION_ACL','P55_TRIGGERS','P55_DELIVERY_NOT_DISABLED_EMPTY','P55_SESSION_PRESENT','P55_PRESERVATION','P55_SNAPSHOT_FAILED','P55_PREREQUISITES','P55_FUNCTION_SECURITY','P55_BOUNDARY','P54_IDENTITY','P54_NATIVE_REALTIME','P54_NATIVE_FUNCTION_IDENTITY','P54_MESSAGE_BOUNDARY','P54_SEALS','P54_FUNCTION_SECURITY','P54_POLICIES','P54_TRIGGERS','P54_LIVE_TENANT','P54_LIVE_PARTITION'])
export function diagnostics(result){
 const lines=String(result?.stdout??'').split(/\r?\n/)
 const condition=String(result?.stderr??'').match(/(?:ERROR|FATAL):\s+[A-Z0-9]{5}: ([A-Z0-9_]+)(?:\r?\n|$)/)?.[1]
 return {operation:lines.filter(s=>operations.some(n=>s==='P55_OP_'+n)).at(-1)??'not_reached',
 sqlstate:String(result?.stderr??'').match(/(?:ERROR|FATAL):\s+([A-Z0-9]{5}):/)?.[1]??null,condition:conditions.has(condition)?condition:result?'P55_SQL_FAILURE_UNIDENTIFIED':'not_reached'}
}
export async function main(args,{invocation=localInvocation,inspect=inspectFresh,receipts=assertReceipts,realtime=inspectRealtime,read=path=>readFileSync(path,'utf8'),execute=spawnSync,log=console.log,error=console.error}={}){
 let stage='preconditions',dispatch='not_reached',result
 const readOnly=args[0]!=='--install',reconcile=args[0]==='--reconcile-read-only'
 try{
  assert.ok(args.length===1&&['--inspect-read-only','--verify-read-only','--reconcile-read-only','--install'].includes(args[0]))
  invocation()
  stage='source_identity'
  const source=read('supabase/pending-migrations/'+candidate.filename)
  const privacy=read('supabase/pending-migrations/'+privacyMigration.version+'_'+privacyMigration.name+'.sql')
  const chat=read('supabase/pending-migrations/'+chatRealtimeMigration.filename)
  validateSources(source,privacy,chat)
  stage='runtime_identity';const {docker,migrations}=await inspect();receipts(docker.identity)
  stage='realtime_metadata';const native=realtime(docker.identity)
  stage='sql_construction'
  const built=readOnly?verifySql(source,privacy,chat,migrations,{before:args[0]==='--inspect-read-only',reconcile}):upgradeSql(source,privacy,chat,migrations)
  // Pinned live tenant/partition metadata only. No lifecycle RPC or test dispatch.
  const input=readOnly?built.replace("set local statement_timeout='20s';",()=>"set local statement_timeout='20s';"+liveTenantSql):built.replace('select pg_advisory_xact_lock(2101,1);',()=> 'select pg_advisory_xact_lock(2101,1);'+liveTenantSql)
  stage='runtime_recheck';const again=await inspect();receipts(again.docker.identity)
  assert.deepEqual(again.docker.identity,docker.identity);assert.deepEqual(realtime(docker.identity),native)
  const command=docker.psqlCommand(readOnly?'beyuno_push55_readonly':'beyuno_push55_install')
  stage='sql_execution';dispatch='attempted'
  result=execute(command.file,[...command.args,'-v','VERBOSITY=verbose'],{cwd:command.cwd,env:command.env,input,encoding:'utf8',timeout:120000,maxBuffer:1024*1024,stdio:['pipe','pipe','pipe']})
  assert.ok(!result.error&&!result.signal&&result.status===0)
  stage='acknowledgment';const last=String(result.stdout??'').trim().split(/\r?\n/).at(-1)
  const ledger=reconcile?(last==='web_push_55_reconciled_54'?54:last==='web_push_55_reconciled_55'?55:null):args[0]==='--inspect-read-only'?54:55
  if(reconcile)assert.ok(ledger===54||ledger===55)
  else assert.equal(last,readOnly?readonlyMarker:marker)
  log(JSON.stringify({code:reconcile?'PUSH55_RECONCILED':readOnly?'PUSH55_READONLY_VERIFIED':'PUSH55_INSTALLED',ledger,project:PROJECT,realtime:native.version,runtime_identity:'receipt_matched_and_rechecked',candidate:candidate.sha256,
   existingData:readOnly?'not_modified':'unchanged_in_install_transaction',...(reconcile?{original_install_preservation:'not_reestablished_by_reconciliation'}:{}),
   push:ledger===55?'disabled_unconfigured_empty':'not_installed',external_notifications:'not_dispatched'}))
  return 0
 }catch{
  error(JSON.stringify({code:'PUSH55_NOT_CONFIRMED',stage,sql_dispatch:dispatch,...diagnostics(result),mutation_outcome:readOnly?'not_dispatched':dispatch==='attempted'?'unconfirmed':'not_dispatched',action:'stop_preserve_evidence_obtain_read_only_reconciliation'}))
  return 1
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)process.exitCode=await main(process.argv.slice(2))
