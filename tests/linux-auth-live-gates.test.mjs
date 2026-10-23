// All external boundaries are fakes. No Docker, SQL, filesystem probes or live HTTP.
import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {hash,PROJECT,API,APP,manifestDigest,parseCommand} from '../scripts/linux-acceptance/manifest.mjs'
import {enrollmentScope,postEnrollmentSql,verifyPostEnrollment} from '../scripts/linux-acceptance/auth-snapshot.mjs'
import {validateService,createArtifactProbe,smtpConnections,storageProbeSource} from '../scripts/linux-acceptance/auth-artifacts.mjs'
import {createMailpit,decodeMail,expectedDeliveries} from '../scripts/linux-acceptance/auth-mailpit.mjs'
import {establishQuiescence} from '../scripts/linux-acceptance/auth-quiescence.mjs'
import {createAuthObserver} from '../scripts/linux-acceptance/auth-live-observer.mjs'
import {baselineSql} from '../scripts/linux-acceptance/auth-observer.mjs'
import {createAuthAdapter,requireEnrollment} from '../scripts/linux-acceptance/auth-adapter.mjs'
import {acceptanceMain} from '../scripts/linux-acceptance.mjs'
import {counts} from '../scripts/linux-acceptance/observation.mjs'
import {mkdtemp,rm,lstat} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createJournal} from '../scripts/linux-acceptance/state.mjs'
import {readRecord} from '../scripts/linux-fresh/state.mjs'
import {runGroup} from '../scripts/linux-acceptance/runner.mjs'
import {resumeCleanup} from '../scripts/linux-acceptance/recovery.mjs'
import {groupById} from '../scripts/linux-acceptance/manifest.mjs'
const fakeMigrations=()=>Array.from({length:51},(_,i)=>({name:`202610${String(i).padStart(8,'0')}_fixture.sql`}))
const identity={daemonId:'fake-linux-daemon',containerId:'a'.repeat(64),policyDigest:'b'.repeat(64)},reviewed='c'.repeat(64)
const runtime={project:PROJECT,endpoint:API,identity,started:true,smoke:'verified_clean',pending:false}
const at='2026-10-20T10:00:00.000Z',later='2026-10-20T10:00:02.000Z'
const baseline={schemaDigest:'1'.repeat(64),controlsDigest:'2'.repeat(64),seedDigest:'3'.repeat(64),migrationsDigest:'4'.repeat(64)}
function fixture(){
 const runId=randomUUID(),userId=randomUUID(),requestId=randomUUID(),id=randomUUID(),sessionId=randomUUID(),email=`lxe2e.${runId}.0@linux-fresh.invalid`
 const current={runId,lockId:randomUUID(),group:'auth',reviewed,identity,manifestDigest,startedAt:at,status:'running',plan:[{slot:0,email},{slot:1,email:`lxe2e.${runId}.1@linux-fresh.invalid`}],events:[
  {kind:'baseline',data:{fingerprints:baseline}},
  {kind:'intent',data:{action:'signup',requestId,target:{slot:0,email}}},
  {kind:'request-intent',data:{id,operation:requestId,target:{kind:'signup'},subject:{email}}},
  {kind:'request-submitted',data:{id}},
  {kind:'request-acknowledged',data:{id,status:200,userId}},
  {kind:'enrollment-ack',data:{requestId,userId,email}},
 ]}
 const journal={read:()=>({current}),append(status,kind,data){current.status=status;current.events.push({kind,data:structuredClone(data)})}}
 return {current,journal,runId,userId,requestId,id,sessionId,email}
}
function postProof(f){return {nonce:randomUUID(),...baseline,readOnly:true,database:'postgres',zeroBaseline:false,observedAt:later,
 users:[{id:f.userId,email:f.email,createdAt:later,originUserId:f.userId,originRecordedAt:later}],auditEvidence:[],
 databaseCounts:{authUsers:1,authIdentities:1,authSessions:0,authRefreshTokens:0,authMfaFactors:0,authAuditEntries:0,authResiduals:1,applicationRows:6},dataDigest:'d'.repeat(64),activeBackendSessions:0}}
test('post-enrollment scope requires both durable registration intent and exact acknowledged UUID',()=>{
 const f=fixture();assert.equal(enrollmentScope(f.journal.read()).accounts[0].id,f.userId)
 for(const alter of [g=>g.current.events.find(e=>e.kind==='enrollment-ack').data.email='protected@example.invalid',g=>g.current.events=g.current.events.filter(e=>e.kind!=='baseline'),g=>g.current.events=g.current.events.filter(e=>e.kind!=='request-acknowledged'),g=>g.current.events.push(structuredClone(g.current.events.at(-1)))]){
  const g=fixture();alter(g);assert.throws(()=>enrollmentScope(g.journal.read()))
 }
})
test('session scope accepts only issued sessions from owned acknowledged requests',()=>{
 const f=fixture(),id=randomUUID();f.current.events.push({kind:'request-intent',data:{id,target:{kind:'password'},subject:{email:f.email}}},{kind:'request-submitted',data:{id}},{kind:'request-acknowledged',data:{id,status:200,userId:f.userId,sessionId:f.sessionId}})
 assert.deepEqual(enrollmentScope(f.journal.read()).sessions,[{id:f.sessionId,userId:f.userId}])
 f.current.events.at(-1).data.userId=randomUUID();assert.throws(()=>enrollmentScope(f.journal.read()),/SESSION_PROVENANCE_REJECTED/)
})
test('post observer query is read-only and rejects foreign users, sessions, artifacts and completed onboarding',()=>{
 const f=fixture(),sql=postEnrollmentSql(enrollmentScope(f.journal.read()),randomUUID())
 assert.match(sql,/serializable read only/);assert.match(sql,/unregistered_auth_session/);assert.match(sql,/foreign_application_row/);assert.match(sql,/incomplete_account_provisioning/)
 assert.match(sql,/one_time_tokens/);assert.match(sql,/pg_prepared_xacts/)
 assert.match(baselineSql(fakeMigrations(),randomUUID()),/pg_prepared_xacts/)
 assert.ok(!/\b(?:insert into|update auth|delete from|truncate|alter table|perform private\.beta_initialize_clean)\b/i.test(sql))
})
test('post observer rejects stale or forged identity metadata and missing evidence',()=>{
 const f=fixture(),scope=enrollmentScope(f.journal.read()),value=postProof(f);verifyPostEnrollment(value,scope,baseline)
 for(const mutate of [v=>v.users[0].id=randomUUID(),v=>v.users[0].email='protected@example.invalid',v=>v.users[0].createdAt='2000-01-01',v=>v.users[0].originUserId=randomUUID(),v=>delete v.databaseCounts.authResiduals,v=>v.controlsDigest='f'.repeat(64),v=>v.databaseCounts.authUsers=2]){
  const v=structuredClone(value);mutate(v);assert.throws(()=>verifyPostEnrollment(v,scope,baseline))
 }
})
function service(kind){
 const images={auth:'supabase/gotrue:v2.197.0',storage:'supabase/storage-api:v1.82.1',inbucket:'axllent/mailpit:v1.31.3'}
 const env=kind==='auth'?{GOTRUE_SITE_URL:APP,API_EXTERNAL_URL:API+'/auth/v1',GOTRUE_SMTP_HOST:'supabase_inbucket_'+PROJECT,GOTRUE_SMTP_PORT:'1025',GOTRUE_MAILER_AUTOCONFIRM:'false'}:kind==='storage'?{STORAGE_BACKEND:'file',FILE_STORAGE_BACKEND_PATH:'/mnt'}:{}
 return {Id:'e'.repeat(64),Image:'sha256:'+'f'.repeat(64),Name:'/supabase_'+kind+'_'+PROJECT,Config:{Image:images[kind],Env:Object.entries(env).map(([k,v])=>k+'='+v),Labels:{'com.supabase.cli.project':PROJECT}},
 State:{Running:true,StartedAt:at},HostConfig:{Privileged:false,CapAdd:[],Devices:[],PidMode:'',IpcMode:'private',NetworkMode:'supabase_network_'+PROJECT},
 NetworkSettings:{Networks:{['supabase_network_'+PROJECT]:{NetworkID:'fake'}},Ports:{'8025/tcp':[{HostPort:'56324'}]}},Mounts:kind==='storage'?[{Type:'volume',Name:'supabase_storage_'+PROJECT,Destination:'/mnt'}]:[]}
}
test('service enrollment rejects different projects, image tags, SMTP targets, background mail and hooks',()=>{
 validateService(service('auth'),'auth');validateService(service('storage'),'storage');validateService(service('inbucket'),'inbucket')
 for(const mutate of [c=>c.Config.Labels['com.supabase.cli.project']='dating-app',c=>c.Config.Image='gotrue:v2.197.0',c=>c.Config.Env.push('GOTRUE_MAILER_EMAIL_BACKGROUND_SENDING=true'),c=>c.Config.Env.push('GOTRUE_HOOK_SEND_EMAIL_ENABLED=true'),c=>c.Config.Env=c.Config.Env.map(e=>e.startsWith('GOTRUE_SMTP_HOST=')?'GOTRUE_SMTP_HOST=remote.invalid':e),c=>c.HostConfig.Privileged=true,c=>c.Config.Env.push('NODE_OPTIONS=unsafe')]){
  const c=service('auth');mutate(c);assert.throws(()=>validateService(c,'auth'))
 }
})
test('Storage enrollment rejects S3, unrelated volumes and nested mounts',()=>{
 for(const mutate of [c=>c.Config.Env[0]='STORAGE_BACKEND=s3',c=>c.Config.Env[1]='FILE_STORAGE_BACKEND_PATH=/var/lib/storage',c=>c.Mounts[0].Destination='/var/lib/storage',c=>c.Mounts[0].Name='supabase_storage_dating-app',c=>c.Mounts.push({Destination:'/mnt/escape'})]){const c=service('storage');mutate(c);assert.throws(()=>validateService(c,'storage'))}
})
test('physical probe has fixed paths and runs as nobody; metadata absence cannot hide an object',async()=>{
 const services=[{kind:'storage',id:'e'.repeat(64)},{kind:'inbucket',id:'d'.repeat(64)}],calls=[]
 let empty=true
 const probe=createArtifactProbe({services,inspectRuntime:async()=>runtime,inspectServices:async()=>services,execute:async(cmd)=>{calls.push(cmd);return JSON.stringify({empty,directoryDigest:'a'.repeat(64)})}})
 await probe.storage();assert.ok(calls[0].args.includes('65534:65534'));assert.ok(calls[0].args.includes(storageProbeSource));assert.equal(calls[0].file,'/usr/bin/docker')
 assert.match(storageProbeSource,/realpath/);assert.match(storageProbeSource,/mountinfo/);assert.ok(!/unlink|writeFile|readFile\(path|readFile\(root/.test(storageProbeSource))
 empty=false;await assert.rejects(probe.storage(),/PHYSICAL_STORAGE_ARTIFACT_PRESENT/)
})
test('unverifiable physical permissions, changed service identity and malformed probe data fail closed',async()=>{
 for(const mode of ['eacces','epoch','missing']){
  const services=[{kind:'storage',id:'e'.repeat(64)}]
  const probe=createArtifactProbe({services,inspectRuntime:async()=>runtime,inspectServices:async()=>mode==='epoch'?[]:services,execute:async()=>{if(mode==='eacces')throw Object.assign(Error('private details'),{code:'EACCES'});return '{}'}})
  await assert.rejects(probe.storage())
 }
})
const tcp=(state='01',port='0401')=>'  sl  local_address rem_address   st tx_queue rx_queue\n   0: 0100007F:'+port+' 0100007F:ABCD '+state+' 0 0 0 0 0 0\n'
test('SMTP pending sockets are distinct from listening and closed connections',()=>{
 assert.equal(smtpConnections(tcp()),1);assert.equal(smtpConnections(tcp('0A')),0);assert.equal(smtpConnections(tcp('06')),0);assert.equal(smtpConnections(tcp('01','ABCD')),0)
 assert.throws(()=>smtpConnections('missing metadata'))
 assert.throws(()=>smtpConnections(''),/SOCKET_INVENTORY_REQUIRED/)
})
function mailFixture(){
 const f=fixture(),messageId='faked-mail-id',url=API+'/auth/v1/verify?token='+'t'.repeat(32)+'&type=signup&redirect_to='+encodeURIComponent(APP+'/auth/callback')
 const raw='To: '+f.email+'\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n<a href=3D"'+url.replaceAll('=','=3D')+'">Confirm</a>'
 const meta={ID:messageId,To:[{Address:f.email}],Cc:[],Bcc:[],Created:later,Attachments:0},calls=[]
 let present=true,corrupt=false,unknown=false
 const mail=createMailpit({journal:f.journal,verifyRuntime:async()=>runtime,fetchImpl:async(url,options)=>{
  calls.push({path:new URL(url).pathname,options})
  if(options.method==='DELETE'){const data=JSON.parse(options.body);assert.deepEqual(data,{IDs:[messageId]});present=false;return {status:200,text:async()=> 'ok'}}
  if(url.endsWith('/raw'))return {status:200,text:async()=>corrupt?'To: unrelated@example.invalid\r\n\r\nbody':raw}
  return {status:200,text:async()=>JSON.stringify({total:present?1:0,start:0,messages_count:present?1:0,messages:present?[unknown?{...meta,To:[{Address:'protected@example.invalid'}]}:meta]:[]})}
 }})
 return {...f,mail,meta,raw,calls,setMissing:()=>{present=false},setCorrupt:()=>{corrupt=true},setUnknown:()=>{unknown=true}}
}
test('Mailpit global proof records only attributable links durably and never marks messages read',async()=>{
 const f=mailFixture(),proof=await f.mail.inventory()
 assert.equal(proof.resources.length,1);assert.ok(f.current.events.some(e=>e.kind==='mail-evidence'))
 const result=await f.mail.confirmation({email:f.email,type:'signup'});assert.match(result.url,/auth\/v1\/verify/)
 assert.ok(f.calls.every(c=>c.options.method==='GET'&&(c.path==='/api/v1/messages'||c.path.endsWith('/raw'))))
 assert.ok(!JSON.stringify(f.current).includes('t'.repeat(32)))
})
test('Mailpit rejects unexpected global recipients before reading bodies and rejects forged raw recipients',async()=>{
 const f=mailFixture();f.setUnknown();await assert.rejects(f.mail.inventory(),/UNEXPECTED_MAIL_RECIPIENT/);assert.equal(f.calls.length,1)
 const g=mailFixture();g.setCorrupt();await assert.rejects(g.mail.inventory(),/MAIL_RECIPIENT_REJECTED/)
})
test('pending deliveries, missing messages, duplicate dispatch and incomplete acknowledgment prevent quiescence',async()=>{
 const f=mailFixture();f.setMissing();await assert.rejects(f.mail.inventory(),/MAIL_DELIVERY_PENDING/)
 const g=mailFixture();await g.mail.inventory();g.setMissing();await assert.rejects(g.mail.inventory(),/MAIL_DISAPPEARED_WITHOUT_INTENT/)
 const h=fixture();h.current.events=h.current.events.filter(e=>e.kind!=='request-acknowledged');assert.throws(()=>expectedDeliveries(h.current),/MAIL_DISPATCH_UNCONFIRMED/)
})
test('mail cleanup cannot dispatch an empty/all-mail deletion or a forged resource',async()=>{
 const f=mailFixture(),proof=await f.mail.inventory(),target=proof.resources[0]
 await assert.rejects(f.mail.deleteMessage({target:{...target,id:'forged'}}),/MAIL_OWNERSHIP_REQUIRED/)
 await assert.rejects(f.mail.deleteMessage({target}),/EXACT_MAIL_CLEANUP_INTENT_REQUIRED/)
 f.current.events.push({kind:'cleanup-intent',data:{target}});f.current.status='cleaning'
 await f.mail.deleteMessage({target});assert.equal(f.calls.filter(c=>c.options.method==='DELETE').length,1)
 const evidence=f.current.events.find(e=>e.kind==='mail-evidence');assert.ok(evidence,'durable evidence survives deletion')
})
test('MIME parser rejects attachments, foreign recipients and unsupported encodings',()=>{
 const f=mailFixture();decodeMail(f.raw,f.meta)
 for(const value of [f.raw.replace('quoted-printable','binary'),f.raw.replace('Content-Type:','Cc: protected@example.invalid\r\nContent-Type:'),f.raw.replace('Content-Type: text/html','Content-Type: application/octet-stream')])assert.throws(()=>decodeMail(value,f.meta))
})
function quietFixture(){const f=fixture();return {...f,sample:async()=>({database:{dataDigest:'1'.repeat(64),activeBackendSessions:0},mail:{digest:'2'.repeat(64)},storage:{directoryDigest:'3'.repeat(64)},smtpActive:0,servicesDigest:'4'.repeat(64)}),browserState:()=>({closed:false,inFlight:0,active:false,failed:false}),wait:async()=>{}}}
test('quiescence requires three stable samples plus dispatch, database, SMTP and browser proofs',async()=>{
 const f=quietFixture();let calls=0;const sample=f.sample;f.sample=async()=>{calls++;return sample()}
 assert.equal((await establishQuiescence(f)).dispatchQuiescent,true);assert.equal(calls,3)
})
test('quiescence detects late asynchronous commits and does not accept one quiet sample',async()=>{
 const f=quietFixture();let calls=0;f.sample=async()=>({database:{dataDigest:String(calls++).repeat(64),activeBackendSessions:0},mail:{digest:'a'.repeat(64)},storage:{directoryDigest:'b'.repeat(64)},smtpActive:0,servicesDigest:'c'.repeat(64)})
 await assert.rejects(establishQuiescence(f),/ASYNCHRONOUS_CHANGE_DETECTED/)
 await assert.rejects(establishQuiescence({...quietFixture(),samples:1}),/QUIESCENCE_WINDOW_REJECTED/)
})
test('quiescence refuses missing metadata, active SMTP/DB, surviving browsers and uncertain requests',async()=>{
 const mutations=[f=>f.current.events=f.current.events.filter(e=>e.kind!=='request-acknowledged'),f=>f.browserState=()=>({closed:false,inFlight:1}),f=>{f.current.status='cleaning'},f=>f.sample=async()=>({database:{},smtpActive:0}),f=>f.sample=async()=>({database:{activeBackendSessions:1},smtpActive:0}),f=>f.sample=async()=>({database:{activeBackendSessions:0},smtpActive:1})]
 for(const change of mutations){const f=quietFixture();change(f);await assert.rejects(establishQuiescence(f))}
})
test('abort or timed-out observer work cannot produce a cleanliness proof',async()=>{
 const f=quietFixture(),signal=AbortSignal.abort();await assert.rejects(establishQuiescence({...f,signal}),/QUIESCENCE_INTERRUPTED/)
 await assert.rejects(establishQuiescence({...f,sample:async()=>{throw Error('process_timeout_cleanup_unconfirmed')}}))
})
test('live Auth run requires code, catalog, service and isolation approval before invoking any boundary',async()=>{
 let touched=0
 const bare={command:'run',group:'auth',reviewed}
 assert.throws(()=>requireEnrollment(bare));assert.throws(()=>createAuthAdapter({command:bare,initialRuntime:()=>{touched++}}))
 for(const absent of ['catalogReviewed','runtimeReviewed','isolationReviewed']){
  const c={...bare,catalogReviewed:'a'.repeat(64),runtimeReviewed:'b'.repeat(64),isolationReviewed:true};delete c[absent];assert.throws(()=>requireEnrollment(c))
 }
 const args=['--fresh-synthetic-linux-e2e','run','auth','--owner-authorize=run:auth','--reviewed='+reviewed,'--catalog-reviewed='+'a'.repeat(64),'--runtime-reviewed='+'b'.repeat(64),'--owner-isolation-reviewed']
 assert.equal(parseCommand(args).isolationReviewed,true)
 const status=await acceptanceMain(args,{review:()=>reviewed,journal:{read:()=>null},adapterFor:()=>()=>({preflight:async()=>{touched++;throw Error('wrong daemon')},observe:()=>assert.fail(),driver:{run(){},dispatch(){},cleanup(){},close(){}}}),error:()=>{},log:()=>{}})
 assert.equal(status,1);assert.equal(touched,1)
})
test('cleanup refuses missing browser shutdown evidence before Docker or SQL',async()=>{
 const f=fixture();let touched=0
 const adapter=createAuthAdapter({command:{command:'cleanup',group:'auth',reviewed},journal:f.journal,review:()=>reviewed,servicesInspector:()=>{touched++}})
 await assert.rejects(adapter.preflight(),/BROWSER_SHUTDOWN_PROOF_REQUIRED/);assert.equal(touched,0)
})
test('failed runtime enrollment after journal start dispatches no accounts and retains its operation state',async()=>{
 const {runGroup}=await import('../scripts/linux-acceptance/runner.mjs');let dispatched=0,released=false,current
 const journal={read:()=>current?{current}:null,acquire:()=>({id:randomUUID(),assertHeld(){},release(){released=true}}),start(meta){current={...meta,events:[],status:'started'}},append(status,kind,data){current.status=status;current.events.push({kind,data})}}
 await assert.rejects(runGroup({group:'auth',ownerAuthorized:'run:auth',reviewed,currentReview:reviewed,preflight:async()=>runtime,journal,enroll:async()=>{throw Error('changed services')},observe:()=>assert.fail(),driver:{run(){dispatched++},dispatch(){},cleanup(){},close:async()=>{}}}))
 assert.equal(dispatched,0);assert.equal(released,false);assert.ok(['failed','uncertain'].includes(current.status))
})
test('read-only enrollment failure preserves its read lock and never creates an acceptance fixture record',async()=>{
 let locked=false,released=false
 const adapter=createAuthAdapter({command:{command:'observe',group:'auth',reviewed},journal:{read:()=>null},review:()=>reviewed,initialRuntime:async()=>runtime,servicesInspector:async()=>[],
  acquireReadLock:()=>{locked=true;return()=>{released=true}},readState:()=>({operation:randomUUID()}),
  migrations:async()=>fakeMigrations(),boundaryFactory:()=>({readDatabase:async()=>{throw Error('read-only query timeout')}}),probeFactory:()=>({}),mailFactory:()=>({})})
 await assert.rejects(adapter.observeEnrollment());assert.equal(locked,true);assert.equal(released,false)
})
test('observer composes independent Storage/mail/SQL proofs and refuses nonzero baseline',async()=>{
 const f=fixture();f.current.events=[];f.current.status='started'
 const services=[],database={...baseline,nonce:null,readOnly:true,database:'postgres',zeroBaseline:true,activeBackendSessions:0}
 const boundary={inspectRuntime:async()=>runtime,readDatabase:async({nonce})=>({...database,nonce})}
 const observe=createAuthObserver({journal:f.journal,boundary,migrations:async()=>Array.from({length:51},(_,i)=>({name:`202610${String(i).padStart(8,'0')}_fixture.sql`})),
  services,inspectServices:async()=>services,catalogDigest:baseline.schemaDigest,probe:{storage:async()=>({empty:true,directoryDigest:'1'.repeat(64)}),smtp:async()=>0},mail:{inventory:async()=>({resources:[],digest:'2'.repeat(64)})},browserState:()=>({closed:true,inFlight:0,failed:false,active:false}),wait:async()=>{}})
 const value=await observe();assert.ok(counts.every(k=>value.counts[k]===0));assert.equal(value.dispatchQuiescent,true)
 database.zeroBaseline=false;await assert.rejects(observe(),/ZERO_BASELINE_REQUIRED/)
})

test('concrete Auth adapter completes fake enrollment, independent observation and separately approved exact cleanup',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'beyuno-auth-live-adapter-fake-'))
 try{
  const journal=createJournal({dir}),users=[],audits=[],messages=new Map(),services=[],now=()=>new Date().toISOString()
  let requests,closed=false,readCalls=0,deletedAccounts=0,deletedMail=0
  const inspector=async()=>services
  const probeFactory=()=>({storage:async()=>({empty:true,directoryDigest:'a'.repeat(64)}),smtp:async()=>0})
  const boundaryFactory=({journal:state})=>({inspectRuntime:async()=>runtime,async readDatabase({nonce,sql}){
   assert.match(sql,/serializable read only/);readCalls++
   if(!state.read().current.events.some(e=>e.kind==='baseline'))return {...baseline,nonce,readOnly:true,database:'postgres',zeroBaseline:true,activeBackendSessions:0}
   return {...baseline,nonce,readOnly:true,database:'postgres',zeroBaseline:false,observedAt:now(),users:structuredClone(users),auditEvidence:structuredClone(audits),
    databaseCounts:{authUsers:users.length,authIdentities:users.length,authSessions:0,authRefreshTokens:0,authMfaFactors:0,authAuditEntries:audits.length,authResiduals:0,applicationRows:users.length*6},dataDigest:hash({users,audits}),activeBackendSessions:0}
  },async executeAccountDeletion({sql}){
   const payload=JSON.parse(Buffer.from(sql.match(/decode\('([A-Za-z0-9+/=]+)'/)[1],'base64'))
   assert.equal(journal.read().current.events.filter(e=>e.kind==='cleanup-intent').at(-1).data.target.id,payload.target.id)
   users.splice(users.findIndex(u=>u.id===payload.target.id),1);deletedAccounts++
   return {acknowledged:true}
  }})
  const fetchImpl=async(value,options)=>{
   const url=new URL(value)
   if(options.method==='DELETE'){
    const payload=JSON.parse(options.body);assert.equal(payload.IDs.length,1);assert.ok(messages.delete(payload.IDs[0]));deletedMail++
    return {status:200,text:async()=> 'ok'}
   }
   if(url.pathname.endsWith('/raw'))return {status:200,text:async()=>messages.get(url.pathname.split('/')[4]).raw}
   assert.equal(url.pathname,'/api/v1/messages')
   return {status:200,text:async()=>JSON.stringify({total:messages.size,start:0,messages_count:messages.size,messages:[...messages.values()].map(m=>m.meta)})}
  }
  const driverFactory=()=>({attach(v){requests=v.requests},requiresSeparateCleanup:true,
   async run(ctx){for(const slot of [0,1])await ctx.operation('signup',slot);return {checks:groupById('auth').cases.map(id=>({id,status:'passed'}))}},
   async dispatch(frame){
    const permit=requests.intent('POST',API+'/auth/v1/signup?redirect_to='+encodeURIComponent(APP+'/auth/callback'),{email:frame.target.email})
    requests.submitted(permit)
    const id=randomUUID(),time=now(),email=frame.target.email
    users.push({id,email,createdAt:time,originUserId:id,originRecordedAt:time})
    audits.push({id:randomUUID(),actorId:id,createdAt:time,digest:'f'.repeat(64)})
    const messageId='message-'+id,url=API+'/auth/v1/verify?token='+'t'.repeat(32)+'&type=signup&redirect_to='+encodeURIComponent(APP+'/auth/callback')
    messages.set(messageId,{meta:{ID:messageId,To:[{Address:email}],Cc:[],Bcc:[],Created:time,Attachments:0},raw:'To: '+email+'\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n<a href="'+url+'">Confirm</a>'})
    requests.acknowledged(permit,{status:200,userId:id});return {userId:id}
   },async close(){closed=true},networkState(){requests?.assertQuiet();return {closed,inFlight:0,active:false,failed:false}}
  })
  const common={journal,review:()=>reviewed,initialRuntime:async()=>runtime,servicesInspector:inspector,boundaryFactory,probeFactory,driverFactory,
   observerFactory:args=>createAuthObserver({...args,wait:async()=>{}}),migrations:async()=>fakeMigrations(),
   mailFactory:args=>createMailpit({...args,fetchImpl}),readState:name=>readRecord(name,dir)}
  const command={command:'run',group:'auth',reviewed,catalogReviewed:baseline.schemaDigest,runtimeReviewed:hash(services),isolationReviewed:true}
  const adapter=createAuthAdapter({...common,command})
  const result=await runGroup({group:'auth',reviewed,currentReview:reviewed,ownerAuthorized:'run:auth',preflight:adapter.preflight,enroll:adapter.enroll,observe:adapter.observe,driver:adapter.driver,journal})
  assert.equal(result.status,'awaiting_cleanup');assert.equal(users.length,2);assert.equal(messages.size,2);assert.ok(readCalls>=12)
  assert.ok(journal.read().current.events.some(e=>e.kind==='browser-closed'));assert.ok(readRecord('operation.lock',dir))
  const cleanup=createAuthAdapter({...common,command:{command:'cleanup',group:'auth',reviewed}})
  const complete=await resumeCleanup({reviewed,currentReview:reviewed,ownerAuthorized:'cleanup:auth',preflight:cleanup.preflight,observe:cleanup.observe,driver:cleanup.driver,journal,assertOrphaned:()=>{}})
  assert.equal(complete.status,'verified_clean');assert.equal(users.length,0);assert.equal(messages.size,0)
  assert.equal(deletedAccounts,2);assert.equal(deletedMail,2);assert.equal(audits.length,2)
  assert.equal(journal.read().current.events.find(e=>e.kind==='audit-preserved').data.records.length,2)
  assert.equal(journal.read().current.events.filter(e=>e.kind==='mail-evidence').length,2)
  for(const name of ['operation.lock','recovery.lock'])await assert.rejects(lstat(join(dir,name)),{code:'ENOENT'})
 }finally{await rm(dir,{recursive:true,force:true})}
})

test('read-only enrollment reports source/runtime anchors without Auth dispatch or journal creation',async()=>{
 const id=randomUUID();let released=false,observed=0
 const adapter=createAuthAdapter({command:{command:'observe',group:'auth',reviewed},journal:{read:()=>null},review:()=>reviewed,initialRuntime:async()=>runtime,
  servicesInspector:async()=>[],migrations:async()=>fakeMigrations(),boundaryFactory:()=>({readDatabase:async()=>({schemaDigest:baseline.schemaDigest}),inspectRuntime:async()=>runtime}),
  probeFactory:()=>({}),mailFactory:()=>({}),readState:()=>({operation:id}),acquireReadLock:()=>()=>{released=true},
  observerFactory:()=>async({nonce})=>{observed++;return {project:PROJECT,endpoint:API,identity,nonce,readOnly:true,observedAt:later,...baseline,migrationCount:51,betaInitialized:false,productionEnabled:false,unownedRows:0,counts:Object.fromEntries(counts.map(k=>[k,0])),users:[],objects:[],resources:[],physicalKeys:[],dispatchQuiescent:true}}
 })
 const result=await adapter.observeEnrollment();assert.equal(result.liveAuth,'not_dispatched');assert.equal(result.runtimeReviewed,hash([]));assert.equal(result.catalogReviewed,baseline.schemaDigest);assert.equal(released,true);assert.equal(observed,1)
})

test('failed Playwright shutdown never becomes browser-closed evidence',async()=>{
 const {createAuthDriver}=await import('../scripts/linux-acceptance/auth-driver.mjs')
 const driver=createAuthDriver({chromium:{launch:async()=>({newContext:async()=>{throw Error('fake context failure')},close:async()=>{throw Error('fake shutdown failure')}})}})
 driver.attach({requests:{assertQuiet(){}}})
 await assert.rejects(driver.dispatch({target:{slot:0,email:'fake@linux-fresh.invalid'}}))
 await assert.rejects(driver.close());assert.equal(driver.networkState().closed,false)
 await assert.rejects(driver.close());assert.equal(driver.networkState().closed,false)
})

test('cleanup timeout or interruption retains persistent locks and an uncertainty record',async()=>{
 for(const mode of ['timeout','interruption']){
  const dir=await mkdtemp(join(tmpdir(),'beyuno-auth-cleanup-uncertain-fake-'))
  try{
   const journal=createJournal({dir}),f=fixture(),lock=journal.acquire()
   journal.start({runId:f.runId,lockId:lock.id,group:'auth',reviewed,manifestDigest,identity,startedAt:at,plan:f.current.plan})
   journal.append('failed','stopped',{phase:'exercise',code:'OWNER_REVIEW_REQUIRED'})
   const abort=new AbortController()
   await assert.rejects(resumeCleanup({reviewed,currentReview:reviewed,ownerAuthorized:'cleanup:auth',preflight:async()=>runtime,journal,
    assertOrphaned:()=>{},timeoutMs:10,signal:abort.signal,driver:{cleanup:()=>assert.fail('no cleanup allowed')},observe:()=>{if(mode==='interruption')queueMicrotask(()=>abort.abort());return new Promise(()=>{})}}),/CLEANUP_UNCONFIRMED/)
   assert.equal(createJournal({dir}).read().current.status,'uncertain')
   for(const name of ['operation.lock','recovery.lock'])assert.ok(readRecord(name,dir))
  }finally{await rm(dir,{recursive:true,force:true})}
 }
})

test('fixed physical scanner rejects files, symlinks, mount redirection and directory races using only virtual metadata',async()=>{
 const {createHash}=await import('node:crypto'),root='/mnt'
 const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor
 const execute=new AsyncFunction('opendir','lstat','realpath','readFile','createHash','process',storageProbeSource.slice(storageProbeSource.indexOf('\n')+1))
 assert.ok(!storageProbeSource.includes('/var/lib/storage'))
 for(const mode of ['empty','object','symlink','escape','mount','race','permissions','root_file','root_symlink','device']){
  let output,rootReads=0
  const stat={isDirectory:()=>true,isSymbolicLink:()=>false,dev:1,ino:1,mode:0o40755,mtimeMs:1,ctimeMs:1}
  const lstat=async path=>{assert.ok(path===root||path.startsWith(root+'/'));if(mode==='permissions')throw Object.assign(Error('fake'),{code:'EACCES'});return {...stat,isDirectory:()=>mode!=='root_file',isSymbolicLink:()=>mode==='root_symlink',dev:mode==='device'&&path!==root?2:1,ino:path===root?1:2,...(mode==='race'&&path===root&&++rootReads>2?{mtimeMs:2}:{})}}
  const opendir=async path=>({async *[Symbol.asyncIterator](){if(path!==root||mode==='empty'||mode==='race'||mode==='permissions'||mode==='mount')return;yield {name:'artifact',isDirectory:()=>!['object','symlink'].includes(mode)}}})
  const realpath=async path=>mode==='escape'&&path!==root?'/outside':path
  const readFile=async path=>{assert.equal(path,'/proc/self/mountinfo');return '1 0 1:1 / /mnt rw - ext4 /dev/fake rw\n'+(mode==='mount'?'2 1 1:2 / /mnt/nested rw - ext4 /dev/other rw':'')}
  const run=()=>execute(opendir,lstat,realpath,readFile,createHash,{stdout:{write:v=>{output=JSON.parse(v)}}})
  if(['escape','mount','race','permissions','root_file','root_symlink','device'].includes(mode))await assert.rejects(run())
  else{await run();assert.equal(output.empty,mode==='empty')}
 }
})
