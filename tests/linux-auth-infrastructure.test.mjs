// Fake-only: never invokes SQL, Docker, HTTP, Auth, or real private state.
import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,rm,lstat} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {APP,API,PROJECT,groupById,manifestDigest} from '../scripts/linux-acceptance/manifest.mjs'
import {createRequestJournal,classifyAuthRequest,callbackTarget} from '../scripts/linux-acceptance/auth-requests.mjs'
import {confirmationFromMessage,createLocalInbox,createExactMailDelete,mailboxFor,INBOX} from '../scripts/linux-acceptance/auth-mail.mjs'
import {assertSession,assertPublicBrowserKey,allowedFrontend,validateIssuedSession} from '../scripts/linux-acceptance/auth-driver.mjs'
import {baselineSql,createBaselineObserver} from '../scripts/linux-acceptance/auth-observer.mjs'
import {ownedAccountSql,auditCertificate,assertAuthAbsence,createAuthCleanup} from '../scripts/linux-acceptance/auth-cleanup.mjs'
import {counts} from '../scripts/linux-acceptance/observation.mjs'
import {createJournal} from '../scripts/linux-acceptance/state.mjs'
import {runGroup} from '../scripts/linux-acceptance/runner.mjs'
import {resumeCleanup} from '../scripts/linux-acceptance/recovery.mjs'
import {createAuthReadBoundary} from '../scripts/linux-acceptance/auth-runtime.mjs'
const identity={daemonId:'fake-linux-daemon',containerId:'a'.repeat(64),policyDigest:'b'.repeat(64)},reviewed='c'.repeat(64)
const runId=randomUUID(),email=`lxe2e.${runId}.0@linux-fresh.invalid`,id=randomUUID(),nonce=randomUUID()
const start='2026-10-20T10:00:00.000Z',at='2026-10-20T10:00:02.000Z'
const runtime=()=>({project:PROJECT,endpoint:API,identity:{...identity},started:true,smoke:'verified_clean',pending:false})
const evidence=()=>({project:PROJECT,endpoint:API,identity:{...identity},readOnly:true,observedAt:at,dispatchQuiescent:true,betaInitialized:false,productionEnabled:false,migrationCount:51,unownedRows:0,
 counts:Object.fromEntries(counts.map(k=>[k,0])),schemaDigest:'1'.repeat(64),migrationsDigest:'2'.repeat(64),seedDigest:'3'.repeat(64),controlsDigest:'4'.repeat(64),users:[],objects:[],resources:[],physicalKeys:[]})
const callback=type=>API+'/auth/v1/verify?token='+'t'.repeat(32)+'&type='+type+'&redirect_to='+encodeURIComponent(APP+(type==='signup'?'/auth/callback':'/reset-password'))
function requestFixture(){const events=[];let uncertain=false;const requests=createRequestJournal({append:(status,kind,data)=>events.push({status,kind,data}),assertHeld:()=>{},markUncertain:()=>{uncertain=true}});return {requests,events,uncertain:()=>uncertain}}
test('Auth request intent and submission are durable before dispatch; acknowledgments contain no private payload',()=>{
 const f=requestFixture();f.requests.begin({action:'signup',requestId:nonce,target:{email}})
 const permit=f.requests.intent('POST',API+'/auth/v1/signup?redirect_to='+encodeURIComponent(APP+'/auth/callback'),{email})
 assert.equal(f.events.at(-1).kind,'request-intent');f.requests.submitted(permit);assert.equal(f.events.at(-1).kind,'request-submitted')
 f.requests.acknowledged(permit,{status:200,userId:id});f.requests.end();f.requests.assertQuiet()
 assert.ok(!/password|access_token|refresh_token|service_role/.test(JSON.stringify(f.events)))
 assert.throws(()=>f.requests.acknowledged(permit,{status:200}));assert.throws(()=>f.requests.submitted({}))
})
test('uncertain or interrupted Auth dispatch cannot be retried or declared quiescent',()=>{
 for(const submitted of [false,true]){
  const f=requestFixture();f.requests.begin({action:'login',requestId:nonce,target:{email,id}})
  const p=f.requests.intent('POST',API+'/auth/v1/token?grant_type=password',{email,userId:id});if(submitted)f.requests.submitted(p)
  assert.throws(()=>f.requests.end(),/AUTH_RESPONSES_PENDING/);f.requests.failed(p)
  assert.equal(f.uncertain(),true);assert.throws(()=>f.requests.assertQuiet(),/AUTH_DISPATCH_UNCERTAIN/)
  assert.throws(()=>f.requests.begin({}));assert.throws(()=>f.requests.acknowledged(p,{status:200}))
 }
})
test('wrong origins, privileged APIs, unsafe callback queries and arbitrary auth grants are rejected',()=>{
 for(const url of ['https://remote.invalid/auth/v1/signup','http://127.0.0.1:55321/auth/v1/signup',API+'/auth/v1/admin/users',API+'/rest/v1/rpc/beta_initialize_clean',API+'/auth/v1/token?grant_type=client_credentials',API+'/auth/v1/logout?scope=others'])assert.throws(()=>classifyAuthRequest('POST',url))
 for(const value of [callback('signup').replace(encodeURIComponent(APP),encodeURIComponent('https://remote.invalid')),callback('signup')+'&redirect_to='+encodeURIComponent(APP+'/auth/callback'),callback('signup').replace('type=signup','type=recovery'),callback('signup')+'#hidden'])assert.throws(()=>callbackTarget(value,'signup'))
 assert.equal(callbackTarget(callback('signup'),'signup'),callback('signup'))
 assert.equal(classifyAuthRequest('GET',callback('recovery')).kind,'verify')
 assert.ok(!JSON.stringify(classifyAuthRequest('GET',callback('signup'))).includes('t'.repeat(32)))
})
test('precommitted subject, action and session identities cannot be replaced',()=>{
 const f=requestFixture();f.requests.begin({action:'login',requestId:nonce,target:{email,id}})
 assert.throws(()=>f.requests.intent('POST',API+'/auth/v1/token?grant_type=password',{email:'protected@example.invalid'}))
 assert.throws(()=>f.requests.intent('POST',API+'/auth/v1/token?grant_type=password',{email,userId:randomUUID()}))
 assert.throws(()=>f.requests.intent('GET',callback('signup')))
})
function message(){return {mailbox:mailboxFor(email),id:'20261020T100001-0001',date:at,header:{To:[email]},body:{text:callback('signup')}}}
test('inbox proof binds exact recipient, mailbox, date, message id and callback before navigation',()=>{
 const value=message(),result=confirmationFromMessage(value,{email,startedAt:start,type:'signup'})
 assert.equal(result.url,callback('signup'));assert.equal(result.evidence.recipient,email)
 assert.ok(!JSON.stringify(result.evidence).includes('t'.repeat(32)))
 for(const mutate of [m=>m.header.To=['protected@example.invalid'],m=>m.date='2020-01-01',m=>m.mailbox='protected',m=>m.body.text=callback('signup')+' '+callback('recovery'),m=>m.id='../../secret']){
  const m=structuredClone(value);mutate(m);assert.throws(()=>confirmationFromMessage(m,{email,startedAt:start,type:'signup'}))
 }
 assert.throws(()=>confirmationFromMessage(value,{email,startedAt:start,type:'signup',seen:[value.id]}),/MAIL_REPLAY/)
})
test('local inbox adapter uses only exact read-only endpoints, rejects redirects and checks runtime',async()=>{
 const calls=[];let checked=0
 const inbox=createLocalInbox({verifyRuntime:()=>{checked++},fetchImpl:async(url,options)=>{calls.push({url,options});return {status:200,text:async()=>JSON.stringify(calls.length===1?[message()]:message())}}})
 await inbox.confirmation({email,startedAt:start,type:'signup'})
 assert.equal(checked,2);assert.equal(calls[1].url,INBOX+'/api/v1/mailbox/'+mailboxFor(email)+'/'+message().id)
 assert.ok(calls.every(c=>c.options.method==='GET'&&c.options.redirect==='error'))
 await assert.rejects(inbox.confirmation({email:'protected@example.invalid',startedAt:start,type:'signup'}))
})
test('exact mail teardown cannot purge a mailbox, accept a forged id, or trust a delete acknowledgment',async()=>{
 const target=confirmationFromMessage(message(),{email,startedAt:start,type:'signup'}).evidence,calls=[]
 const remove=createExactMailDelete({verifyRuntime:async()=>{},fetchImpl:async(url,options)=>{calls.push({url,method:options.method});return {status:options.method==='DELETE'?204:404}}})
 await remove({target});assert.equal(calls[0].url,INBOX+'/api/v1/mailbox/'+target.mailbox+'/'+target.messageId);assert.deepEqual(calls.map(c=>c.method),['DELETE','GET'])
 const before=calls.length
 await assert.rejects(remove({target:{...target,id:'forged'}}));await assert.rejects(remove({target:{...target,messageId:'../..'}}));assert.equal(calls.length,before)
 const orphan=createExactMailDelete({verifyRuntime:async()=>{},fetchImpl:async()=>({status:200})})
 await assert.rejects(orphan({target}),/MAIL_STILL_PRESENT/)
})
test('browser sessions and frontend routing cannot enter another account, private photo or disclosure flow',()=>{
 assertSession(null,null);assertSession({id,email},{id,email})
 for(const session of [{id:randomUUID(),email},{id,email:'protected@example.invalid'},null])assert.throws(()=>assertSession(session,{id,email}))
 assert.throws(()=>assertSession({id,email},null))
 for(const url of [APP+'/app/disclosure',APP+'/api/private-photo/process',APP+'/@fs/etc/passwd','http://127.0.0.1:5173/login','https://remote.invalid/login'])assert.equal(allowedFrontend(url,'GET'),false)
 assert.equal(allowedFrontend(APP+'/login','POST'),false);assert.equal(allowedFrontend(APP+'/reset-password','GET'),true)
})
function session(claims={}){return {access_token:[{alg:'HS256'},{sub:id,role:'authenticated',aud:'authenticated',iss:API+'/auth/v1',exp:Math.floor(Date.now()/1000)+3600,...claims}].map(v=>Buffer.from(JSON.stringify(v)).toString('base64url')).join('.')+'.fake',refresh_token:'fake-newly-issued-refresh'}}
test('browser fence accepts public/anon keys and rejects privileged or session credentials',()=>{
 assertPublicBrowserKey('sb_publishable_beyuno_offline_preview')
 assertPublicBrowserKey(session({role:'anon'}).access_token)
 for(const value of ['sb_secret_offline',session({role:'service_role'}).access_token,session().access_token,undefined])assert.throws(()=>assertPublicBrowserKey(value))
})
test('issued session containment rejects privileged, wrong-project, stale and wrong-subject tokens',()=>{
 validateIssuedSession(session(),{id,email})
 for(const claims of [{sub:randomUUID()},{role:'service_role'},{aud:'service_role'},{iss:'http://127.0.0.1:55321/auth/v1'},{exp:1}])assert.throws(()=>validateIssuedSession(session(claims),{id,email}))
})
function baselineFixture(){
 const e=evidence(),calls=[],migrations=Array.from({length:51},(_,i)=>({name:`202610${String(i).padStart(8,'0')}_fixture.sql`}))
 const proof={nonce,readOnly:true,database:'postgres',zeroBaseline:true,activeBackendSessions:0,...Object.fromEntries(['schemaDigest','controlsDigest','seedDigest','migrationsDigest'].map(k=>[k,e[k]]))}
 const common={identity:{...identity},readOnly:true,nonce}
 const options={inspectRuntime:async()=>{calls.push('runtime');return runtime()},verifiedMigrations:async()=>migrations,readDatabase:async value=>{calls.push(value);return structuredClone(proof)},expectedCatalog:e.schemaDigest,
  storageInventory:async()=>({...common,keys:[]}),mailInventory:async()=>({...common,messages:[]}),quiescence:async()=>({...common,producersIdle:true,activeBackendSessions:0})}
 return {options,proof,calls,migrations}
}
test('independent baseline composes read-only database, physical Storage, mail and producer proofs',async()=>{
 const f=baselineFixture(),value=await createBaselineObserver(f.options)({nonce})
 assert.equal(value.counts.authUsers,0);assert.equal(value.dispatchQuiescent,true);assert.equal(f.calls.filter(v=>v==='runtime').length,2)
 const sql=baselineSql(f.migrations,nonce)
 assert.match(sql,/begin isolation level serializable read only/);assert.match(sql,/pg_get_functiondef/);assert.match(sql,/pg_policy/);assert.match(sql,/pg_auth_members/)
 assert.ok(!/\b(?:insert into|update\s+private|delete from|truncate|alter table|create function|perform private\.beta_initialize_clean)\b/i.test(sql))
})
test('observer rejects wrong runtime, stale nonce, unknown physical data, mail, active workers and changed catalog',async()=>{
 const cases=[f=>f.options.inspectRuntime=async()=>({...runtime(),project:'dating-app'}),f=>f.options.inspectRuntime=async()=>({...runtime(),endpoint:'http://127.0.0.1:55321'}),f=>f.proof.nonce=randomUUID(),f=>f.proof.zeroBaseline=false,f=>f.proof.schemaDigest='f'.repeat(64),f=>f.options.expectedCatalog=undefined,
  f=>f.options.storageInventory=async()=>({identity,nonce,readOnly:true,keys:['orphan']}),f=>f.options.mailInventory=async()=>({identity,nonce,readOnly:true,messages:['unrelated']}),f=>f.options.quiescence=async()=>({identity,nonce,readOnly:true,producersIdle:false,activeBackendSessions:0}),f=>f.options.quiescence=async()=>({identity,nonce,readOnly:true,producersIdle:true,activeBackendSessions:1})]
 for(const mutate of cases){const f=baselineFixture();mutate(f);await assert.rejects(createBaselineObserver(f.options)({nonce}))}
})
test('fixed observer transport verifies owned locks and receipts and cannot execute caller SQL',async()=>{
 const f=baselineFixture(),state={'operation.lock':{operation:nonce,pid:process.pid},'recovery.lock':null,'startup.json':{status:'started'},'smoke.json':{status:'verified_clean',...identity}},calls=[]
 const current={group:'auth',reviewed,lockId:nonce,identity}
 const options={journal:{read:()=>({current})},reviewed,ownerAuthorized:'run:auth',environment:{},tty:true,hostPlatform:'linux',platform:()=>({identity,psqlCommand:name=>({file:'fake-only',args:[name]})}),inputs:async()=>{},migrations:async()=>f.migrations,readState:name=>state[name],run:async(command,options)=>{calls.push({command,options});return JSON.stringify(f.proof)}}
 const boundary=createAuthReadBoundary(options),r=await boundary.inspectRuntime(),sql=baselineSql(f.migrations,nonce)
 await boundary.readDatabase({runtime:r,sql,nonce});assert.equal(calls.length,1);assert.equal(calls[0].options.input,sql)
 assert.equal(calls[0].command.args[0],'beyuno_linux_auth_observe_'+nonce.replaceAll('-',''))
 await assert.rejects(boundary.readDatabase({runtime:r,sql:'delete from auth.users',nonce}),/FIXED_OBSERVER_QUERY_REQUIRED/);assert.equal(calls.length,1)
 await assert.rejects(boundary.executeAccountDeletion({runtime:r,sql}),/SEPARATE_CLEANUP_BOUNDARY_REQUIRED/)
 for(const change of [()=>current.reviewed='d'.repeat(64),()=>state['operation.lock'].pid=process.pid+1,()=>state['smoke.json'].containerId='e'.repeat(64),()=>state['recovery.lock']={pid:process.pid}]){
  const saved=structuredClone({current,state});change();await assert.rejects(boundary.inspectRuntime());Object.assign(current,saved.current);for(const k of Object.keys(state))state[k]=saved.state[k]
 }
 await assert.rejects(createAuthReadBoundary({...options,environment:{DOCKER_HOST:'unix:///run/docker.sock'}}).inspectRuntime())
 await assert.rejects(createAuthReadBoundary({...options,hostPlatform:'win32'}).inspectRuntime(),/LINUX_REQUIRED/)
})
function account(){return {kind:'account',id,email,slot:0,createdAt:at,originRecordedAt:at}}
test('Auth cleanup emits only exact account deletion, preserves audit and refuses unsupported cascades',()=>{
 const a=account(),sql=ownedAccountSql(a,[a])
 assert.equal((sql.match(/delete from /gi)??[]).length,1);assert.match(sql,/delete from auth\.users where id=u and email=/)
 assert.match(sql,/onboarding_completed_at is not null/);assert.match(sql,/cleanup_cascade_incomplete/);assert.match(sql,/recorded_at/)
 assert.ok(!/delete from auth\.audit|disable trigger|session_replication_role|beta_initialize_clean\(/i.test(sql))
 assert.throws(()=>ownedAccountSql({...a,id:randomUUID()},[a]),/OWNERSHIP_CERTIFICATE_REQUIRED/)
 assert.throws(()=>ownedAccountSql({...a,email:'protected@example.invalid'},[{...a,email:'protected@example.invalid'}]))
})
test('audit evidence is retained by exact id/digest; foreign or missing records block cleanup',()=>{
 const value=evidence(),row={id:randomUUID(),actorId:id,createdAt:at,digest:'d'.repeat(64)}
 value.auditEvidence=[row];value.counts.authAuditEntries=1
 const certificate={accounts:[account()],startedAt:start},retained=auditCertificate(value,certificate)
 assert.equal(assertAuthAbsence(value,identity,value,retained).cleanup,'independently_verified')
 for(const mutate of [v=>v.auditEvidence=[],v=>v.auditEvidence[0].digest='e'.repeat(64),v=>v.counts.authSessions=1,v=>v.counts.applicationRows=1,v=>v.physicalKeys=['orphan'],v=>v.dispatchQuiescent=false,v=>v.productionEnabled=true,v=>v.betaInitialized=true]){
  const changed=structuredClone(value);mutate(changed);assert.throws(()=>assertAuthAbsence(changed,identity,value,retained))
 }
 assert.throws(()=>auditCertificate({...value,auditEvidence:[{...row,actorId:randomUUID()}]},certificate),/FOREIGN_AUDIT_REJECTED/)
})
test('cleanup requires a separate approval before runtime inspection or SQL dispatch',async()=>{
 let touched=false
 const adapter=createAuthCleanup({ownerAuthorized:'run:auth',inspectRuntime:()=>{touched=true}})
 await assert.rejects(adapter.cleanup({runId,target:account()}),/OWNER_CLEANUP_APPROVAL_REQUIRED/);assert.equal(touched,false)
})
async function temp(fn){const dir=await mkdtemp(join(tmpdir(),'beyuno-auth-fake-'));try{return await fn(dir)}finally{await rm(dir,{recursive:true,force:true})}}
test('genuine-driver cleanup boundary retains operation lock and blocks a second run until separate approval',async()=>temp(async dir=>{
 const journal=createJournal({dir}),value=evidence();let cleanup=0
 const driver={requiresSeparateCleanup:true,attach(){},async run(ctx){for(let n=0;n<2;n++)await ctx.operation('signup',n);return {checks:groupById('auth').cases.map(id=>({id,status:'passed'}))}},async dispatch(frame){
  const userId=randomUUID();value.users.push({id:userId,email:frame.target.email,createdAt:at,originUserId:userId,originRecordedAt:at});value.counts.authUsers=value.users.length;return {userId}
 },async cleanup(){cleanup++},async close(){}}
 const options={group:'auth',reviewed,currentReview:reviewed,ownerAuthorized:'run:auth',preflight:async()=>runtime(),observe:async({nonce})=>({...structuredClone(value),nonce}),driver,journal,now:()=>start}
 const result=await runGroup(options)
 assert.equal(result.status,'awaiting_cleanup');assert.equal(cleanup,0);assert.ok(await lstat(join(dir,'operation.lock')))
 assert.equal(journal.read().current.events.filter(e=>e.kind==='enrollment-ack').length,2)
 await assert.rejects(runGroup(options),/PENDING_ACCEPTANCE_BLOCKS_RUNS/)
 assert.equal(journal.read().current.manifestDigest,manifestDigest)
}))
test('signup acknowledgment is persisted before an independent observer can fail',async()=>temp(async dir=>{
 const journal=createJournal({dir});let observations=0
 const driver={async run(ctx){await ctx.operation('signup',0)},async dispatch(){return {userId:id}},async close(){},async cleanup(){assert.fail('no automatic cleanup')}}
 await assert.rejects(runGroup({group:'auth',reviewed,currentReview:reviewed,ownerAuthorized:'run:auth',preflight:async()=>runtime(),observe:async({nonce})=>{if(observations++)throw Error('observer unavailable');return {...evidence(),nonce}},driver,journal,now:()=>start}))
 assert.equal(journal.read().current.events.find(e=>e.kind==='enrollment-ack').data.userId,id)
 assert.notEqual(journal.read().current.status,'verified_clean');assert.ok(await lstat(join(dir,'operation.lock')))
}))
test('exact Auth cleanup rejects forged scope, retains uncertainty, and can independently preserve owned audit evidence',async()=>{
 for(const fault of ['forged','failure','orphan','success'])await temp(async dir=>{
  const journal=createJournal({dir}),value=evidence();value.auditEvidence=[];let executed=0
  const observer=async({nonce})=>({...structuredClone(value),nonce})
  const driver={requiresSeparateCleanup:true,async run(ctx){for(let n=0;n<2;n++)await ctx.operation('signup',n);return {checks:groupById('auth').cases.map(id=>({id,status:'passed'}))}},async dispatch(frame){const userId=randomUUID();value.users.push({id:userId,email:frame.target.email,createdAt:at,originUserId:userId,originRecordedAt:at});value.counts.authUsers=value.users.length;return {userId}},async cleanup(){},async close(){}}
  await runGroup({group:'auth',reviewed,currentReview:reviewed,ownerAuthorized:'run:auth',preflight:async()=>runtime(),observe:observer,driver,journal,now:()=>start})
  if(fault==='success'){value.auditEvidence=value.users.map(u=>({id:randomUUID(),actorId:u.id,createdAt:at,digest:'d'.repeat(64)}));value.counts.authAuditEntries=2}
  const adapter=createAuthCleanup({journal,inspectRuntime:async()=>runtime(),observe:observer,executeAccountDeletion:async({sql})=>{
   executed++;if(fault==='failure')throw Error('lost response')
   if(fault==='success'){const data=JSON.parse(Buffer.from(sql.match(/decode\('([A-Za-z0-9+/=]+)'/)[1],'base64'));value.users=value.users.filter(u=>u.id!==data.target.id);value.counts.authUsers=value.users.length}
   return 'exact_auth_cleanup_committed'
  },deleteMessage:async()=>assert.fail('no mail'),assertCleanupLock:()=>{},reviewed,ownerAuthorized:'cleanup:auth'})
  if(fault==='forged'){
   await assert.rejects(adapter.cleanup({runId:journal.read().current.runId,target:{...account(),email:journal.read().current.plan[0].email}}),/OWNED_TARGET_REQUIRED/);assert.equal(executed,0)
  }else if(fault==='success'){
   const result=await resumeCleanup({journal,reviewed,currentReview:reviewed,ownerAuthorized:'cleanup:auth',preflight:async()=>runtime(),observe:observer,driver:adapter,assertOrphaned:()=>{}})
   assert.equal(result.status,'verified_clean');assert.equal(value.counts.authAuditEntries,2);assert.equal(executed,2)
   assert.match(journal.read().current.events.at(-1).data.retainedAudit,/^[a-f0-9]{64}$/)
   await assert.rejects(lstat(join(dir,'operation.lock')),{code:'ENOENT'})
  }else{
   await assert.rejects(resumeCleanup({journal,reviewed,currentReview:reviewed,ownerAuthorized:'cleanup:auth',preflight:async()=>runtime(),observe:observer,driver:adapter,assertOrphaned:()=>{}}))
   assert.equal(journal.read().current.status,'uncertain');assert.ok(await lstat(join(dir,'operation.lock')));assert.ok(await lstat(join(dir,'recovery.lock')));assert.equal(executed,1)
  }
 })
})
