// Fake-only execution: all Docker, SQL, terminal, HTTP and artifact boundaries are fakes.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {createAuthDiagnostics,authStages} from '../scripts/linux-acceptance/auth-diagnostics.mjs'
import {verifiedRuntime} from '../scripts/linux-acceptance/runtime-readiness.mjs'
import {inspectAuthRuntime} from '../scripts/linux-acceptance/auth-runtime-inspection.mjs'
import {captureServices,validateService,serviceKinds} from '../scripts/linux-acceptance/auth-artifacts.mjs'
import {createAuthReadBoundary} from '../scripts/linux-acceptance/auth-runtime.mjs'
import {createAuthAdapter} from '../scripts/linux-acceptance/auth-adapter.mjs'
import {createAuthObserver} from '../scripts/linux-acceptance/auth-live-observer.mjs'
import {baselineSql} from '../scripts/linux-acceptance/auth-observer.mjs'
import {reviewInventory,reviewDigest} from '../scripts/linux-acceptance/review.mjs'
import {acceptanceMain,reportLine} from '../scripts/linux-acceptance.mjs'
import {PROJECT,API,APP,parseCommand} from '../scripts/linux-acceptance/manifest.mjs'
import {counts} from '../scripts/linux-acceptance/observation.mjs'
const reviewed='a'.repeat(64),identity={daemonId:'fake-linux-daemon',containerId:'b'.repeat(64),policyDigest:'c'.repeat(64)}
const runtime={project:PROJECT,endpoint:API,identity,started:true,smoke:'verified_clean',pending:false}
const migrations=()=>Array.from({length:51},(_,i)=>({name:`202610${String(i).padStart(8,'0')}_fake.sql`}))
const fingerprints={schemaDigest:'1'.repeat(64),seedDigest:'2'.repeat(64),controlsDigest:'3'.repeat(64),migrationsDigest:'4'.repeat(64)}
const observation=()=>({project:PROJECT,endpoint:API,identity,readOnly:true,observedAt:new Date().toISOString(),migrationCount:51,...fingerprints,betaInitialized:false,productionEnabled:false,unownedRows:0,counts:Object.fromEntries(counts.map(k=>[k,0])),users:[],objects:[],resources:[],physicalKeys:[],dispatchQuiescent:true})
const args=command=>['--fresh-synthetic-linux-e2e',command,'auth',`--owner-authorize=${command}:auth`,'--reviewed='+reviewed]
const trap=()=>assert.fail('forbidden external capability')

test('every diagnostic stage has stable statuses and fixed sanitized errors',async()=>{
 for(const [i,stage] of authStages.entries()){
  const d=createAuthDiagnostics(),error={message:'PRIVATE_TOKEN',stderr:'PRIVATE_TOKEN',sql:'PRIVATE_TOKEN',actual:'PRIVATE_TOKEN',toJSON:trap}
  Object.defineProperty(error,'code',{get:trap})
  if(i%2)await assert.rejects(d.checkAsync(stage,async()=>{throw error}));else assert.throws(()=>d.check(stage,()=>{throw error}))
  const report=d.report();assert.equal(report.stage,stage);assert.equal(report.checks[stage],'failed')
  assert.ok(Object.entries(report.checks).every(([k,v])=>v===(k===stage?'failed':'not_reached')))
  assert.ok(!JSON.stringify(report).includes('PRIVATE_TOKEN'));assert.equal(report.sql_dispatch,'not_reached');assert.equal(report.observation_lock,'not_acquired')
  assert.throws(()=>d.report(true),/FAILED_DIAGNOSTIC_CANNOT_SUCCEED/)
 }
})
test('Docker socket errno and nested runtime stage survive outer catches without stderr',async()=>{
 const d=createAuthDiagnostics()
 await assert.rejects(d.checkAsync('runtime_identity',async()=>d.runtime.check('docker_socket',()=>{throw Object.assign(Error('secret'),{code:'EACCES',stderr:'secret'})})))
 const r=d.report();assert.equal(r.stage,'runtime_docker_socket');assert.equal(r.code,'DOCKER_SOCKET_EACCES');assert.equal(r.checks.runtime_identity,'failed');assert.equal(r.checks.runtime_docker_api,'not_reached')
 const p=createAuthDiagnostics();assert.throws(()=>p.check('mailpit',()=>{throw new Proxy({},{get:trap,getOwnPropertyDescriptor:()=>{throw Error('private')}})}));assert.equal(p.report().code,'MAILPIT_VERIFICATION_FAILED')
})
test('owner TTY, Linux UID and environment failures stop before runtime inspection',async()=>{
 for(const options of [{tty:false},{uid:0},{hostPlatform:'win32'},{environment:{DOCKER_HOST:'tcp://unsafe.invalid'}},{environment:{HTTP_PROXY:'http://unsafe.invalid'}}]){
  const diagnostics=createAuthDiagnostics();let called=0
  await assert.rejects(verifiedRuntime({diagnostics,tty:true,uid:1000,hostPlatform:'linux',environment:{},inspect:async()=>{called++;trap()},...options}))
  assert.equal(called,0);assert.equal(diagnostics.report().stage,options.environment?'environment':'terminal');assert.equal(diagnostics.report().sql_dispatch,'not_reached')
 }
})
function service(kind){
 const images={db:'supabase/postgres:17.11.0.004',auth:'supabase/gotrue:v2.197.0',storage:'supabase/storage-api:v1.82.1',kong:'library/kong:2.8.1',inbucket:'axllent/mailpit:v1.31.3',rest:'postgrest/postgrest:v16.4'}
 const env=kind==='auth'?{GOTRUE_SITE_URL:APP,API_EXTERNAL_URL:API+'/auth/v1',GOTRUE_SMTP_HOST:'supabase_inbucket_'+PROJECT,GOTRUE_SMTP_PORT:'1025',GOTRUE_MAILER_AUTOCONFIRM:'false'}:kind==='storage'?{STORAGE_BACKEND:'file',FILE_STORAGE_BACKEND_PATH:'/mnt'}:{}
 const ports={'8025/tcp':[{HostPort:'56324',HostIp:'127.0.0.1'}],'5432/tcp':[{HostPort:'56322',HostIp:'127.0.0.1'}],'8000/tcp':[{HostPort:'56321',HostIp:'127.0.0.1'}]}
 return {Id:'d'.repeat(64),Image:'sha256:'+'e'.repeat(64),Name:'/supabase_'+kind+'_'+PROJECT,Config:{Image:images[kind],Env:Object.entries(env).map(([k,v])=>k+'='+v),Labels:{'com.supabase.cli.project':PROJECT}},State:{Running:true,StartedAt:'2026-10-20T10:00:00Z'},HostConfig:{Privileged:false,CapAdd:[],Devices:[],PidMode:'',IpcMode:'private',NetworkMode:'supabase_network_'+PROJECT},NetworkSettings:{Networks:{['supabase_network_'+PROJECT]:{NetworkID:'fake'}},Ports:ports},Mounts:kind==='storage'?[{Type:'volume',Name:'supabase_storage_'+PROJECT,Destination:'/mnt'}]:kind==='db'?[{Type:'volume',Name:'supabase_db_'+PROJECT,Destination:'/var/lib/postgresql/data',RW:true}]:[]}
}
test('service identity, image and configuration failures have distinct fixed stages',()=>{
 for(const [suffix,change] of [['identity',s=>s.Config.Labels['com.supabase.cli.project']='dating-app'],['image',s=>s.Config.Image='supabase/gotrue:other'],['configuration',s=>s.Config.Env.push('GOTRUE_MAILER_EMAIL_BACKGROUND_SENDING=true')]]){
  const s=service('auth'),diagnostics=createAuthDiagnostics();change(s);assert.throws(()=>validateService(s,'auth',{diagnostics}));assert.equal(diagnostics.report().stage,'service_auth_'+suffix)
 }
})
test('runtime-only command requires its exact independent approval and cannot construct the Auth adapter',()=>{
 const command=parseCommand(args('inspect-runtime'));assert.equal(command.ownerAuthorized,'inspect-runtime:auth')
 assert.throws(()=>createAuthAdapter({command}))
 for(const command of ['run','observe','cleanup'])assert.throws(()=>parseCommand(['--fresh-synthetic-linux-e2e','inspect-runtime','auth',`--owner-authorize=${command}:auth`,'--reviewed='+reviewed]))
 assert.throws(()=>parseCommand(args('inspect-runtime').map(v=>v==='auth'?'photos':v)))
})
function runtimeProbeFixture(){
 const calls=[],state={'startup.json':{status:'started'},'smoke.json':{status:'verified_clean',...identity},'operation.lock':null,'recovery.lock':null}
 const gate=({diagnostics})=>verifiedRuntime({diagnostics,tty:true,uid:1000,hostPlatform:'linux',environment:{},inspect:async({diagnostics:d})=>{d.check('docker_socket',()=>{});calls.push('runtime');return {docker:{identity}}},readState:name=>{assert.ok(Object.hasOwn(state,name));return state[name]}})
 const services=({diagnostics})=>captureServices({diagnostics,execute:async command=>{
  assert.equal(command.file,'/usr/bin/docker');assert.ok(command.args.includes('unix:///run/docker.sock'))
  const index=command.args.indexOf('inspect');assert.equal(index,4);assert.equal(command.args.length,6);assert.ok(!command.args.includes('exec'))
  const kind=serviceKinds.find(k=>command.args[5]==='supabase_'+k+'_'+PROJECT);assert.ok(kind);calls.push(kind);return JSON.stringify([service(kind)])
 }})
 return {calls,state,gate,services}
}
test('runtime-only CLI traverses real runtime/service validators with fakes and no acceptance/artifact capabilities',async()=>{
 const f=runtimeProbeFixture(),out=[]
 const status=await acceptanceMain(args('inspect-runtime'),{review:()=>reviewed,log:v=>out.push(JSON.parse(v)),error:trap,
  journal:{read:trap,acquire:trap,start:trap,append:trap},adapterFor:trap,execute:trap,cleanup:trap,preflight:trap,
  runtimeInspect:options=>inspectAuthRuntime({...options,runtime:f.gate,services:f.services})})
 assert.equal(status,0);assert.equal(f.calls.filter(v=>v==='runtime').length,2);assert.equal(f.calls.filter(v=>v!=='runtime').length,12)
 const r=out[0];assert.equal(r.result,'passed');assert.equal(r.sql_dispatch,'not_reached');assert.equal(r.observation_lock,'not_acquired');assert.equal(r.lock_release,'not_attempted')
 for(const key of ['database_dispatch','physical_storage','mailpit','smtp_activity','background_quiescence','observation_lock_acquire','adapter'])assert.equal(r.checks[key],'not_reached')
 assert.equal(r.checks.service_auth_configuration,'passed');assert.equal(r.checks.result_reporting,'passed');assert.equal(r.databaseCleanliness,'not_verified')
})
test('wrong runtime, pending operations and receipt identities reject metadata-only probing',async()=>{
 for(const mutate of [r=>r.project='dating-app',r=>r.endpoint='http://127.0.0.1:55321',r=>r.pending=true,r=>r.identity={...identity,containerId:'bad'}]){
  const diagnostics=createAuthDiagnostics('auth_runtime_inspection'),value=structuredClone(runtime);mutate(value)
  await assert.rejects(inspectAuthRuntime({command:parseCommand(args('inspect-runtime')),review:()=>reviewed,diagnostics,runtime:async()=>value,services:trap}));assert.equal(diagnostics.report().stage,'runtime_identity')
 }
 for(const fault of ['lock','receipt']){
  const f=runtimeProbeFixture(),diagnostics=createAuthDiagnostics('auth_runtime_inspection')
  if(fault==='lock')f.state['operation.lock']={pid:123,operation:randomUUID()};else f.state['smoke.json'].containerId='f'.repeat(64)
  await assert.rejects(f.gate({diagnostics}));assert.equal(diagnostics.report().stage,'runtime_identity')
 }
})
test('runtime diagnostic detects service/daemon and reviewed-source drift before reporting success',async()=>{
 for(const fault of ['runtime','services','review']){
  const diagnostics=createAuthDiagnostics('auth_runtime_inspection');let r=0,s=0,c=0
  const inventory=serviceKinds.map(k=>validateService(service(k),k))
  await assert.rejects(inspectAuthRuntime({command:parseCommand(args('inspect-runtime')),diagnostics,
   review:()=>fault==='review'&&++c>1?'f'.repeat(64):reviewed,
   runtime:async()=>fault==='runtime'&&++r>1?{...runtime,identity:{...identity,daemonId:'changed-daemon'}}:runtime,
   services:async()=>fault==='services'&&++s>1?inventory.map(v=>({...v,id:'f'.repeat(64)})):inventory}))
  assert.equal(diagnostics.report().stage,{runtime:'runtime_identity',services:'service_inventory',review:'reviewed_code'}[fault]);assert.equal(diagnostics.report().sql_dispatch,'not_reached')
 }
})
function boundaryFixture({failure,capability='observe:auth',ownerAuthorized=capability}={}){
 const diagnostics=createAuthDiagnostics(),nonce=randomUUID(),state={'operation.lock':{operation:nonce,pid:process.pid},'recovery.lock':null,'startup.json':{status:'started'},'smoke.json':{status:'verified_clean',...identity}}
 let dispatched=0
 const current={group:'auth',reviewed,lockId:nonce,identity,events:[]}
 const boundary=createAuthReadBoundary({diagnostics,capability,ownerAuthorized,journal:{read:()=>({current})},reviewed,environment:{},tty:true,hostPlatform:'linux',inputs:async()=>{},migrations:async()=>migrations(),readState:name=>state[name],platform:()=>({identity,psqlCommand:()=>{if(failure==='prepare')throw Error('private');return {file:'fake-only'}}}),run:async()=>{dispatched++;if(failure==='timeout')throw Error('PRIVATE_TOKEN');return failure==='response'?'PRIVATE_TOKEN':JSON.stringify({nonce,readOnly:true})}})
 return {diagnostics,nonce,current,boundary,dispatched:()=>dispatched}
}
test('SQL command preparation, uncertain dispatch and response parsing have independent reach evidence',async()=>{
 for(const fault of ['prepare','timeout','response','success']){
  const f=boundaryFixture({failure:fault}),r=await f.boundary.inspectRuntime(),sql=baselineSql(migrations(),f.nonce)
  if(fault==='success')await f.boundary.readDatabase({runtime:r,sql,nonce:f.nonce});else await assert.rejects(f.boundary.readDatabase({runtime:r,sql,nonce:f.nonce}))
  const report=f.diagnostics.report(fault==='success')
  assert.equal(report.sql_dispatch,{prepare:'not_reached',timeout:'possibly_reached',response:'completed_read_only',success:'completed_read_only'}[fault])
  if(fault!=='success')assert.equal(report.stage,{prepare:'database_prepare',timeout:'database_dispatch',response:'database_result'}[fault])
  assert.equal(f.dispatched(),fault==='prepare'?0:1);assert.ok(!JSON.stringify(report).includes('PRIVATE_TOKEN'))
 }
})
test('observation capability cannot use browser-run approval, post-enrollment SQL or mutation cleanup',async()=>{
 const mismatch=boundaryFixture({capability:'observe:auth',ownerAuthorized:'run:auth'});await assert.rejects(mismatch.boundary.inspectRuntime());assert.equal(mismatch.diagnostics.report().stage,'runtime_identity')
 const wrong=boundaryFixture({capability:'inspect-runtime:auth'});await assert.rejects(wrong.boundary.inspectRuntime());assert.equal(wrong.diagnostics.report().stage,'runtime_identity')
 const f=boundaryFixture(),r=await f.boundary.inspectRuntime()
 await assert.rejects(f.boundary.executeAccountDeletion({runtime:r,sql:'forged'}),/SEPARATE_CLEANUP_BOUNDARY_REQUIRED/)
 f.current.events.push({kind:'baseline'});await assert.rejects(f.boundary.readDatabase({runtime:r,nonce:f.nonce,sql:'forged'}));assert.equal(f.dispatched(),0)
})
function adapterFixture({fault,diagnostics=createAuthDiagnostics()}={}){
 const lockId=randomUUID();let lock=false,released=false,capability
 const adapter=createAuthAdapter({command:{command:'observe',group:'auth',reviewed},journal:{read:()=>null},review:()=>reviewed,diagnostics,
  initialRuntime:async()=>runtime,servicesInspector:async()=>{if(fault==='service')throw Error('private');return []},migrations:async()=>migrations(),
  acquireReadLock:()=>{if(fault==='acquire')throw Object.assign(Error('private'),{code:'EACCES'});lock=true;return()=>{lock=false;if(fault==='release')throw Error('private fsync failure');released=true}},readState:()=>({operation:lockId,pid:process.pid}),
  boundaryFactory:options=>{capability=options.capability;assert.equal(options.ownerAuthorized,'observe:auth');return {inspectRuntime:async()=>runtime,readDatabase:async()=>diagnostics.checkAsync('database_dispatch',async()=>{diagnostics.sqlDispatch();if(fault==='sql')throw Error('private');diagnostics.sqlCompleted();return fingerprints})}},
  probeFactory:()=>({}),mailFactory:()=>({}),driverFactory:trap,
  observerFactory:()=>async()=>({...observation()})
 })
 return {adapter,diagnostics,lock:()=>lock,released:()=>released,capability:()=>capability}
}
test('observation separates pre-lock rejection, acquisition uncertainty and SQL uncertainty',async()=>{
 for(const fault of ['service','acquire','sql']){
  const f=adapterFixture({fault});await assert.rejects(f.adapter.observeEnrollment())
  const r=f.diagnostics.report();assert.equal(r.observation_lock,{service:'not_acquired',acquire:'acquisition_unconfirmed',sql:'acquired'}[fault]);assert.equal(r.sql_dispatch,fault==='sql'?'possibly_reached':'not_reached');assert.equal(f.released(),false)
 }
})
test('unlink followed by release failure remains unconfirmed even when no lock remains',async()=>{
 const f=adapterFixture({fault:'release'});await assert.rejects(f.adapter.observeEnrollment())
 const r=f.diagnostics.report();assert.equal(r.stage,'observation_lock_release');assert.equal(r.lock_release,'unconfirmed');assert.equal(r.sql_dispatch,'completed_read_only');assert.equal(f.lock(),false);assert.equal(f.released(),false)
})
test('result-reporting failure preserves completed SQL and confirmed release facts',async()=>{
 const out=[]
 const status=await acceptanceMain(args('observe'),{review:()=>reviewed,journal:{read:trap},adapterFor:()=>options=>adapterFixture({diagnostics:options.diagnostics}).adapter,log:()=>{throw Error('PRIVATE_TOKEN')},error:v=>out.push(JSON.parse(v))})
 assert.equal(status,1);const r=out[0];assert.equal(r.stage,'result_reporting');assert.equal(r.sql_dispatch,'completed_read_only');assert.equal(r.observation_lock,'released');assert.equal(r.lock_release,'confirmed');assert.ok(!JSON.stringify(r).includes('PRIVATE_TOKEN'))
})
test('observer identifies catalog, physical Storage, Mailpit, SMTP and quiescence failures using only fakes',async()=>{
 for(const fault of ['catalog','storage','mail','smtp','background']){
  const diagnostics=createAuthDiagnostics(),nonce=randomUUID(),database={...fingerprints,nonce,readOnly:true,database:'postgres',zeroBaseline:true,activeBackendSessions:fault==='background'?1:0}
  if(fault==='catalog')database.schemaDigest='f'.repeat(64)
  const observe=createAuthObserver({diagnostics,journal:{read:()=>({current:{events:[],status:'started'}})},boundary:{inspectRuntime:async()=>runtime,readDatabase:async()=>database},migrations:async()=>migrations(),services:[],inspectServices:async()=>[],catalogDigest:fingerprints.schemaDigest,browserState:()=>({closed:true,failed:false,active:false,inFlight:0}),wait:async()=>{},
   probe:{storage:async()=>{if(fault==='storage')throw Error('private');return {empty:true,directoryDigest:'5'.repeat(64)}},smtp:async()=>{if(fault==='smtp')throw Error('private');return 0}},mail:{inventory:async()=>{if(fault==='mail')throw Error('private');return {resources:[],digest:'6'.repeat(64)}}}})
  await assert.rejects(observe({nonce}));assert.equal(diagnostics.report().stage,{catalog:'database_catalog',storage:'physical_storage',mail:'mailpit',smtp:'smtp_activity',background:'background_quiescence'}[fault])
 }
})
test('input and changed-review errors are sanitized before any diagnostic or acceptance dispatch',async()=>{
 for(const fault of ['input','review']){
  const out=[],argv=args('inspect-runtime');if(fault==='input')argv[3]='--owner-authorize=run:auth'
  const status=await acceptanceMain(argv,{review:()=>fault==='review'?'b'.repeat(64):reviewed,journal:{read:trap},runtimeInspect:trap,adapterFor:trap,log:trap,error:v=>out.push(JSON.parse(v))})
  assert.equal(status,1);assert.equal(out[0].stage,fault==='input'?'input':'reviewed_code');assert.equal(out[0].sql_dispatch,'not_reached')
 }
})
test('source digest covers transitive local modules, fixed resources, all migrations and rejects dynamic escapes',()=>{
 const inventory=reviewInventory()
 for(const p of ['scripts/local-docker.mjs','scripts/linux-fresh/diagnostics.mjs','scripts/local-credentials.mjs','scripts/private-photo/processor.mjs','scripts/linux-acceptance/auth-runtime-inspection.mjs','scripts/linux-acceptance/review.mjs','src/app/router.tsx','src/auth/auth-store.ts','package-lock.json','supabase/seed.sql'])assert.ok(inventory.includes(p),p)
 assert.equal(inventory.filter(p=>p.startsWith('supabase/migrations/')).length,51)
 const old=reviewDigest(),read=p=>readFileSync(new URL('../'+p,import.meta.url))
 for(const path of ['scripts/linux-acceptance/auth-artifacts.mjs','scripts/local-docker.mjs','scripts/linux-fresh/diagnostics.mjs','src/app/router.tsx','package-lock.json'])assert.notEqual(reviewDigest({read:p=>p===path?Buffer.concat([read(p),Buffer.from('\n/* fake digest change */')]):read(p)}),old)
 for(const suffix of ["\nimport(variable)","\nimport '../../.env.local'"])assert.throws(()=>reviewDigest({read:p=>p==='scripts/linux-acceptance/live.mjs'?Buffer.concat([read(p),Buffer.from(suffix)]):read(p)}))
})
test('runtime-only diagnostic cannot mark SQL or a lock acquired, and report output handles partial writes',()=>{
 const d=createAuthDiagnostics('auth_runtime_inspection');assert.throws(()=>d.sqlDispatch());assert.throws(()=>d.lockAttempt())
 const chunks=[];reportLine('{"safe":true}',{write:(fd,bytes,offset,length)=>{assert.equal(fd,1);const count=Math.min(3,length);chunks.push(bytes.subarray(offset,offset+count));return count}})
 assert.equal(Buffer.concat(chunks).toString(),'{"safe":true}\n')
 assert.throws(()=>reportLine('safe',{write:()=>0}),/REPORT_WRITE_FAILED/)
 const unknown=createAuthDiagnostics();unknown.lockAttempt();unknown.lockAcquired();unknown.sqlDispatch()
 const report=unknown.report();assert.equal(report.stage,'unclassified');assert.equal(report.checks.input,'not_reached');assert.equal(report.sql_dispatch,'possibly_reached');assert.equal(report.observation_lock,'acquired')
})
