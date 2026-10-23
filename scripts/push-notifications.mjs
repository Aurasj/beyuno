// Explicit owner-started Linux worker. Never starts on import/build or via HTTP.
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {pathToFileURL} from 'node:url'
import {localInvocation,assertReceipts} from './linux-dev/runtime.mjs'
import {inspectFresh} from './linux-fresh.mjs'
import {ROOT,rejectOverrides} from './linux-fresh/policy.mjs'
import {loadPushKeys,pushDependencyInfo,localDevelopmentSubject} from './push/config.mjs'
import {approvedLedgers,ledgerRowsSql,pushMigration} from './linux-dev/schema.mjs'
import {sqlLiteral as q} from './matching-worker-local-db.mjs'
import {createSender} from './push/delivery.mjs'
import {runWorker} from './push/worker.mjs'
export function assertPushEnvironment(env){
 for(const key of ['HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','http_proxy','https_proxy','all_proxy','NODE_USE_ENV_PROXY','NODE_TLS_REJECT_UNAUTHORIZED','NODE_EXTRA_CA_CERTS','SSL_CERT_FILE','SSL_CERT_DIR','NODE_DEBUG','NODE_DEBUG_NATIVE','DEBUG'])assert.ok(!Object.hasOwn(env,key),'PUSH_TRANSPORT_OVERRIDE_REJECTED')
}
export function databaseAdapter(command,migrations,execute=spawnSync){
 const arities={push_ready:0,push_tick:0,push_claim:0,push_authorize:2,push_result:4}
 assert.equal(approvedLedgers(migrations).at(-1).length,55)
 return async(name,...args)=>{
  assert.ok(Object.hasOwn(arities,name)&&args.length===arities[name],'PUSH_FIXED_OPERATION_REQUIRED')
  const body=pushTransaction(migrations,`set local role push_delivery_backend;
  select coalesce(to_jsonb(private.${name}(${args.map(q).join(',')})),'null'::jsonb);`)
  const r=execute(command.file,command.args,{cwd:command.cwd,env:command.env,input:body,encoding:'utf8',timeout:20000,maxBuffer:128*1024,stdio:['pipe','pipe','pipe']})
  if(r.error||r.signal||r.status!==0)throw Error('PUSH_DATABASE_UNCONFIRMED')
  if(name==='push_tick')return null
  try{return JSON.parse(r.stdout.trim())}catch{throw Error('PUSH_DATABASE_UNCONFIRMED')}
 }
}
// Shared fixed-target transaction guard. No arbitrary-SQL CLI accepts this body.
export function pushTransaction(migrations,body){
 const expected=approvedLedgers(migrations).at(-1);assert.equal(expected.length,55)
 return `begin;set local lock_timeout='5s';set local statement_timeout='10s';set local transaction_timeout='15s';
  do $$begin if current_database()<>'postgres' or session_user<>'postgres' or current_user<>'postgres' or current_setting('role')<>'none'
  or (${ledgerRowsSql}) is distinct from ${q(JSON.stringify(expected))}::jsonb
  or not exists(select 1 from private.operational_boundary where singleton and not production_enabled)
  then raise exception 'PUSH_LOCAL_SCHEMA_REQUIRED';end if;end$$;
  ${body}commit;`
}
export async function main(args){
 assert.ok(args.length===2&&['--linux-worker','--check-config'].includes(args[0]),'PUSH_EXPLICIT_MODE_REQUIRED')
 // This branch has no terminal requirement because it cannot access runtime/DB
 // or instantiate a sender. Live execution still uses the original TTY gate.
 if(args[0]==='--check-config'){
  assert.equal(process.platform,'linux');assert.equal(process.getuid(),1000);assert.equal(process.cwd(),ROOT)
  rejectOverrides(process.env);assertPushEnvironment(process.env)
  const dependency=pushDependencyInfo(),keys=await loadPushKeys(args[1])
  assert.equal(keys.subject,localDevelopmentSubject,'PUSH_LOCAL_DEVELOPMENT_SUBJECT_REQUIRED')
  console.log(JSON.stringify({code:'PUSH_LOCAL_CONFIG_VERIFIED',...dependency,permissions:'owner_only_outside_git',contact:'reserved_development_placeholder',runtime:'not_inspected',database:'not_accessed',scheduler:'not_started',external_notifications:'not_dispatched'}))
  return
 }
 localInvocation();assertPushEnvironment(process.env);pushDependencyInfo()
 assert.equal(createHash('sha256').update(readFileSync('supabase/pending-migrations/'+pushMigration.filename)).digest('hex'),pushMigration.sha256)
 const keys=await loadPushKeys(args[1])
 const runtime=await inspectFresh();assertReceipts(runtime.docker.identity)
 const execute=async(name,...values)=>{
  // The inspected daemon/DB is revalidated before each DB operation. No URL options.
  const current=await inspectFresh();assertReceipts(current.docker.identity);assert.deepEqual(current.docker.identity,runtime.docker.identity)
  return databaseAdapter(current.docker.psqlCommand('beyuno_local_push_worker'),current.migrations)(name,...values)
 }
 const stop=new AbortController();process.once('SIGINT',()=>stop.abort());process.once('SIGTERM',()=>stop.abort())
 await runWorker(execute,createSender(keys),keys.publicKey,{signal:stop.signal})
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{await main(process.argv.slice(2))}catch{console.error(process.argv[2]==='--check-config'?'PUSH_LOCAL_CONFIG_REJECTED: no runtime or delivery operation was performed.':'PUSH_WORKER_STOPPED: preserve delivery records; external outcome may be unconfirmed. No automatic recovery.');process.exitCode=1}}
