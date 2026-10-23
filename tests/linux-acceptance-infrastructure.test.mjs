// No real Docker, SQL, HTTP, users, Storage, Playwright browser, or private runtime writes.
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm,readFile,writeFile,chmod,lstat,symlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {EventEmitter} from 'node:events'
import {groups,groupById,parseCommand,assertDriverPath,PROJECT,API} from '../scripts/linux-acceptance/manifest.mjs'
import {createJournal,RECORD} from '../scripts/linux-acceptance/state.mjs'
import {counts,assertClean} from '../scripts/linux-acceptance/observation.mjs'
import {createScope} from '../scripts/linux-acceptance/scope.mjs'
import {createBrowserBroker} from '../scripts/linux-acceptance/browser.mjs'
import {runGroup} from '../scripts/linux-acceptance/runner.mjs'
import {resumeCleanup,reconcilePending} from '../scripts/linux-acceptance/recovery.mjs'
import {acceptanceMain} from '../scripts/linux-acceptance.mjs'
import {requireLiveAdapter} from '../scripts/linux-acceptance/live.mjs'
const identity={daemonId:'fake-linux-daemon',containerId:'a'.repeat(64),policyDigest:'b'.repeat(64)},reviewed='c'.repeat(64)
const start='2026-10-20T10:00:00.000Z',observedAt='2026-10-20T10:00:02.000Z'
const runtime=()=>({project:PROJECT,endpoint:API,identity:{...identity},started:true,smoke:'verified_clean',pending:false})
const evidence=()=>({project:PROJECT,endpoint:API,identity:{...identity},readOnly:true,observedAt,dispatchQuiescent:true,
 betaInitialized:false,productionEnabled:false,migrationCount:51,unownedRows:0,
 schemaDigest:'1'.repeat(64),migrationsDigest:'2'.repeat(64),seedDigest:'3'.repeat(64),controlsDigest:'4'.repeat(64),
 counts:Object.fromEntries(counts.map(k=>[k,0])),users:[],objects:[],resources:[],physicalKeys:[]})
const clone=structuredClone
async function temp(fn){const dir=await mkdtemp(join(tmpdir(),'beyuno-linux-e2e-fake-'));try{return await fn(dir)}finally{await rm(dir,{recursive:true,force:true})}}
function fixture(dir){
 const journal=createJournal({dir}),value=evidence(),calls=[]
 let observed=0
 function sync(){value.counts.authUsers=value.users.length;value.counts.authIdentities=value.users.length;value.counts.applicationRows=value.users.length*3}
 const driver={
  async run(ctx){for(let i=0;i<2;i++)await ctx.operation('signup',i);return {checks:groupById('auth').cases.map(id=>({id,status:'passed'}))}},
  async dispatch({action,target}){
   const record=journal.read();assert.equal(record.current.events.at(-1).kind,'intent','durable intent must precede fake side effects')
   calls.push(action)
   if(action==='signup'){
    const id=randomUUID();value.users.push({id,email:target.email,createdAt:'2026-10-20T10:00:01.000Z',originUserId:id,originRecordedAt:'2026-10-20T10:00:01.000Z'});sync();return {userId:id}
   }
  },
  async cleanup({target}){assert.equal(journal.read().current.events.at(-1).kind,'cleanup-intent');calls.push('cleanup:'+target.kind);if(target.kind==='account'){value.users=value.users.filter(u=>u.id!==target.id);sync()}},
  async close(){calls.push('close')},
 }
 const args={group:'auth',reviewed,currentReview:reviewed,ownerAuthorized:'run:auth',preflight:async()=>runtime(),observe:async({nonce}={})=>{observed++;return {...clone(value),nonce}},driver,journal,now:()=>start,timeoutMs:1000}
 return {args,journal,value,calls,sync,observed:()=>observed}
}
test('manifest is ordered, frozen, explicit and excludes every unsafe or legacy executable',()=>{
 assert.deepEqual(groups.map(g=>g.id),['auth','profile','matching','chat','disclosure','photos','safety','resilience'])
 for(const group of groups){
  assertDriverPath(group,group.driver);assert.equal(group.implemented,group.id==='auth');assert.ok(group.actions.length&&group.cases.length&&group.cleanup.length&&group.abort.length)
  for(const path of ['tests/matching-beta-db.test.mjs','tests/preferences-db.test.mjs','tests/matching-snapshots-db.test.mjs','tests/private-photo-local.test.mjs','tests/*','scripts/chat-local-acceptance.mjs'])assert.throws(()=>assertDriverPath(group,path))
  assert.throws(()=>group.actions.push('beta_initialize_clean'))
 }
 assert.ok(!JSON.stringify(groups).includes('beta_initialize_clean'))
})
test('command parser requires exact per-group acknowledgement and review digest',()=>{
 assert.equal(parseCommand(['--fresh-synthetic-linux-e2e','run','auth','--owner-authorize=run:auth','--reviewed='+reviewed]).group,'auth')
 for(const args of [[],['run','auth'],['--fresh-synthetic-linux-e2e','run','auth'],['--fresh-synthetic-linux-e2e','run','auth','--owner-authorize=run:photos','--reviewed='+reviewed],['--fresh-synthetic-linux-e2e','run','matching-beta-db','--owner-authorize=run:matching-beta-db','--reviewed='+reviewed],['--fresh-synthetic-linux-e2e','status','--url',API]])assert.throws(()=>parseCommand(args))
})
test('only Auth is enrolled, and missing Auth enrollment approvals or unsupported groups stop before runtime or writes',async()=>{
 for(const group of groups){
  if(group.id==='auth')assert.equal(typeof requireLiveAdapter(group.id),'function')
  else assert.throws(()=>requireLiveAdapter(group.id),/LIVE_ADAPTER_NOT_IMPLEMENTED/)
  let touched=false;const output=[]
  const status=await acceptanceMain(['--fresh-synthetic-linux-e2e','run',group.id,`--owner-authorize=run:${group.id}`,'--reviewed='+reviewed],{
   review:()=>reviewed,preflight:()=>{touched=true},execute:()=>{touched=true},journal:{read:()=>{touched=true}},error:x=>output.push(x),log:()=>{touched=true},
  })
  assert.equal(status,1);assert.equal(touched,false);assert.equal(JSON.parse(output[0]).code,group.id==='auth'?'OWNER_REVIEW_REQUIRED':'LIVE_ADAPTER_NOT_IMPLEMENTED')
 }
})
test('files-only plan and status do not inspect Docker or read SQL',async()=>{
 let calls=0;const options={review:()=>reviewed,preflight:()=>assert.fail('no live inspection'),adapterFor:()=>assert.fail('no live adapters'),journal:{read:()=>{calls++;return null}},log:()=>{},error:()=>{}}
 assert.equal(await acceptanceMain(['--fresh-synthetic-linux-e2e','plan'],options),0);assert.equal(calls,0)
 assert.equal(await acceptanceMain(['--fresh-synthetic-linux-e2e','status'],options),0);assert.equal(calls,1)
})
test('wrong project, daemon, endpoint, receipt, pending state and approval stop dispatch',async()=>temp(async dir=>{
 for(const mutate of [f=>f.args.ownerAuthorized='run:photos',f=>f.args.currentReview='d'.repeat(64),f=>f.args.preflight=async()=>({...runtime(),project:'dating-app'}),f=>f.args.preflight=async()=>({...runtime(),endpoint:'http://127.0.0.1:55321'}),f=>f.args.preflight=async()=>({...runtime(),smoke:'rollback_unconfirmed'}),f=>f.args.preflight=async()=>({...runtime(),pending:true}),f=>f.value.identity.daemonId='wrong-daemon']){
  await temp(async isolated=>{const f=fixture(isolated);mutate(f);await assert.rejects(runGroup(f.args));assert.ok(!f.calls.includes('signup'))})
 }
 assert.equal((await lstat(dir)).mode&0o7777,0o700)
}))
test('any nonzero baseline, enabled beta/publication or missing proof rejects first signup',async()=>{
 for(const mutate of [v=>{v.counts.authUsers=1;v.users=[{id:randomUUID(),email:'protected@example.invalid'}]},v=>v.counts.authSessions=1,v=>v.counts.authAuditEntries=1,v=>v.counts.applicationRows=1,v=>v.counts.storageObjects=1,v=>v.betaInitialized=true,v=>v.productionEnabled=true,v=>delete v.controlsDigest,v=>delete v.counts.authMfaFactors])await temp(async dir=>{
  const f=fixture(dir);mutate(f.value);await assert.rejects(runGroup(f.args));assert.ok(!f.calls.includes('signup'));assert.equal(f.journal.read().current.status,'failed')
 })
})
test('completed fake group records intent/evidence/cleanup, removes only owned resources and releases lock',async()=>temp(async dir=>{
 const f=fixture(dir),result=await runGroup(f.args)
 assert.equal(result.status,'verified_clean');assert.equal(f.journal.read().current.status,'verified_clean')
 assert.equal(f.calls.filter(c=>c==='signup').length,2);assert.equal(f.calls.filter(c=>c==='cleanup:account').length,2)
 await assert.rejects(lstat(join(dir,'operation.lock')),{code:'ENOENT'})
 assert.equal((await lstat(join(dir,RECORD))).mode&0o7777,0o600)
 const text=await readFile(join(dir,RECORD),'utf8');assert.ok(!/"(?:password|access_token|service_role|secret)"\s*:/i.test(text))
 assert.ok(f.journal.read().current.events.some(e=>e.kind==='checks'))
}))
test('a later group requires prior verified-clean evidence bound to runtime and reviewed source',async()=>temp(async dir=>{
 const f=fixture(dir);f.args.group='profile';f.args.ownerAuthorized='run:profile'
 await assert.rejects(runGroup(f.args),/DEPENDENCY_EVIDENCE_REQUIRED/);assert.equal(f.observed(),0)
}))
test('fixture handles cannot be forged, transferred across runs or selected by arbitrary account ID',()=>{
 const make=()=>createScope({runId:randomUUID(),startedAt:start,group:groupById('auth')}),a=make(),b=make()
 assert.throws(()=>a.resolve({kind:'account',id:randomUUID()}),/OWNERSHIP_CAPABILITY_REQUIRED/)
 assert.throws(()=>a.resolve(b.registration(0)),/OWNERSHIP_CAPABILITY_REQUIRED/)
 assert.throws(()=>a.account(0),/REGISTERED_ACCOUNT_REQUIRED/)
 assert.throws(()=>a.registration('../../protected'))
})
test('registration requires a new timestamp, exact precommitted email and server-origin proof',()=>{
 for(const mutate of [u=>u.email='protected@example.invalid',u=>u.createdAt='2020-01-01T00:00:00Z',u=>u.originUserId=randomUUID(),u=>u.originRecordedAt='2020-01-01T00:00:00Z']){
  const scope=createScope({runId:randomUUID(),startedAt:start,group:groupById('auth')}),obs=evidence(),id=randomUUID(),user={id,email:scope.plan[0].email,createdAt:observedAt,originUserId:id,originRecordedAt:observedAt};mutate(user);obs.users=[user]
  assert.throws(()=>scope.accept(obs,{signupSlot:0}))
 }
})
test('unexpected concurrent identities and registration acknowledgment mismatches remain blocked',async()=>{
 for(const fault of ['foreign','wrong-ack'])await temp(async dir=>{
  const f=fixture(dir),dispatch=f.args.driver.dispatch
  f.args.driver.dispatch=async value=>{const result=await dispatch(value);if(fault==='foreign'){f.value.users.push({...f.value.users[0],id:randomUUID(),email:'not-ours@example.invalid'});f.sync()}else result.userId=randomUUID();return result}
  await assert.rejects(runGroup(f.args));assert.ok(await lstat(join(dir,'operation.lock')));assert.ok(!f.calls.some(c=>c.startsWith('cleanup:')))
 })
})
test('schema/grants/triggers, migrations, seed and control fingerprints must remain unchanged',async()=>{
 for(const field of ['schemaDigest','migrationsDigest','seedDigest','controlsDigest'])await temp(async dir=>{
  const f=fixture(dir),dispatch=f.args.driver.dispatch
  f.args.driver.dispatch=async input=>{const result=await dispatch(input);f.value[field]='f'.repeat(64);return result}
  await assert.rejects(runGroup(f.args));assert.notEqual(f.journal.read().current.status,'verified_clean')
 })
})
test('incomplete checks, missing cleanup evidence and surviving sessions prevent completion',async()=>{
 for(const fault of ['checks','cleanup','sessions'])await temp(async dir=>{
  const f=fixture(dir),run=f.args.driver.run,cleanup=f.args.driver.cleanup
  if(fault==='checks')f.args.driver.run=async ctx=>{await run(ctx);return {checks:[]}}
  if(fault==='cleanup')f.args.driver.cleanup=async()=>{}
  if(fault==='sessions')f.args.driver.cleanup=async input=>{await cleanup(input);f.value.counts.authSessions=1}
  await assert.rejects(runGroup(f.args));assert.notEqual(f.journal.read().current.status,'verified_clean');assert.ok(await lstat(join(dir,'operation.lock')))
  await assert.rejects(runGroup(f.args),/PENDING_ACCEPTANCE_BLOCKS_RUNS/)
 })
})
test('timeout and interruption after intent retain uncertainty across fresh journal instances',async()=>{
 for(const fault of ['timeout','signal'])await temp(async dir=>{
  const f=fixture(dir),abort=new AbortController();f.args.signal=abort.signal;f.args.timeoutMs=15
  f.args.driver.dispatch=async()=>{if(fault==='signal')abort.abort();return new Promise(()=>{})}
  await assert.rejects(runGroup(f.args),/DISPATCH_OR_CLEANUP_UNCONFIRMED/)
  assert.equal(createJournal({dir}).read().current.status,'uncertain');assert.ok(await lstat(join(dir,'operation.lock')))
  assert.ok(!f.calls.some(c=>c.startsWith('cleanup:')))
 })
})
test('global lock prevents overlapping suites without replacing the first operation',async()=>temp(async dir=>{
 const f=fixture(dir),held=f.journal.acquire();await assert.rejects(runGroup(f.args),/EEXIST/);held.assertHeld();held.release()
}))
test('journal edits, secret payloads, symlinks, unsafe modes and partial writes fail closed',async()=>{
 await temp(async dir=>{
  const f=fixture(dir);await runGroup(f.args)
  const path=join(dir,RECORD),saved=await readFile(path,'utf8'),record=JSON.parse(saved);record.current.group='photos'
  await writeFile(path,JSON.stringify(record));assert.throws(()=>createJournal({dir}).read())
  await writeFile(path,saved);await chmod(path,0o644);assert.throws(()=>createJournal({dir}).read());await chmod(path,0o600)
  await writeFile(join(dir,RECORD+'.orphan.tmp'),'synthetic',{mode:0o600});assert.throws(()=>createJournal({dir}).read(),/PARTIAL_JOURNAL_WRITE/)
 })
 await temp(async dir=>{await symlink('/dev/null',join(dir,RECORD));assert.throws(()=>createJournal({dir}).read())})
 await temp(async dir=>{const f=fixture(dir);f.args.driver.run=async()=>{f.journal.append('running','intent',{password:'do not store'});return {}};await assert.rejects(runGroup(f.args));assert.ok(!(await readFile(join(dir,RECORD),'utf8')).includes('do not store'))})
})
test('unknown committed signup is not adopted during read-only recovery reconciliation',async()=>temp(async dir=>{
 const f=fixture(dir);f.args.driver.dispatch=async()=>{throw Error('private backend details')}
 await assert.rejects(runGroup(f.args));assert.throws(()=>reconcilePending(f.journal.read(),evidence(),runtime()),/UNREGISTERED_COMMIT/)
}))
test('separately authorized exact cleanup resumes a known partial teardown idempotently',async()=>temp(async dir=>{
 const f=fixture(dir),cleanup=f.args.driver.cleanup;let first=true
 f.args.driver.cleanup=async input=>{await cleanup(input);if(first){first=false;throw Error('lost cleanup acknowledgment')}}
 await assert.rejects(runGroup(f.args));assert.equal(f.value.users.length,1)
 const before=f.calls.filter(c=>c==='cleanup:account').length
 const result=await resumeCleanup({reviewed,currentReview:reviewed,ownerAuthorized:'cleanup:auth',preflight:async()=>runtime(),observe:f.args.observe,driver:{cleanup},journal:createJournal({dir}),assertOrphaned:()=>{}})
 assert.equal(result.status,'verified_clean');assert.equal(f.calls.filter(c=>c==='cleanup:account').length,before+1)
 await assert.rejects(lstat(join(dir,'operation.lock')),{code:'ENOENT'});await assert.rejects(lstat(join(dir,'recovery.lock')),{code:'ENOENT'})
}))
test('cleanup requires a separate approval, quiescence proof and exact runtime identity',async()=>{
 for(const fault of ['approval','quiescence','daemon'])await temp(async dir=>{
  const f=fixture(dir);f.args.driver.cleanup=async()=>{throw Error('unconfirmed')};await assert.rejects(runGroup(f.args))
  if(fault==='quiescence')f.value.dispatchQuiescent=false
  if(fault==='daemon')f.value.identity.daemonId='foreign-daemon'
  const before=f.calls.filter(c=>c.startsWith('cleanup:')).length
  await assert.rejects(resumeCleanup({reviewed,currentReview:reviewed,ownerAuthorized:fault==='approval'?'run:auth':'cleanup:auth',preflight:async()=>runtime(),observe:f.args.observe,driver:f.args.driver,journal:createJournal({dir}),assertOrphaned:()=>{}}))
  assert.equal(f.calls.filter(c=>c.startsWith('cleanup:')).length,before)
 })
})
function fakeBrowser(){
 const contexts=[],browser={async newContext(options){
  const c=new EventEmitter();Object.assign(c,{options,user:null,closed:false,async route(_pattern,handler){c.routeHandler=handler},async routeWebSocket(_pattern,handler){c.wsHandler=handler},async newPage(){return {}},async close(){c.closed=true}});contexts.push(c);return c
 }}
 return {browser,contexts}
}
test('browser contexts are isolated; foreign identity, stolen handles and storageState reuse are rejected',async()=>{
 const scope=createScope({runId:randomUUID(),startedAt:start,group:groupById('auth')}),obs=evidence()
 for(let slot=0;slot<2;slot++){const id=randomUUID();obs.users.push({id,email:scope.plan[slot].email,createdAt:observedAt,originUserId:id,originRecordedAt:observedAt});scope.accept(obs,{signupSlot:slot})}
 const f=fakeBrowser(),broker=createBrowserBroker({...f,resolveAccount:scope.resolve,beforeRequest:async()=>{},afterResponse:async()=>{},markUncertain:()=>{},verifyIdentity:async context=>context.user})
 const a=scope.account(0),b=scope.account(1),sa=await broker.open(a),sb=await broker.open(b)
 assert.notEqual(f.contexts[0],f.contexts[1]);assert.equal(f.contexts[0].options.storageState,undefined);assert.equal(f.contexts[0].options.serviceWorkers,'block')
 f.contexts[0].user=scope.resolve(a).id;f.contexts[1].user=scope.resolve(b).id
 await broker.use(sa,a,async()=>{});await broker.use(sb,b,async()=>{})
 await assert.rejects(broker.use(sa,b,async()=>{}));await assert.rejects(broker.open(a));await assert.rejects(broker.open({id:scope.resolve(a).id}))
 f.contexts[0].user=scope.resolve(b).id;await assert.rejects(broker.use(sa,a,async()=>{}));await broker.close()
 assert.ok(f.contexts.every(c=>c.closed))
})
test('anonymous signup context binds only to the independently registered matching slot',async()=>{
 const scope=createScope({runId:randomUUID(),startedAt:start,group:groupById('auth')}),f=fakeBrowser(),seen=[]
 const broker=createBrowserBroker({...f,resolveAccount:scope.resolve,beforeRequest:async x=>seen.push(x.account),afterResponse:async()=>{},markUncertain:()=>{},verifyIdentity:async context=>context.user})
 const registration=scope.registration(0),session=await broker.open(registration)
 await broker.use(session,registration,async()=>{},{before:'anonymous',after:'anonymous'})
 const obs=evidence(),id=randomUUID();obs.users=[{id,email:scope.plan[0].email,createdAt:observedAt,originUserId:id,originRecordedAt:observedAt}];scope.accept(obs,{signupSlot:0});const account=scope.account(0)
 broker.bind(session,registration,account)
 await broker.use(session,account,async()=>{f.contexts[0].user=id},{before:'anonymous',after:'authenticated'})
 await f.contexts[0].routeHandler({request:()=>({url:()=>API+'/auth/v1/user',method:()=> 'GET'}),continue:async()=>{},abort:async()=>assert.fail('must allow exact local target')})
 assert.equal(seen[0],account);await broker.close()
})
test('browser external targets and unjournaled API dispatch abort before continuation',async()=>{
 for(const url of ['https://remote.invalid','http://127.0.0.1:55321/auth/v1/user',API+'/auth/v1/user']){
  const f=fakeBrowser(),account={},uncertain=[]
  const broker=createBrowserBroker({...f,resolveAccount:()=>({kind:'account',id:randomUUID()}),beforeRequest:async()=>{throw Error('no durable intent')},afterResponse:async()=>{},markUncertain:code=>uncertain.push(code),verifyIdentity:async()=>null})
  await broker.open(account);let aborted=false,continued=false
  await f.contexts[0].routeHandler({request:()=>({url:()=>url,method:()=> 'POST'}),continue:async()=>{continued=true},abort:async()=>{aborted=true}})
  assert.equal(aborted,true);assert.equal(continued,false);assert.equal(uncertain.length,1);await broker.close()
 }
})
test('cleanup verifier rejects missing Auth/Storage removal rather than trusting a successful client',()=>{
 const v=evidence();assertClean(v,identity)
 for(const field of counts){const changed=clone(v);changed.counts[field]=1;assert.throws(()=>assertClean(changed,identity))}
})
test('concurrent or unawaited mutation attempts cannot escape the operation interlock',async()=>{
 for(const fault of ['concurrent','unawaited'])await temp(async dir=>{
  const f=fixture(dir);f.args.timeoutMs=50
  if(fault==='concurrent')f.args.driver.run=async ctx=>Promise.all([ctx.operation('signup',0),ctx.operation('signup',1)])
  else{
   f.args.driver.dispatch=async()=>new Promise(()=>{})
   f.args.driver.run=async ctx=>{void ctx.operation('signup',0).catch(()=>{});return {checks:groupById('auth').cases.map(id=>({id,status:'passed'}))}}
  }
  await assert.rejects(runGroup(f.args));assert.ok(f.calls.filter(c=>c==='signup').length<=1)
  assert.equal(f.journal.read().current.status,'uncertain');assert.ok(await lstat(join(dir,'operation.lock')))
 })
})
test('forbidden activation actions and forged subject IDs never reach the dispatcher',async()=>{
 for(const [action,subject] of [['beta_initialize_clean',0],['login',{id:randomUUID()}]])await temp(async dir=>{
  const f=fixture(dir);f.args.driver.run=async ctx=>ctx.operation(action,subject)
  await assert.rejects(runGroup(f.args));assert.ok(!f.calls.includes(action))
 })
})
test('stale observation nonces fail before registration',async()=>temp(async dir=>{
 const f=fixture(dir);f.args.observe=async()=>evidence();await assert.rejects(runGroup(f.args));assert.ok(!f.calls.includes('signup'))
}))
test('cleanup can establish cleanliness without falsely passing a failed group',async()=>temp(async dir=>{
 const f=fixture(dir),run=f.args.driver.run
 f.args.driver.run=async ctx=>{await run(ctx);return {checks:[]}}
 await assert.rejects(runGroup(f.args))
 const result=await resumeCleanup({reviewed,currentReview:reviewed,ownerAuthorized:'cleanup:auth',preflight:async()=>runtime(),observe:f.args.observe,driver:f.args.driver,journal:createJournal({dir}),assertOrphaned:()=>{}})
 assert.equal(result.status,'cleaned_failed')
 f.args.group='profile';f.args.ownerAuthorized='run:profile'
 await assert.rejects(runGroup(f.args),/DEPENDENCY_EVIDENCE_REQUIRED/)
}))
test('resource certificates reject mixed relationships, foreign Storage and missing asset ownership',()=>{
 const group=groupById('photos'),scope=createScope({runId:randomUUID(),startedAt:start,group}),obs=evidence()
 for(let slot=0;slot<2;slot++){const id=randomUUID();obs.users.push({id,email:scope.plan[slot].email,createdAt:observedAt,originUserId:id,originRecordedAt:observedAt});scope.accept(obs,{signupSlot:slot})}
 const ownerId=obs.users[0].id,createdAt=observedAt
 for(const resource of [{kind:'match',id:randomUUID(),ownerId,createdAt,memberIds:[ownerId,randomUUID()]},{kind:'photo-asset',id:randomUUID(),ownerId:randomUUID(),createdAt}])assert.throws(()=>scope.accept({...obs,resources:[resource]}))
 const object={id:randomUUID(),ownerId,createdAt,assetId:randomUUID(),key:randomUUID()+'.jpg'}
 assert.throws(()=>scope.accept({...obs,objects:[object],physicalKeys:[object.key]}),/ASSET_OWNERSHIP_REQUIRED/)
 const valid={...obs,resources:[{kind:'photo-asset',id:object.assetId,ownerId,createdAt}],objects:[object],physicalKeys:[object.key]}
 scope.accept(valid);assert.equal(scope.resolve(scope.cleanupHandles()[0]).kind,'storage-object')
 assert.throws(()=>scope.accept({...valid,physicalKeys:[object.key,randomUUID()+'.jpg']}),/UNATTRIBUTED_STORAGE_OBJECT/)
 assert.throws(()=>scope.accept({...obs,resources:[{kind:'mail-message',id:'synthetic-mail-id',ownerId,createdAt,recipient:'not-ours@example.invalid'}]}),/MAIL_OWNERSHIP_REQUIRED/)
})
test('recovery will not adopt an unrelated operation lock or unknown committed resource',async()=>{
 await temp(async dir=>{
  const f=fixture(dir);f.args.driver.cleanup=async()=>{throw Error('uncertain')};await assert.rejects(runGroup(f.args))
  const path=join(dir,'operation.lock'),lock=JSON.parse(await readFile(path,'utf8'));lock.operation=randomUUID();await writeFile(path,JSON.stringify(lock))
  await assert.rejects(resumeCleanup({reviewed,currentReview:reviewed,ownerAuthorized:'cleanup:auth',preflight:async()=>runtime(),observe:f.args.observe,driver:f.args.driver,journal:createJournal({dir}),assertOrphaned:()=>{}}),/ACCEPTANCE_LOCK_IDENTITY_REJECTED/)
 })
 await temp(async dir=>{
  const f=fixture(dir);f.args.driver.cleanup=async()=>{throw Error('uncertain')};await assert.rejects(runGroup(f.args))
  f.value.resources.push({kind:'message',id:randomUUID(),ownerId:f.value.users[0].id,createdAt:observedAt})
  assert.throws(()=>reconcilePending(f.journal.read(),f.value,runtime()),/UNKNOWN_COMMITTED_RESOURCE/)
 })
})
test('closing a browser is insufficient cleanup proof when API dispatch is not quiescent',async()=>temp(async dir=>{
 const f=fixture(dir);f.args.driver.close=async()=>{f.value.dispatchQuiescent=false}
 await assert.rejects(runGroup(f.args));assert.ok(!f.calls.some(c=>c.startsWith('cleanup:')))
 assert.equal(f.journal.read().current.status,'uncertain')
}))
