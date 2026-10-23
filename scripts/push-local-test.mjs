// Local owner terminal only. Importing this file never dispatches anything.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {pathToFileURL} from 'node:url'
import {inspectFresh} from './linux-fresh.mjs'
import {localInvocation,assertReceipts} from './linux-dev/runtime.mjs'
import {pushMigration} from './linux-dev/schema.mjs'
import {databaseAdapter,assertPushEnvironment} from './push-notifications.mjs'
import {loadPushKeys,pushDependencyInfo} from './push/config.mjs'
import {createSender} from './push/delivery.mjs'
import {parseLocalTest,enrollSql,claimSql,sendOnce} from './push/local-test.mjs'

export async function localTestMain(args,{invocation=localInvocation,environment=assertPushEnvironment,dependencies=pushDependencyInfo,
 read=path=>readFileSync(path),loadKeys=loadPushKeys,inspect=inspectFresh,receipts=assertReceipts,execute=spawnSync,
 sender=createSender,log=console.log,error=console.error,signal}={}){
 let stage='arguments',sql='not_reached',external='not_reached',mode
 try{
  const parsed=parseLocalTest(args);mode=parsed.mode
  stage='owner_terminal';invocation();environment(process.env);dependencies()
  stage='source_identity'
  assert.equal(createHash('sha256').update(read('supabase/pending-migrations/'+pushMigration.filename)).digest('hex'),pushMigration.sha256)
  stage='private_configuration';const keys=await loadKeys(parsed.file)
  stage='runtime_identity';const initial=await inspect();receipts(initial.docker.identity)
  const recheck=async()=>{
   stage='runtime_identity'
   const current=await inspect();receipts(current.docker.identity)
   assert.deepEqual(current.docker.identity,initial.docker.identity)
   return current
  }
  const run=async(input)=>{
   const current=await recheck(),command=current.docker.psqlCommand('beyuno_local_push_test')
   assert.ok(!signal?.aborted,'PUSH_TEST_INTERRUPTED')
   stage='database';sql='attempted'
   const result=execute(command.file,command.args,{cwd:command.cwd,env:command.env,input,encoding:'utf8',timeout:20000,maxBuffer:128*1024,stdio:['pipe','pipe','pipe']})
   assert.ok(!result.error&&!result.signal&&result.status===0,'PUSH_TEST_DATABASE_UNCONFIRMED')
   return JSON.parse(result.stdout.trim())
  }
  if(mode==='--enroll-public-key'){
   const result=await run(enrollSql(initial.migrations,keys.publicKey))
   assert.equal(result,'public_key_enrolled_push_disabled')
   log(JSON.stringify({code:'PUSH_LOCAL_PUBLIC_KEY_ENROLLED',push:'disabled',external_notifications:'not_dispatched'}))
   return 0
  }
  // Create no sender at all in enrollment mode. This sender has no retry loop.
  const send=sender(keys)
  const outcome=await sendOnce({target:parsed.target,signal,
   claim:()=>run(claimSql(initial.migrations,keys.publicKey,parsed.target)),
   database:async(name,...values)=>{
    assert.ok(['push_authorize','push_result'].includes(name))
    const current=await recheck(),command=current.docker.psqlCommand('beyuno_local_push_test')
    // After dispatch, even an interrupt must allow an exact outcome to be recorded.
    assert.ok(name==='push_result'||!signal?.aborted,'PUSH_TEST_INTERRUPTED')
    stage=name;sql='attempted'
    return databaseAdapter(command,current.migrations,execute)(name,...values)
   },
   send:async job=>{
    // push_authorize was just checked in the revalidated runtime. Add no
    // asynchronous work between that current eligibility check and the sender.
    stage='sender';external='possibly_dispatched'
    return send(job)
   },
   onStage:value=>{stage=value},
  })
  log(JSON.stringify({code:'PUSH_LOCAL_ONESHOT_FINISHED',...outcome,display:'not_confirmed_by_provider_acknowledgment'}))
  return outcome.state==='accepted'?0:1
 }catch{
  error(JSON.stringify({code:'PUSH_LOCAL_TEST_NOT_CONFIRMED',mode:mode==='--enroll-public-key'?'enrollment':mode==='--send-once'?'one_shot':'not_validated',
   stage,database_dispatch:sql,external_dispatch:external,action:'stop_preserve_records_no_automatic_retry'}))
  return 1
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const stop=new AbortController();process.once('SIGINT',()=>stop.abort());process.once('SIGTERM',()=>stop.abort())
 process.exitCode=await localTestMain(process.argv.slice(2),{signal:stop.signal})
}
