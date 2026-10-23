// Explicit offline fakes only: no Docker, SQL, Auth, browser or provider access.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createECDH} from 'node:crypto'
import {readFileSync,readdirSync} from 'node:fs'
import {parseLocalTest,selection,enrollSql,claimSql,sendOnce} from '../scripts/push/local-test.mjs'
import {localTestMain} from '../scripts/push-local-test.mjs'
import {createSender} from '../scripts/push/delivery.mjs'
import {pushMigration} from '../scripts/linux-dev/schema.mjs'
import {validatePushOnce,checksSql,fixtureSql,wrapperBody,onceCategories,onceDiagnostics} from '../scripts/push/one-shot-disposable.mjs'

const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const target=selection(id(1),id(2),id(3)),file='/fake/private/vapid.json'
const curve=createECDH('prime256v1');curve.setPrivateKey(Buffer.alloc(32,1))
const keys={publicKey:curve.getPublicKey().toString('base64url'),privateKey:curve.getPrivateKey().toString('base64url'),subject:'https://example.invalid/dev'}
const job={id:id(4),lease:id(5),binding:target.subscription,attempts:1,endpoint:'https://updates.push.services.mozilla.com/wpush/fake',
 p256dh:keys.publicKey,auth:Buffer.alloc(16,1).toString('base64url'),expires_at:new Date(Date.now()+300000).toISOString()}
const migrations=readdirSync(new URL('../supabase/migrations/',import.meta.url)).sort().map(name=>({name}))
const args=['--send-once',file,target.recipient,target.subscription,target.event]

test('only explicit modes, canonical UUID selections and exact argument counts are accepted',()=>{
 assert.deepEqual(parseLocalTest(args),{mode:'--send-once',file,target})
 assert.deepEqual(parseLocalTest(['--enroll-public-key',file]),{mode:'--enroll-public-key',file})
 for(const bad of [[],['--send-once',file],['--linux-worker',file],['--send-once','relative',...args.slice(2)],
  [...args,'--retry'],['--enroll-public-key',file,'--enable'],[...args.slice(0,4),'http://evil.invalid'],
  ['--send-once',file,"';drop table x;--",target.subscription,target.event]])assert.throws(()=>parseLocalTest(bad))
})
test('SQL claim excludes concurrent queue/subscription changes and validates before global claim in one transaction',()=>{
 const sql=claimSql(migrations,keys.publicKey,target)
 assert.match(sql,/^begin;/);assert.match(sql,/commit;$/)
 assert.ok(sql.indexOf('private.lifecycle_gate()')<sql.indexOf('lock table'))
 assert.match(sql,/share row exclusive mode/)
 assert.match(sql,/count\(\*\) from private.push_subscriptions\)<>1/)
 assert.match(sql,/count\(\*\) from private.notification_events\)<>1/)
 assert.match(sql,/exists\(select 1 from private.notification_deliveries\)/)
 assert.match(sql,/exists\(select 1 from private.notification_message_windows\)/)
 assert.ok(sql.indexOf('PUSH_TEST_QUEUE_OR_ELIGIBILITY_REJECTED')<sql.indexOf('private.push_claim()'))
 assert.match(sql,/private\.push_allowed\(e,s\)/);assert.match(sql,/join private\.messages m on m.id::text=e.source_key/)
 for(const value of Object.values(target))assert.ok(sql.includes(value))
 assert.match(sql,/e.kind='message' and e.state='pending'/)
 assert.match(sql,/d\.state='leased' and d\.attempts=1/)
 assert.match(sql,/set local role push_delivery_backend/);assert.match(sql,/reset role;/)
 assert.match(sql,/not production_enabled/);assert.match(sql,/not clean_initialized/)
 assert.match(sql,/supabase_migrations.schema_migrations/)
 assert.doesNotMatch(sql,/push_tick|delete from|insert into private\.messages|update private\.conversations/i)
})
test('enrollment only pins the public key, requires an empty disabled local configuration, and cannot enable it',()=>{
 const sql=enrollSql(migrations,keys.publicKey)
 assert.match(sql,/application_origin='http:\/\/localhost:5173'/)
 assert.match(sql,/enabled=false/)
 assert.match(sql,/public_key is null or public_key=/)
 assert.match(sql,/update private.notification_config set public_key=/)
 assert.match(sql,/where singleton and not enabled/)
 for(const table of ['notification_preferences','push_subscriptions','notification_events','notification_deliveries','notification_message_windows','notification_view_leases'])assert.ok(sql.includes(`exists(select 1 from private.${table})`))
 assert.ok(sql.includes(keys.publicKey));assert.ok(!sql.includes(keys.privateKey));assert.ok(!sql.includes(keys.subject))
 assert.doesNotMatch(sql,/enabled\s*=\s*true|push_claim|push_tick|insert into/i)
 assert.throws(()=>enrollSql(migrations,'bad'))
})
function harness({claimJob=job,authorize=true,result=true,send=async()=>({result:'accepted',delay:30}),signal}={}){
 const calls=[]
 return {calls,run:()=>sendOnce({target,signal,claim:async()=>{calls.push(['claim']);return claimJob},
  database:async(name,...values)=>{calls.push([name,...values]);return name==='push_authorize'?authorize:result},
  send:async value=>{calls.push(['send',value.id]);return send(value)}})}
}
test('one selected delivery reuses claim/authorize/send/result once and never ticks or loops',async()=>{
 const h=harness(),result=await h.run()
 assert.deepEqual(h.calls.map(c=>c[0]),['claim','push_authorize','send','push_result'])
 assert.deepEqual(result,{state:'accepted',sender_invocations:1,provider_request_limit:1,automatic_retry:false})
})
for(const [name,claimJob] of [['wrong subscription',{...job,binding:id(99)}],['prior attempt',{...job,attempts:2}],
 ['missing job',null],['foreign provider',{...job,endpoint:'https://foreign.invalid/x'}]])test(`${name} is blocked before authorize/send`,async()=>{
 const h=harness({claimJob});await assert.rejects(h.run());assert.deepEqual(h.calls.map(c=>c[0]),['claim'])
})
test('current authorization rejection and pre-dispatch interruption never send',async()=>{
 const h=harness({authorize:false});assert.equal((await h.run()).state,'cancelled');assert.equal(h.calls.some(c=>c[0]==='send'),false)
 const controller=new AbortController();controller.abort()
 const stopped=harness({signal:controller.signal});await assert.rejects(stopped.run());assert.deepEqual(stopped.calls,[])
})
test('interruption after claim preserves the lease instead of trying another job',async()=>{
 const controller=new AbortController();let calls=0
 const result=await sendOnce({target,signal:controller.signal,claim:async()=>{controller.abort();return job},
  database:async()=>assert.fail('No further SQL'),send:async()=>{calls++;assert.fail('No send')}})
 assert.equal(result.state,'uncertain');assert.equal(calls,0)
})
for(const outcome of ['uncertain','retry','failed','invalid'])test(`${outcome} is recorded without another claim/send`,async()=>{
 const h=harness({send:async()=>({result:outcome,delay:30})}),result=await h.run()
 assert.equal(h.calls.filter(c=>c[0]==='send').length,1)
 assert.equal(h.calls.filter(c=>c[0]==='claim').length,1)
 assert.equal(h.calls.at(-1)[3],outcome==='retry'?'failed':outcome)
 assert.equal(result.state,outcome==='retry'?'failed_retry_suppressed':outcome)
})
test('lost result acknowledgment never triggers resend or another claim',async()=>{
 const h=harness({result:false});await assert.rejects(h.run(),/PUSH_RESULT_UNCONFIRMED/)
 assert.equal(h.calls.filter(c=>c[0]==='send').length,1)
 assert.equal(h.calls.filter(c=>c[0]==='claim').length,1)
})
test('concurrent one-shot invocations cannot reuse a committed claim in the fake database',async()=>{
 let leased=false,sends=0
 const run=()=>sendOnce({target,claim:async()=>{
  // Models the SQL gate/table-lock critical section; not live PostgreSQL proof.
  assert.equal(leased,false,'PUSH_TEST_QUEUE_OR_ELIGIBILITY_REJECTED');leased=true;return job
 },database:async()=>true,send:async()=>{sends++;return{result:'accepted',delay:30}}})
 const results=await Promise.allSettled([run(),run()])
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(sends,1)
})
test('real sender with a fake HTTP transport makes at most one request and retains generic payload',async()=>{
 let requests=0
 const send=createSender(keys,{send:async(_subscription,payload)=>{
  requests++;assert.deepEqual(JSON.parse(payload),{v:1,id:job.id,binding:job.binding})
  throw Object.assign(Error('SECRET_RAW_RESPONSE'),{statusCode:503})
 }})
 const h=harness({send});assert.equal((await h.run()).state,'failed_retry_suppressed');assert.equal(requests,1)
})

function cliFakes({fail,sqlFailure=false}={}){
 const calls=[],output=[]
 const identity={project:'beyuno-linux-fresh',daemonId:'fixed',containerId:'fixed',policyDigest:'fixed'}
 const options={
  invocation:()=>{calls.push('invocation');if(fail==='invocation')throw Error('SECRET_TERMINAL')},
  environment:()=>{calls.push('environment');if(fail==='environment')throw Error('SECRET_ENV')},dependencies:()=>{},
  read:path=>readFileSync(new URL('../'+path,import.meta.url)),
  loadKeys:async()=>{calls.push('keys');return keys},
  inspect:async()=>{calls.push('inspect');if(fail==='runtime')throw Error('SECRET_DOCKER');return {migrations,docker:{identity,psqlCommand:()=>({file:'/fake/docker',args:['fixed'],cwd:'/fake',env:{PATH:'/fake'}})}}},
  receipts:()=>{if(fail==='receipts')throw Error('SECRET_RECEIPT')},
  execute:(_file,_args,options)=>{
   calls.push(['sql',options.input])
   assert.equal(options.stdio.join(','),'pipe,pipe,pipe')
   if(sqlFailure)return{status:1,stdout:job.endpoint,stderr:'SECRET_SQL '+keys.privateKey}
   const stdout=options.input.includes('public_key_enrolled_push_disabled')?JSON.stringify('public_key_enrolled_push_disabled'):
    options.input.includes('beyuno_push_test.job')?JSON.stringify(job):'true'
   return{status:0,stdout,stderr:''}
  },
  sender:()=>{calls.push('sender_created');return async()=>{calls.push('send');return{result:'accepted',delay:30}}},
  log:value=>output.push(value),error:value=>output.push(value),
 }
 return{options,calls,output}
}
test('CLI enrollment never constructs a sender or dispatches, and emits no key material',async()=>{
 const f=cliFakes();assert.equal(await localTestMain(['--enroll-public-key',file],f.options),0)
 assert.ok(!f.calls.includes('sender_created'));assert.ok(!f.calls.includes('send'))
 const result=JSON.parse(f.output[0]);assert.equal(result.push,'disabled')
 for(const secret of [keys.publicKey,keys.privateKey,job.endpoint,job.auth,job.p256dh])assert.ok(!f.output.join('').includes(secret))
})
test('CLI selected send revalidates identity before each fixed SQL operation; no scheduler calls',async()=>{
 const f=cliFakes();assert.equal(await localTestMain(args,f.options),0)
 assert.equal(f.calls.filter(c=>c==='send').length,1)
 const sql=f.calls.filter(Array.isArray).map(c=>c[1]);assert.equal(sql.length,3)
 assert.ok(sql.every(s=>!s.includes('push_tick')))
 assert.equal(f.calls.filter(c=>c==='inspect').length,4)
 assert.equal(JSON.parse(f.output[0]).provider_request_limit,1)
})
for(const fail of ['invocation','environment','runtime','receipts'])test(`CLI ${fail} failure stops before SQL and suppresses raw exceptions`,async()=>{
 const f=cliFakes({fail});assert.equal(await localTestMain(args,f.options),1)
 assert.ok(!f.calls.some(Array.isArray));assert.ok(!f.calls.includes('send'))
 assert.ok(!f.output.join('').includes('SECRET'))
 assert.equal(JSON.parse(f.output[0]).external_dispatch,'not_reached')
})
test('SQL isolation rejection preserves records and never reaches sender',async()=>{
 const f=cliFakes({sqlFailure:true});assert.equal(await localTestMain(args,f.options),1)
 assert.ok(!f.calls.includes('send'))
 const result=JSON.parse(f.output[0]);assert.equal(result.database_dispatch,'attempted');assert.equal(result.external_dispatch,'not_reached')
 assert.ok(!f.output.join('').includes('SECRET'));assert.ok(!f.output.join('').includes(keys.privateKey));assert.ok(!f.output.join('').includes(job.endpoint))
})
test('changed source or runtime identity blocks dispatch without rewriting approvals',async()=>{
 const source=cliFakes();source.options.read=()=>Buffer.from('modified')
 assert.equal(await localTestMain(args,source.options),1);assert.ok(!source.calls.includes('inspect'))
 const f=cliFakes(),inspect=f.options.inspect;let n=0
 f.options.inspect=async()=>{const rt=await inspect();return ++n===1?rt:{...rt,docker:{...rt.docker,identity:{...rt.docker.identity,daemonId:'foreign'}}}}
 assert.equal(await localTestMain(args,f.options),1);assert.ok(!f.calls.some(Array.isArray));assert.ok(!f.calls.includes('send'))
 assert.equal(pushMigration.sha256,'1e26fe74e6cfb0ad9e05beeb35a03b41ac60100165abfd4fa9749536c177624a')
})
test('uncertain SQL result after sender is sanitized and cannot cause another provider attempt',async()=>{
 const f=cliFakes(),execute=f.options.execute
 f.options.execute=(file,args,options)=>options.input.includes('private.push_result(')
  ?{status:1,stdout:'SECRET',stderr:keys.privateKey}:execute(file,args,options)
 assert.equal(await localTestMain(args,f.options),1)
 assert.equal(f.calls.filter(c=>c==='send').length,1)
 const result=JSON.parse(f.output[0]);assert.equal(result.external_dispatch,'possibly_dispatched')
 assert.equal(result.action,'stop_preserve_records_no_automatic_retry')
 assert.ok(!f.output.join('').includes('SECRET'));assert.ok(!f.output.join('').includes(keys.privateKey))
})

const disposable={a:id(6),b:id(7),cid:id(8),event:id(9)}
test('disposable checks compile the actual wrappers and cover exact scope, revocation and rollback without a provider',()=>{
 const source=checksSql(migrations,disposable)
 for(const label of ['WRONG_RECIPIENT','WRONG_SUBSCRIPTION','WRONG_EVENT','WRONG_KEY','EXTRA_EVENT','EXTRA_SUBSCRIPTION',
  'PRIOR_DELIVERY','PRIOR_COOLDOWN','WRONG_LEDGER','DISABLED','OPTED_OUT','INACTIVE_SUBSCRIPTION',
  'EXPIRED_SESSION','REVOKED_SESSION','VIEWING','BLOCK','END','SUSPENSION','DELETION','EXPIRY',
  'CLAIM_EXACT','CLAIM_CANNOT_REPLAY','REVOKED_AFTER_CLAIM','CLAIM_ROLLED_BACK'])assert.ok(source.includes("'"+label+"'"),label)
 assert.match(source,/get stacked diagnostics code=returned_sqlstate,message=message_text/)
 assert.match(source,/before=pg_temp.push_once_digest\(\)/)
 assert.match(source,/rollback to claimed/);assert.ok(source.endsWith("select 'PUSH_ONCE_CHECKS_PASSED';"))
 assert.match(source,/set local role push_delivery_backend/)
 assert.match(fixtureSql(disposable),/public\.register_my_push/);assert.match(fixtureSql(disposable),/public\.send_message/)
 assert.doesNotMatch(source,/push_tick\(|runWorker|sendNotification|truncate|beta_initialize_clean/i)
 assert.equal(wrapperBody('begin;select true;commit;'),'select true;')
 for(const sql of ['select true;','begin;select true;','select true;commit;'])assert.throws(()=>wrapperBody(sql))
})
function disposableFake({missingCategory=false,denyReplay=true}={}){
 const calls=[],stages=[];let claims=0
 const fakeJob={...job,binding:'56000000-0000-4000-8000-000000000003'}
 const sql=body=>{
  calls.push(body)
  if(body.includes('create function pg_temp.push_once_digest'))return onceCategories.slice(missingCategory?2:1,4).map(s=>'PUSH_ONCE_PASS_'+s).join('\n')+'\nPUSH_ONCE_CHECKS_PASSED'
  if(body.includes('public_key_enrolled_push_disabled'))return JSON.stringify('public_key_enrolled_push_disabled')
  if(body.includes("jsonb_build_object('cid',m.conversation_id"))return JSON.stringify(disposable)
  if(body==='select id from private.notification_events;')return disposable.event
  if(body.includes('beyuno_push_test.job')){
   if(++claims>1&&denyReplay)throw {stdout:'',stderr:'ERROR:  P0001: PUSH_TEST_QUEUE_OR_ELIGIBILITY_REJECTED\n'}
   return JSON.stringify(fakeJob)
  }
  if(body.includes('private.push_result('))return 't'
  if(body.includes('insert into auth.sessions'))return ''
  return 'true'
 }
 return{calls,stages,options:{sql,migrations,stage:s=>stages.push(s)}}
}
test('new disposable mode uses five acknowledged SQL categories, actual full claim/enrollment and zero HTTP',async()=>{
 const f=disposableFake(),result=await validatePushOnce(f.options)
 assert.deepEqual(result.tests,onceCategories.map(s=>'PUSH_ONCE_PASS_'+s))
 assert.equal(result.provider_requests,0);assert.equal(result.scheduler,'not_started')
 assert.equal(f.calls.length,11);assert.equal(f.stages.length,4)
 assert.ok(f.calls.every(sql=>!sql.includes('push_tick(')))
 assert.match(f.calls.at(-1),/^begin;/);assert.match(f.calls.at(-1),/commit;$/)
 const runner=readFileSync(new URL('../scripts/validate-privacy-disposable.mjs',import.meta.url),'utf8')
 assert.match(runner,/if\(pushOnce\)push55=true/);assert.match(runner,/--push-once/)
 assert.match(runner,/m\.pushOnce=await validatePushOnce\(\{sql,migrations,stage\}\)/)
 assert.match(runner,/finally\{try\{cleanup\(path\)\}/)
})
test('disposable validation rejects missing categories and failure to fence a committed attempt',async()=>{
 await assert.rejects(validatePushOnce(disposableFake({missingCategory:true}).options),/PUSH_ONCE_CATEGORY_MISSING/)
 await assert.rejects(validatePushOnce(disposableFake({denyReplay:false}).options),/PUSH_ONCE_COMMITTED_REPLAY_REJECTED/)
})
test('disposable SQL diagnostics expose only reviewed assertion names and fixed operation markers',()=>{
 const source=checksSql(migrations,disposable)
 const known=onceDiagnostics({stdout:'PUSH_ONCE_STEP_SCOPE\n',stderr:'ERROR:  P0001: PUSH_ONCE_ASSERT_EXTRA_EVENT\n'},source)
 assert.deepEqual(known,{operation:'PUSH_ONCE_STEP_SCOPE',assertion:'PUSH_ONCE_ASSERT_EXTRA_EVENT'})
 for(const message of ['PUSH_ONCE_ASSERT_PRIVATE_EMAIL_TOKEN','private response','PUSH_ONCE_ASSERT_EXTRA_EVENT PRIVATE']){
  const parsed=onceDiagnostics({stdout:'PRIVATE\nPUSH_ONCE_STEP_REVOCATION\n',stderr:'ERROR:  P0001: '+message+'\n'},source)
  assert.deepEqual(parsed,{operation:'PUSH_ONCE_STEP_REVOCATION',assertion:'PUSH_ONCE_SQL_FAILURE_UNIDENTIFIED'})
 }
})
