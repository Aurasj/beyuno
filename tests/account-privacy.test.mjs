// Explicit offline inventory. No Docker, network, SQL or existing private state.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {runInNewContext} from 'node:vm'
import ts from 'typescript'
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {loadTs} from './load-ts.mjs'
import {processDeletion,inspectDeletion,createPrivacyAuth} from '../scripts/account-privacy/worker.mjs'
import {deletionProgress,privacyCli} from '../scripts/account-privacy.mjs'
import {createDiagnostics} from '../scripts/linux-fresh/diagnostics.mjs'
import {createPrivacyDatabase} from '../scripts/account-privacy/database.mjs'
import {inspectOwnedObject,physicalProbeSource,createPhysicalVerifier} from '../scripts/account-privacy/physical.mjs'
import {validateService} from '../scripts/linux-acceptance/auth-artifacts.mjs'
const {createPrivacyService,newDeletionReceipt,parseDeletionStatus,validatePersonalExport}=await loadTs('../src/privacy/privacy-service.ts')
const {prepareDeletionReceipt}=await loadTs('../src/privacy/privacy-receipt.ts')
const user='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222'
const request='33333333-3333-4333-8333-333333333333',object='44444444-4444-4444-8444-444444444444.jpg'
const identity={id:user,email:'disposable@example.invalid',email_confirmed_at:'2026-10-21',is_anonymous:false}
function personal(){return {format:'beyuno-personal-data-v1',generated_at:'2026-10-21',account:{id:user,email:identity.email},profile:null,preferences:null,interests:null,participation:null,disclosure:null,photos:[],legal_acceptances:[],sent_messages:[{conversation_reference:request,body:'My own message',created_at:'2026-10-21'}],access_request_required_for:['Restricted evidence requires review'],contact_status:'not approved'}}
function client(options={}) {
  const calls=[];let checks=0
  const session={user:identity,access_token:'fixed-user-token'}
  return {calls,auth:{
    async getUser(){checks++;return {data:{user:options.wrong||options.change&&checks>1?{...identity,id:other}:identity}}},
    async getSession(){return {data:{session:options.wrongSession?{...session,user:{id:other}}:session}}},
    async signInWithPassword(args){calls.push(['reauth',args.email]);return options.badPassword?{error:{message:'PRIVATE'}}:{data:{user:options.reauthOther?{id:other}:identity,session},error:null}},
    async signOut(args){calls.push(['signout',args.scope]);if(options.logoutFailure)throw Error('PRIVATE')},
  },rpc(name,args){
    calls.push([name,args]);const headers={}
    const builder={setHeader(k,v){headers[k]=v;return builder},async then(resolve,reject){
      try{if(options.uncertain)throw Error('PRIVATE SERVER DETAIL')
        calls.push(['headers',headers]);return resolve(options.rpcError?{error:{message:'PRIVATE'}}:{data:name==='export_my_personal_data'?personal():{state:'queued',erasure_complete:false}})
      }catch(e){return reject(e)}
    }}
    return builder
  }}
}
test('receipt uses 256 random bits and never accepts a false completed result',()=>{
  const a=newDeletionReceipt(),b=newDeletionReceipt();assert.match(a,/^[a-f0-9]{64}$/);assert.notEqual(a,b)
  for(const v of [null,{}, {state:'completed'}, {state:'queued',erasure_complete:true},{state:'queued',access_closed:'true'}])assert.throws(()=>parseDeletionStatus(v))
})
test('receipt persists before dispatch, survives retries and refuses another account or damaged record',()=>{
  let saved=null
  const storage={getItem:()=>saved,setItem:(_k,v)=>{saved=v}}
  const first=prepareDeletionReceipt(user,storage)
  assert.equal(prepareDeletionReceipt(user,storage),first)
  assert.throws(()=>prepareDeletionReceipt(other,storage),/identity_changed/)
  assert.equal(JSON.parse(saved).receipt,first)
  saved='damaged';assert.throws(()=>prepareDeletionReceipt(user,storage));assert.equal(saved,'damaged')
  assert.throws(()=>prepareDeletionReceipt(user,{getItem:()=>null,setItem(){throw Error('storage denied')}}))
})
test('export pins verified bearer and contains own structured data with explicit omissions',async()=>{
  const c=client(),data=await createPrivacyService(c).exportData(user)
  assert.equal(data.account.id,user);assert.equal(data.sent_messages.length,1)
  assert.deepEqual(c.calls.find(x=>x[0]==='headers')[1],{Authorization:'Bearer fixed-user-token'})
  assert.equal(c.calls.filter(x=>x[0]==='reauth').length,0)
})
test('export rejects changed identity before and after the RPC and incorrect session',async()=>{
  for(const option of [{wrong:true},{change:true},{wrongSession:true}])await assert.rejects(createPrivacyService(client(option)).exportData(user),/privacy_identity_changed/)
})
test('unknown backend fields, credentials, protected records and cross-account export are refused',()=>{
  for(const v of [{...personal(),sessions:['secret']},{...personal(),account:{id:user,encrypted_password:'secret'}},{...personal(),account:{id:other}},{...personal(),photos:[{key:object}]},{...personal(),sent_messages:[{sender_id:other,body:'protected'}]}])assert.throws(()=>validatePersonalExport(v,user))
})
test('deletion requires typed confirmation, password and a strong receipt before reauthentication',async()=>{
  const c=client(),s=createPrivacyService(c)
  for(const args of [['','DELETE',newDeletionReceipt()],['password','delete',newDeletionReceipt()],['password','DELETE','weak']])await assert.rejects(s.requestDeletion(user,...args))
  assert.deepEqual(c.calls,[])
})
test('deletion reauthenticates only verified email, pins its fresh token and never sends a target account',async()=>{
  const c=client();assert.equal((await createPrivacyService(c).requestDeletion(user,'synthetic-password','DELETE',newDeletionReceipt())).state,'queued')
  assert.deepEqual(c.calls[0],['reauth',identity.email])
  const call=c.calls.find(x=>x[0]==='request_my_account_deletion')
  assert.deepEqual(Object.keys(call[1]).sort(),['p_confirmation','p_receipt'])
  assert.equal(JSON.stringify(c.calls).includes('synthetic-password'),false)
  assert.deepEqual(c.calls.at(-1),['signout','local'])
})
test('cross-account reauthentication, rejected passwords and identity races never submit deletion',async()=>{
  for(const option of [{wrong:true},{change:true},{reauthOther:true},{badPassword:true}]){
    const c=client(option);await assert.rejects(createPrivacyService(c).requestDeletion(user,'password','DELETE',newDeletionReceipt()))
    assert.equal(c.calls.some(x=>x[0]==='request_my_account_deletion'),false)
  }
})
test('signout uncertainty does not misreport accepted request as completed erasure',async()=>{
  const result=await createPrivacyService(client({logoutFailure:true})).requestDeletion(user,'password','DELETE',newDeletionReceipt())
  assert.equal(result.state,'queued');assert.equal(result.erasure_complete,false)
})
test('RPC errors never expose database text and prevent success',async()=>{
  const c=client({rpcError:true})
  await assert.rejects(createPrivacyService(c).requestDeletion(user,'password','DELETE',newDeletionReceipt()),e=>e.message==='privacy_request_unconfirmed')
  assert.equal(c.calls.some(x=>x[0]==='signout'),false)
})
function worker(options={}) {
  const calls=[],verified=new Set();let finished=false
  const job={request,user,state:'queued',objects:[{key:object,verified:false}],...options.job}
  const deps={
    async db(name,...args){calls.push([name,...args]);if(options.fail===name)throw Error('unconfirmed')
      if(name==='privacy_job')return structuredClone(job)
      if(name==='privacy_object_verified'){verified.add(args[1]);return {verified:true}}
      assert.ok(verified.has(object));finished=true;return {state:'retention_review',erasure_complete:false}
    },
    storage:{async remove(k){calls.push(['remove',k]);if(options.fail==='storage')throw Error('unconfirmed')}},
    physical:{async ready(){calls.push(['ready']);if(options.fail==='ready')throw Error('unavailable')},async absent(k){calls.push(['physical',k]);return options.present!==true}},
    auth:{async softDelete(id){calls.push(['auth',id]);if(options.fail==='auth')throw Error('unconfirmed')}},
  }
  return {deps,calls,finished:()=>finished,verified}
}
test('worker confirms Auth, exact Storage deletion, physical absence and independent SQL before returning pending retention',async()=>{
  const w=worker();assert.deepEqual(await processDeletion(request,w.deps),{state:'retention_review',erasure_complete:false})
  assert.deepEqual(w.calls.map(x=>x[0]),['privacy_job','ready','auth','remove','physical','privacy_object_verified','privacy_finish_operational'])
  assert.equal(w.calls.find(x=>x[0]==='auth')[1],user)
})
for(const stage of ['privacy_job','ready','auth','storage','privacy_object_verified','privacy_finish_operational'])test(`partial failure at ${stage} does not report erasure success`,async()=>{
  const w=worker({fail:stage});await assert.rejects(processDeletion(request,w.deps));assert.equal(w.finished(),false)
})
test('API metadata absence never substitutes for physical absence; orphan leaves durable job pending',async()=>{
  const w=worker({present:true});await assert.rejects(processDeletion(request,w.deps),/physical_absence_unconfirmed/)
  assert.equal(w.verified.size,0);assert.equal(w.finished(),false)
})
test('retries recheck physical absence even for previously acknowledged objects',async()=>{
  const w=worker({job:{state:'retention_review',objects:[{key:object,verified:true}]}})
  await processDeletion(request,w.deps);await processDeletion(request,w.deps)
  assert.equal(w.calls.filter(x=>x[0]==='physical').length,2)
})
test('forged ownership, invalid object names and mismatched request IDs fail before external erasure',async()=>{
  for(const job of [{request:other},{user:'not-a-uuid'},{state:'completed'},{objects:[{key:'../protected.jpg',verified:false}]},{objects:[{key:object,verified:false},{key:object,verified:false}]}]){
    const w=worker({job});await assert.rejects(processDeletion(request,w.deps));assert.equal(w.calls.some(x=>x[0]==='auth'),false)
  }
})
test('Auth adapter uses only fixed local server API, supported soft delete and strict redirects',async()=>{
  let call;const a=createPrivacyAuth('server-only-synthetic-key',async(url,options)=>{call={url,options};return new Response('{}')})
  await a.softDelete(user)
  assert.equal(call.url,`http://127.0.0.1:56321/auth/v1/admin/users/${user}`)
  assert.equal(call.options.redirect,'error');assert.deepEqual(JSON.parse(call.options.body),{should_soft_delete:true})
  await assert.rejects(a.softDelete('../../other'))
  await assert.rejects(createPrivacyAuth('server-only-synthetic-key',async()=>new Response('SECRET',{status:500})).softDelete(user),e=>e.message==='privacy_auth_erasure_unconfirmed')
})
test('SQL adapter exposes three fixed operations, never arbitrary SQL or arbitrary identity cleanup',async()=>{
  const calls=[],options=[],db=createPrivacyDatabase(async(s,o)=>{calls.push(s);options.push(o);return '{}'})
  await db('privacy_job',request);assert.match(calls[0],/set local role account_privacy_backend/)
  assert.deepEqual(options[0],{readOnly:true})
  for(const args of [['delete_user',user],['privacy_job',request,'extra'],['select 1']])await assert.rejects(db(...args))
  assert.equal(calls.length,1)
  await db('privacy_object_verified',request,object);await db('privacy_finish_operational',request)
  assert.deepEqual(options.slice(1),[{readOnly:false},{readOnly:false}])
})
test('read-only deletion inspection shares exact job validation and stops before Auth, Storage and physical file probes',async()=>{
  const w=worker(),progress=deletionProgress()
  assert.deepEqual(await inspectDeletion(request,{...w.deps,onStage:progress.mark}),{pre_erasure_checks:'passed',auth_dispatch:'not_reached',storage_dispatch:'not_reached',physical_absence:'not_checked'})
  assert.deepEqual(w.calls.map(c=>c[0]),['privacy_job','ready'])
  for(const job of [{request:other},{user:'bad'},{objects:[{key:'../protected',verified:false}]}]){
    const w=worker({job});await assert.rejects(inspectDeletion(request,w.deps));assert.deepEqual(w.calls.map(c=>c[0]),['privacy_job'])
  }
})
test('worker stages distinguish pre-Auth failures from uncertain external mutation dispatch',async()=>{
  for(const [fail,stage,external] of [['privacy_job','job_lookup',false],['ready','physical_ready',false],['auth','auth_soft_delete',true],['storage','storage_remove',true],['privacy_object_verified','object_verification',true],['privacy_finish_operational','finish_operational',true]]){
    const w=worker({fail}),progress=deletionProgress();let error
    try{await processDeletion(request,{...w.deps,onStage:progress.mark})}catch(e){error=e}
    assert.ok(error);const report=progress.failure(error)
    assert.equal(report.stage,stage);assert.equal(report.auth_dispatch,external?'attempted':'not_reached')
    assert.equal(report.mutation_outcome,external?'unconfirmed':'not_dispatched');assert.equal(report.erasure_complete,false)
    assert.equal(JSON.stringify(report).includes(user),false);assert.equal(JSON.stringify(report).includes(object),false)
  }
})
test('worker CLI rejects command, terminal and runtime failures without invoking Auth or SQL',async()=>{
  const secret='PRIVATE_CREDENTIAL_SQL_PERSONAL_DATA'
  for(const stage of ['command','owner_terminal','runtime_setup','server_key']){
    const errors=[]
    const code=await privacyCli(stage==='command'?['--other',secret]:['--process-linux-deletion',request],{
      owner:()=>{if(stage==='owner_terminal')throw Error(secret)},
      backendFactory:async()=>{if(stage==='runtime_setup')throw Error(secret);return {localStorageKey:()=>{throw Error(secret)},privacyDb:()=>assert.fail('NO_SQL')}},
      request:()=>assert.fail('NO_HTTP'),physicalFactory:()=>assert.fail('NO_FILE_PROBE'),log:()=>assert.fail('NO_SUCCESS'),error:x=>errors.push(x),
    })
    assert.equal(code,1);const report=JSON.parse(errors[0]);assert.equal(report.stage,stage);assert.equal(report.mutation_outcome,'not_dispatched')
    assert.ok(!errors[0].includes(secret))
  }
})
test('worker diagnostics relay only fixed adapter codes and never inspect raw exceptions or getters',()=>{
  const p=deletionProgress();p.mark('job_lookup')
  assert.equal(p.failure(Error('database_42501')).failure,'SQL_PERMISSION_REJECTED')
  const secret='PRIVATE_PASSWORD_TOKEN_SQL'
  assert.ok(!JSON.stringify(p.failure(Object.assign(Error(secret),{stderr:secret,sql:secret}))).includes(secret))
  assert.doesNotThrow(()=>p.failure(Object.defineProperty({},'message',{get(){throw Error('GETTER_FORBIDDEN')}})))
  assert.throws(()=>p.mark(secret));assert.ok(!JSON.stringify(p.failure()).includes(secret))
  p.mark('runtime_setup');let tagged
  try{createDiagnostics('fresh_inspect').check('docker_socket',()=>{throw Object.assign(Error(secret),{code:'EACCES'})})}catch(e){tagged=e}
  assert.equal(p.failure(tagged).runtime.code,'DOCKER_SOCKET_EACCES');assert.ok(!JSON.stringify(p.failure(tagged)).includes(secret))
})
function privacyService(kind) {
  const project='beyuno-linux-fresh',env=kind==='storage'?{STORAGE_BACKEND:'file',FILE_STORAGE_BACKEND_PATH:'/mnt',GLOBAL_S3_BUCKET:'stub',TENANT_ID:'stub'}:{GOTRUE_SITE_URL:'http://localhost:5173',API_EXTERNAL_URL:'http://127.0.0.1:56321/auth/v1',GOTRUE_SMTP_HOST:'supabase_inbucket_'+project,GOTRUE_SMTP_PORT:'1025',GOTRUE_MAILER_AUTOCONFIRM:'false'}
  return {Id:'a'.repeat(64),Image:'sha256:'+'b'.repeat(64),Name:'/supabase_'+kind+'_'+project,
    Config:{Image:'public.ecr.aws/supabase/'+(kind==='storage'?'storage-api:v1.82.1':'gotrue:v2.197.0'),Env:Object.entries(env).map(([k,v])=>k+'='+v),Labels:{'com.supabase.cli.project':project}},
    State:{Running:true,StartedAt:'2026-10-21T00:00:00Z'},HostConfig:{Privileged:false,CapAdd:[],Devices:[],PidMode:'',IpcMode:'private',NetworkMode:'supabase_network_'+project},
    NetworkSettings:{Networks:{['supabase_network_'+project]:{}},Ports:{}},Mounts:kind==='storage'?[{Type:'volume',Name:'supabase_storage_'+project,Destination:'/mnt'}]:[]}
}
test('physical readiness reports exact service validation stages using inspect only, with all restrictions retained',async()=>{
  for(const [kind,change,stage] of [
    ['storage',c=>c.Config.Image='unreviewed','service_storage_image'],
    ['storage',c=>c.HostConfig.Privileged=true,'service_storage_configuration'],
    ['storage',c=>c.Config.Env.push('TUS_USE_FILE_VERSION_SEPARATOR=true'),'storage_layout'],
    ['storage',c=>c.Config.Env=c.Config.Env.filter(e=>!e.startsWith('GLOBAL_S3_BUCKET=')),'storage_namespace'],
    ['auth',c=>c.Config.Env.push('GOTRUE_MAILER_EMAIL_BACKGROUND_SENDING=true'),'service_auth_configuration'],
  ]){
    const containers={storage:privacyService('storage'),auth:privacyService('auth')},p=deletionProgress(),calls=[];change(containers[kind])
    const physical=createPhysicalVerifier({onStage:p.mark,execute:(_file,args)=>{calls.push(args);assert.ok(args.includes('inspect'));assert.ok(!args.includes('exec'));return JSON.stringify([containers[args.at(-1).includes('_storage_')?'storage':'auth']])}})
    await assert.rejects(physical.ready());const report=p.failure()
    assert.equal(report.stage,stage);assert.equal(report.auth_dispatch,'not_reached');assert.equal(report.mutation_outcome,'not_dispatched')
    assert.ok(calls.length>=1&&calls.length<=2)
  }
})
test('Storage readiness follows pinned canonical/legacy path precedence without accepting another root',async()=>{
  const cases=[
    {FILE_STORAGE_BACKEND_PATH:'/mnt'},
    {STORAGE_FILE_BACKEND_PATH:'/mnt'},
    {STORAGE_FILE_BACKEND_PATH:'',FILE_STORAGE_BACKEND_PATH:'/mnt'},
    {STORAGE_FILE_BACKEND_PATH:'/mnt',FILE_STORAGE_BACKEND_PATH:'/ignored-legacy'},
    {STORAGE_FILE_BACKEND_PATH:'/mnt',FILE_STORAGE_BACKEND_PATH:'/mnt'},
    {},{FILE_STORAGE_BACKEND_PATH:'/unsafe'},
    {STORAGE_FILE_BACKEND_PATH:'/unsafe',FILE_STORAGE_BACKEND_PATH:'/mnt'},
    {FILE_STORAGE_BACKEND_PATH:'/var/lib/storage'},
    {STORAGE_FILE_BACKEND_PATH:'/var/lib/storage',FILE_STORAGE_BACKEND_PATH:'/mnt'},
    {FILE_STORAGE_BACKEND_PATH:'/mnt/'},
  ]
  for(const [i,paths] of cases.entries()){
    const c=privacyService('storage'),p=deletionProgress(),calls=[]
    c.Config.Env=c.Config.Env.filter(v=>!v.startsWith('FILE_STORAGE_BACKEND_PATH='))
    c.Config.Env.push(...Object.entries(paths).map(([k,v])=>k+'='+v))
    const physical=createPhysicalVerifier({onStage:p.mark,execute:(file,args,options)=>{
      calls.push(args);assert.equal(file,'/usr/bin/docker');assert.ok(args.includes('inspect'));assert.ok(!args.includes('exec'))
      assert.ok(args.includes('unix:///run/docker.sock'));assert.equal(options.env.DOCKER_HOST,'unix:///run/docker.sock')
      return JSON.stringify([args.at(-1).includes('_storage_')?c:privacyService('auth')])
    }})
    if(i<5){await physical.ready();assert.equal(calls.length,2)}
    else {await assert.rejects(physical.ready(),e=>p.failure(e).condition==='STORAGE_ROOT_REJECTED');assert.equal(calls.length,1)}
  }
})
const storageRejections=[
  ['SERVICE_PRIVILEGE_REJECTED',c=>c.HostConfig.Privileged=true],
  ['SERVICE_CAPABILITY_REJECTED',c=>c.HostConfig.CapAdd=['SYS_ADMIN']],
  ['SERVICE_CAPABILITY_REJECTED',c=>c.HostConfig.Devices=[{PathOnHost:'/private'}]],
  ['SERVICE_PID_REJECTED',c=>c.HostConfig.PidMode='host'],
  ['SERVICE_IPC_REJECTED',c=>c.HostConfig.IpcMode='host'],
  ['SERVICE_NETWORK_REJECTED',c=>c.HostConfig.NetworkMode='host'],
  ['SERVICE_ENV_REJECTED',c=>c.Config.Env.push('STORAGE_BACKEND=file')],
  ['SERVICE_ENV_REJECTED',c=>c.Config.Env.push('invalid-entry')],
  ...['NODE_OPTIONS','LD_PRELOAD','LD_LIBRARY_PATH','NODE_PATH'].map(k=>['SERVICE_LOADER_REJECTED',c=>c.Config.Env.push(k+'=PRIVATE_VALUE')]),
  ['FILE_STORAGE_REQUIRED',c=>c.Config.Env[0]='STORAGE_BACKEND=s3'],
  ['FILE_STORAGE_REQUIRED',c=>c.Config.Env[0]='STORAGE_BACKEND=unknown'],
  ['STORAGE_ROOT_REJECTED',c=>c.Config.Env[1]='FILE_STORAGE_BACKEND_PATH=/private'],
  ['STORAGE_ROOT_REJECTED',c=>c.Config.Env[1]='FILE_STORAGE_BACKEND_PATH=/var/lib/storage'],
  ['STORAGE_MOUNT_COUNT_REJECTED',c=>c.Mounts=[]],
  ['STORAGE_MOUNT_COUNT_REJECTED',c=>c.Mounts[0].Destination='/var/lib/storage'],
  ['STORAGE_MOUNT_COUNT_REJECTED',c=>c.Mounts[0].Destination='/unexpected'],
  ['STORAGE_MOUNT_COUNT_REJECTED',c=>c.Mounts.push({...c.Mounts[0]})],
  ['STORAGE_MOUNT_TYPE_REJECTED',c=>c.Mounts[0].Type='bind'],
  ['STORAGE_VOLUME_REJECTED',c=>c.Mounts[0].Name='supabase_storage_dating-app'],
  ['NESTED_STORAGE_MOUNT_REJECTED',c=>c.Mounts.push({Destination:'/mnt/escape'})],
]
for(const [code,change] of storageRejections)test('Storage readiness rejects configuration with sanitized condition '+code,async()=>{
  const c=privacyService('storage'),p=deletionProgress();change(c)
  c.Config.Env.push('SERVICE_KEY=PRIVATE_VALUE')
  const physical=createPhysicalVerifier({onStage:p.mark,execute:(_file,args)=>{
    assert.equal(args.at(-1),'supabase_storage_beyuno-linux-fresh');assert.ok(args.includes('inspect'));assert.ok(!args.includes('exec'))
    return JSON.stringify([c])
  }})
  await assert.rejects(physical.ready(),e=>{
    const report=p.failure(e)
    assert.equal(report.stage,'service_storage_configuration');assert.equal(report.failure,'SERVICE_STORAGE_CONFIGURATION_FAILED')
    assert.equal(report.condition,code);assert.equal(report.mutation_outcome,'not_dispatched')
    assert.equal(report.database_read_dispatch,'not_reached');assert.equal(report.database_write_dispatch,'not_reached')
    assert.equal(report.auth_dispatch,'not_reached');assert.equal(report.storage_dispatch,'not_reached')
    assert.ok(!JSON.stringify(report).includes('PRIVATE_VALUE'));return true
  })
})
test('Storage condition reporting permits only exact fixed identifiers at the matching stage',()=>{
  const p=deletionProgress();p.mark('service_storage_configuration')
  for(const message of ['PRIVATE_VALUE','STORAGE_ROOT_REJECTED\nPRIVATE_VALUE','constructor','toString']){
    const report=p.failure(Error(message));assert.equal(Object.hasOwn(report,'condition'),false);assert.ok(!JSON.stringify(report).includes('PRIVATE_VALUE'))
  }
  assert.equal(p.failure(Error('STORAGE_ROOT_REJECTED')).condition,'STORAGE_ROOT_REJECTED')
  assert.equal(Object.hasOwn(p.failure(Object.defineProperty({},'message',{get(){throw Error('PRIVATE_VALUE')}})),'condition'),false)
  p.mark('auth_soft_delete');assert.equal(Object.hasOwn(p.failure(Error('STORAGE_ROOT_REJECTED')),'condition'),false)
})
function authEnvironment(c,values){
  const keys=new Set(Object.keys(values))
  c.Config.Env=c.Config.Env.filter(v=>!keys.has(v.slice(0,v.indexOf('='))))
  c.Config.Env.push(...Object.entries(values).filter(([,v])=>v!==undefined).map(([k,v])=>k+'='+v))
}
test('Auth readiness requires the pinned auth-scoped API URL, with existing alias precedence and fixed site/SMTP/hook restrictions',async()=>{
  const url='http://127.0.0.1:56321/auth/v1'
  for(const [values,valid] of [
    [{API_EXTERNAL_URL:url},true],
    [{API_EXTERNAL_URL:undefined,GOTRUE_API_EXTERNAL_URL:url},true],
    [{API_EXTERNAL_URL:url,GOTRUE_API_EXTERNAL_URL:'http://PRIVATE_IGNORED_VALUE'},true],
    [{GOTRUE_HOOK_BEFORE_USER_CREATED_ENABLED:'true',GOTRUE_HOOK_BEFORE_USER_CREATED_URI:'pg-functions://postgres/private/check_signup_age',GOTRUE_MAILER_EMAIL_BACKGROUND_SENDING:'false',GOTRUE_MAILER_NOTIFICATIONS_PASSWORD_CHANGED_ENABLED:'false',GOTRUE_MAILER_TEMPLATES_CONFIRMATION:''},true],
    [{API_EXTERNAL_URL:'http://127.0.0.1:56321'},false],
    [{API_EXTERNAL_URL:'http://127.0.0.1:55321/auth/v1'},false],
    [{API_EXTERNAL_URL:'http://localhost:56321/auth/v1'},false],
    [{API_EXTERNAL_URL:'https://PRIVATE_HOST_VALUE/auth/v1'},false],
    [{API_EXTERNAL_URL:url+'/'},false],
    [{API_EXTERNAL_URL:url+'?redirect=http://PRIVATE_HOST_VALUE'},false],
    [{API_EXTERNAL_URL:undefined},false],
    [{API_EXTERNAL_URL:'',GOTRUE_API_EXTERNAL_URL:url},false],
    [{API_EXTERNAL_URL:'http://PRIVATE_HOST_VALUE',GOTRUE_API_EXTERNAL_URL:url},false],
  ]){
    const c=privacyService('auth');authEnvironment(c,values)
    if(valid)assert.doesNotThrow(()=>validateService(c,'auth'))
    else assert.throws(()=>validateService(c,'auth'),e=>e.message==='AUTH_API_REJECTED')
  }
})
const authRejections=[
  ...storageRejections.filter(([code])=>code.startsWith('SERVICE_')&&code!=='SERVICE_ENV_REJECTED'),
  ['SERVICE_ENV_REJECTED',c=>c.Config.Env.push('GOTRUE_SITE_URL=http://PRIVATE_DUPLICATE_VALUE')],
  ['SERVICE_ENV_REJECTED',c=>c.Config.Env.push('invalid-entry')],
  ['AUTH_SITE_REJECTED',c=>authEnvironment(c,{GOTRUE_SITE_URL:'http://PRIVATE_SITE_VALUE'})],
  ['AUTH_API_REJECTED',c=>authEnvironment(c,{API_EXTERNAL_URL:'http://127.0.0.1:56321'})],
  ['EXTERNAL_SMTP_REJECTED',c=>authEnvironment(c,{GOTRUE_SMTP_HOST:'PRIVATE_SMTP_VALUE'})],
  ['AUTH_SMTP_PORT_REJECTED',c=>authEnvironment(c,{GOTRUE_SMTP_PORT:'587'})],
  ['ASYNC_MAILER_REJECTED',c=>authEnvironment(c,{GOTRUE_MAILER_EMAIL_BACKGROUND_SENDING:'true'})],
  ['CONFIRMATION_REQUIRED',c=>authEnvironment(c,{GOTRUE_MAILER_AUTOCONFIRM:'true'})],
  ['UNREVIEWED_AUTH_HOOK',c=>authEnvironment(c,{GOTRUE_HOOK_SEND_EMAIL_ENABLED:'true'})],
  ['REMOTE_MAIL_TEMPLATE_REJECTED',c=>authEnvironment(c,{GOTRUE_MAILER_TEMPLATES_CONFIRMATION:'http://PRIVATE_TEMPLATE_VALUE'})],
  ['UNREVIEWED_NOTIFICATION',c=>authEnvironment(c,{GOTRUE_MAILER_NOTIFICATIONS_PASSWORD_CHANGED_ENABLED:'true'})],
  ['AUTH_SIGNUP_HOOK_REJECTED',c=>authEnvironment(c,{GOTRUE_HOOK_BEFORE_USER_CREATED_ENABLED:'true',GOTRUE_HOOK_BEFORE_USER_CREATED_URI:'pg-functions://postgres/private/PRIVATE_HOOK_VALUE'})],
]
for(const [condition,change] of authRejections)test('Auth readiness reports sanitized condition '+condition+' before any dispatch',async()=>{
  const c=privacyService('auth'),p=deletionProgress(),calls=[];change(c)
  c.Config.Env.push('GOTRUE_JWT_SECRET=PRIVATE_SECRET_VALUE')
  const physical=createPhysicalVerifier({onStage:p.mark,execute:(file,args)=>{
    calls.push(args);assert.equal(file,'/usr/bin/docker')
    assert.equal(args[4],'inspect');assert.equal(args.length,6)
    assert.ok(args[5]==='supabase_storage_beyuno-linux-fresh'||args[5]==='supabase_auth_beyuno-linux-fresh')
    return JSON.stringify([args[5].includes('_storage_')?privacyService('storage'):c])
  }})
  await assert.rejects(physical.ready(),error=>{
    const report=p.failure(error)
    assert.equal(report.stage,'service_auth_configuration');assert.equal(report.failure,'SERVICE_AUTH_CONFIGURATION_FAILED')
    assert.equal(report.condition,condition);assert.equal(report.mutation_outcome,'not_dispatched')
    for(const key of ['database_read_dispatch','database_write_dispatch','auth_dispatch','storage_dispatch'])assert.equal(report[key],'not_reached')
    assert.ok(!JSON.stringify(report).includes('PRIVATE_'));return true
  })
  assert.equal(calls.length,2)
})
test('Auth diagnostics accept only exact stage-scoped fixed codes, without values, stderr or exception getters',()=>{
  const p=deletionProgress();p.mark('service_auth_configuration')
  for(const value of ['PRIVATE_VALUE','AUTH_API_REJECTED\nPRIVATE_VALUE','STORAGE_ROOT_REJECTED','toString']){
    const report=p.failure(Object.assign(Error(value),{stderr:'PRIVATE_VALUE',actual:'PRIVATE_VALUE',expected:'PRIVATE_VALUE'}))
    assert.equal(Object.hasOwn(report,'condition'),false);assert.ok(!JSON.stringify(report).includes('PRIVATE_VALUE'))
  }
  assert.equal(p.failure(Error('AUTH_API_REJECTED')).condition,'AUTH_API_REJECTED')
  assert.equal(Object.hasOwn(p.failure(Object.defineProperty({},'message',{get(){throw Error('PRIVATE_VALUE')}})),'condition'),false)
  p.mark('auth_soft_delete');assert.equal(Object.hasOwn(p.failure(Error('AUTH_API_REJECTED')),'condition'),false)
  p.mark('service_storage_configuration');assert.equal(Object.hasOwn(p.failure(Error('AUTH_API_REJECTED')),'condition'),false)
})
test('documented read-only worker probe parses offline and has no erasure or recovery capability',async()=>{
  const document=await readFile(new URL('../docs/beyuno-privacy-account-deletion.md',import.meta.url),'utf8')
  const block=document.split("node --input-type=module <<'NODE'\n")[1]?.split('\nNODE')[0]
  assert.ok(block);const parsed=spawnSync(process.execPath,['--check','--input-type=module'],{input:block,encoding:'utf8'})
  assert.equal(parsed.status,0,parsed.stderr)
  assert.match(block,/assert.equal\(name,'privacy_job'\)/);assert.match(block,/assert.equal\(job.user,/)
  assert.match(block,/await inspectDeletion\(/);assert.match(block,/createPhysicalVerifier\(\{onStage:progress.mark\}\)/)
  assert.doesNotMatch(block,/processDeletion\(|softDelete\(|\.remove\(|\.absent\(|localStorageKey\(|privacy_finish_operational|privacy_object_verified|--process-linux-deletion/)
})
test('documented Storage configuration probe parses and exposes only metadata readiness capability',async()=>{
  const document=await readFile(new URL('../docs/beyuno-privacy-account-deletion.md',import.meta.url),'utf8')
  const block=document.split('### Storage configuration follow-up')[1]?.split("node --input-type=module <<'NODE'\n")[1]?.split('\nNODE')[0]
  assert.ok(block);const parsed=spawnSync(process.execPath,['--check','--input-type=module'],{input:block,encoding:'utf8'})
  assert.equal(parsed.status,0,parsed.stderr)
  assert.match(block,/await inspectFresh\(\)/);assert.match(block,/await createPhysicalVerifier\(\{onStage:progress.mark\}\)\.ready\(\)/)
  assert.doesNotMatch(block,/createLinuxPhotoBackend|privacyDb|inspectDeletion|processDeletion|softDelete|\.absent\(|\.remove\(|fetch\(|execFile|psql|writeFile/)
})
async function rootProbeSource(){
  const doc=await readFile(new URL('../docs/beyuno-privacy-account-deletion.md',import.meta.url),'utf8')
  const block=doc.split('### Root-path rejection: metadata comparison only')[1]?.split("node --input-type=module <<'NODE'\n")[1]?.split('\nNODE')[0]
  assert.ok(block);return block
}
async function fakeRootProbe({paths={FILE_STORAGE_BACKEND_PATH:'/mnt'},change=()=>{},changeVolume=()=>{},failRuntime=false,failInspect=false,failVolumeInspect=false}={}){
  const c=privacyService('storage'),logs=[],errors=[],calls=[]
  const name='supabase_storage_beyuno-linux-fresh',source='/home/docker-data/volumes/'+name+'/_data'
  c.Mounts[0].Destination='/mnt';c.Mounts[0].Source=source
  const volume={Name:name,Driver:'local',Scope:'local',Labels:{'com.supabase.cli.project':'beyuno-linux-fresh'},Options:{},Mountpoint:source}
  c.Config.Env=c.Config.Env.filter(v=>!v.startsWith('FILE_STORAGE_BACKEND_PATH='))
  c.Config.Env.push(...Object.entries(paths).map(([k,v])=>k+'='+v),'SERVICE_KEY=PRIVATE_KEY_VALUE')
  change(c);changeVolume(volume)
  const ROOT='/home/developer/Projects/beyuno',STATE=ROOT+'/.local/linux-fresh-state',STAGE=ROOT+'/.local/linux-fresh',SOCKET='unix:///run/docker.sock',PROJECT='beyuno-linux-fresh'
  const process={platform:'linux',getuid:()=>1000,cwd:()=>ROOT,stderr:{isTTY:true},env:{},exitCode:0}
  const context={assert,ROOT,STATE,STAGE,SOCKET,PROJECT,process,validateService,
    controlledEnvironment:()=>({DOCKER_HOST:SOCKET}),
    async inspectFresh(){calls.push('runtime');if(failRuntime)throw Error('PRIVATE_RUNTIME_VALUE')},
    execFileSync(file,args,options){
      assert.equal(file,'/usr/bin/docker')
      const isVolume=args[4]==='volume'
      calls.push(isVolume?'volume_inspect':'container_inspect')
      assert.equal(JSON.stringify(args),JSON.stringify(['--config',STATE+'/docker','--host',SOCKET,...(isVolume?['volume','inspect']:['inspect']),'supabase_storage_'+PROJECT]))
      assert.equal(options.cwd,STAGE);assert.equal(options.env.DOCKER_HOST,SOCKET)
      assert.equal(JSON.stringify(options.stdio),JSON.stringify(['ignore','pipe','pipe']))
      if(failInspect||isVolume&&failVolumeInspect)throw Object.assign(Error('PRIVATE_ERROR_VALUE'),{stderr:'PRIVATE_STDERR_VALUE'})
      return JSON.stringify([isVolume?volume:c])
    },console:{log:v=>logs.push(JSON.parse(v)),error:v=>errors.push(JSON.parse(v))},
  }
  const probe=(await rootProbeSource()).replace(/^import .*$/gm,'')
  await runInNewContext(`(async()=>{${probe}\n})()`,context)
  assert.ok(!JSON.stringify([...logs,...errors]).includes('PRIVATE_'))
  return {logs,errors,calls,exitCode:process.exitCode}
}
test('root metadata probe is syntax checked offline and contains no SQL, HTTP, mutation or container-exec path',async()=>{
  const block=await rootProbeSource(),parsed=spawnSync(process.execPath,['--check','--input-type=module'],{input:block,encoding:'utf8'})
  assert.equal(parsed.status,0,parsed.stderr)
  assert.match(block,/await inspectFresh\(\)/);assert.match(block,/validateService\(c,'storage'\)/)
  assert.doesNotMatch(block,/createLinuxPhotoBackend|privacyDb|inspectDeletion|processDeletion|softDelete|fetch\(|writeFile|psql|\.absent\(|\.remove\(/)
  const result=await fakeRootProbe();assert.deepEqual(result.calls,['runtime','container_inspect','volume_inspect']);assert.equal(result.exitCode,0)
})
test('root metadata probe reports selected aliases and presence without their values',async()=>{
  for(const [paths,selected,both] of [
    [{FILE_STORAGE_BACKEND_PATH:'/mnt'},'FILE_STORAGE_BACKEND_PATH',false],
    [{STORAGE_FILE_BACKEND_PATH:'/mnt'},'STORAGE_FILE_BACKEND_PATH',false],
    [{STORAGE_FILE_BACKEND_PATH:'/mnt',FILE_STORAGE_BACKEND_PATH:'/PRIVATE_IGNORED_VALUE'},'STORAGE_FILE_BACKEND_PATH',true],
    [{STORAGE_FILE_BACKEND_PATH:'',FILE_STORAGE_BACKEND_PATH:'/mnt'},'FILE_STORAGE_BACKEND_PATH',true],
  ]){
    const {logs,errors}=await fakeRootProbe({paths});assert.deepEqual(errors,[])
    assert.equal(logs[0].classification,'PINNED_CLI_LAYOUT_CONFIRMED');assert.equal(logs[0].effective_root_matches_pinned_cli,true)
    assert.equal(logs[0].effective_root_matches_current_verifier,true);assert.equal(logs[0].effective_root_matches_mount_destination,true)
    assert.equal(logs[0].mount_destination_matches_pinned_cli,true);assert.equal(logs[0].volume_source_provenance_matches,true)
    assert.equal(logs[0].canonical_container_path,'not_verified')
    assert.equal(logs[0].path_variables.precedence,selected);assert.equal(logs[0].path_variables.both_present,both)
    assert.equal(logs[0].path_variables.preferred_present,Object.hasOwn(paths,'STORAGE_FILE_BACKEND_PATH'))
    assert.equal(logs[0].path_variables.legacy_present,Object.hasOwn(paths,'FILE_STORAGE_BACKEND_PATH'))
    assert.deepEqual(Object.keys(logs[0]).sort(),['canonical_container_path','classification','effective_root_matches_current_verifier','effective_root_matches_mount_destination','effective_root_matches_pinned_cli','mount_destination_matches_pinned_cli','path_variables','volume_source_provenance_matches'])
  }
})
test('root metadata probe never normalizes or accepts different, relative, missing or conflicting unsafe roots',async()=>{
  for(const root of ['/mnt/','/mnt///','/./mnt','/other/../mnt','/PRIVATE_OTHER_ROOT','/mnt/child','relative-root','/mnt/\u0000','/var/lib/storage']){
    const result=await fakeRootProbe({paths:{STORAGE_FILE_BACKEND_PATH:root,FILE_STORAGE_BACKEND_PATH:'/mnt'}})
    assert.deepEqual(result.errors,[]);assert.equal(result.logs[0].classification,'CONFIGURED_ROOT_DIFFERS_FROM_PINNED_CLI')
    assert.equal(result.logs[0].effective_root_matches_pinned_cli,false);assert.equal(result.logs[0].effective_root_matches_mount_destination,false)
    assert.equal(result.logs[0].path_variables.precedence,'STORAGE_FILE_BACKEND_PATH')
  }
  const {logs}=await fakeRootProbe({paths:{}});assert.equal(logs[0].classification,'CONFIGURED_ROOT_DIFFERS_FROM_PINNED_CLI');assert.equal(logs[0].path_variables.precedence,'none')
  // This diagnostic comparison never changes or authorizes the strict worker.
  const c=privacyService('storage');validateService(c,'storage')
  c.Config.Env[1]='FILE_STORAGE_BACKEND_PATH=/var/lib/storage'
  assert.throws(()=>validateService(c,'storage'),e=>e.message==='STORAGE_ROOT_REJECTED')
})
test('root metadata probe distinguishes invalid volume identity, duplicate root mounts and nested mounts',async()=>{
  for(const change of [c=>c.Mounts=[],c=>c.Mounts.push({...c.Mounts[0]}),c=>c.Mounts[0].Type='bind',c=>c.Mounts[0].Name='supabase_storage_dating-app']){
    const {logs,errors}=await fakeRootProbe({change});assert.deepEqual(errors,[])
    assert.equal(logs[0].classification,'UNREVIEWED_MOUNT_LAYOUT');assert.equal(logs[0].volume_source_provenance_matches,false)
  }
  const {logs}=await fakeRootProbe({change:c=>c.Mounts.push({Destination:'/mnt/redirect'})})
  assert.equal(logs[0].classification,'UNREVIEWED_MOUNT_LAYOUT');assert.equal(logs[0].volume_source_provenance_matches,false)
  const moved=await fakeRootProbe({change:c=>c.Mounts[0].Destination='/PRIVATE_DESTINATION'})
  assert.equal(moved.logs[0].classification,'MOUNT_DESTINATION_DIFFERS_FROM_PINNED_CLI');assert.equal(moved.logs[0].effective_root_matches_mount_destination,false)
})
test('root metadata probe compares actual mount source with fixed native volume provenance and never exposes host paths',async()=>{
  for(const changeVolume of [v=>v.Name='supabase_storage_dating-app',v=>v.Driver='nfs',v=>v.Scope='global',v=>v.Labels['com.supabase.cli.project']='dating-app',v=>v.Options={device:'/PRIVATE_DEVICE'},v=>v.Mountpoint='/PRIVATE_HOST_PATH']){
    const result=await fakeRootProbe({changeVolume});assert.deepEqual(result.errors,[])
    assert.equal(result.logs[0].classification,'VOLUME_SOURCE_PROVENANCE_REJECTED');assert.equal(result.logs[0].volume_source_provenance_matches,false)
    assert.ok(!JSON.stringify(result.logs).includes('/home/'))
  }
  const result=await fakeRootProbe({change:c=>c.Mounts[0].Source='/PRIVATE_HOST_PATH'})
  assert.equal(result.logs[0].classification,'VOLUME_SOURCE_PROVENANCE_REJECTED');assert.equal(result.logs[0].volume_source_provenance_matches,false)
})
test('root metadata probe rejects wrong project/image/backend and pre-root unsafe configuration without leaking metadata or stderr',async()=>{
  for(const change of [c=>c.Name='/supabase_storage_dating-app',c=>c.Config.Image='unreviewed:PRIVATE_IMAGE_VALUE',c=>c.HostConfig.Privileged=true,c=>c.Config.Env.push('STORAGE_BACKEND=file'),c=>c.Config.Env[0]='STORAGE_BACKEND=s3']){
    const result=await fakeRootProbe({change});assert.deepEqual(result.logs,[])
    assert.deepEqual(result.errors,[{reason:'METADATA_PROBE_REJECTED'}]);assert.equal(result.exitCode,1)
  }
  for(const option of [{failRuntime:true},{failInspect:true},{failVolumeInspect:true}]){
    const result=await fakeRootProbe(option);assert.deepEqual(result.logs,[])
    assert.deepEqual(result.errors,[{reason:'METADATA_PROBE_REJECTED'}]);assert.equal(result.exitCode,1)
    assert.deepEqual(result.calls,option.failRuntime?['runtime']:option.failInspect?['runtime','container_inspect']:['runtime','container_inspect','volume_inspect'])
  }
})
function filesystem(options={}){
  const accessed=[],root='/mnt',target=root+'/stub/stub/private-profile-photos/'+object
  let targetReads=0
  const stat={dev:1,ino:1,mtimeMs:1,ctimeMs:1,isDirectory:()=>true,isSymbolicLink:()=>false}
  return {accessed,fs:{
    async lstat(p){accessed.push(p);assert.ok(p===root||p.startsWith(root+'/'));if(p===target&&options.absent)throw Object.assign(Error('absent'),{code:'ENOENT'});if(p.startsWith(target)&&options.denied)throw Object.assign(Error('denied'),{code:'EACCES'});return {...stat,isDirectory:()=>!(options.file&&p===target+'/version'||options.rootFile&&p===root),isSymbolicLink:()=>Boolean(options.symlink&&p===target||options.rootSymlink&&p===root),dev:options.device&&p===target?2:1,mtimeMs:options.race&&p===target&&++targetReads>=3?2:1}},
    async realpath(p){return options.escape&&p===target||options.rootEscape&&p===root?'/protected':p},
    async readFile(p){assert.equal(p,'/proc/self/mountinfo');return options.mount?'1 0 1:1 / /mnt/sub rw - ext4 /dev/sda6 rw':''},
    async *opendir(p){accessed.push(p);if(options.file&&p===target)yield {name:'version'}},
  }}
}
const parts=['stub','stub','private-profile-photos',object]
test('physical verifier checks only owned key ancestry and version directory; missing or empty bytes pass',async()=>{
  for(const options of [{absent:true},{}]){const f=filesystem(options);assert.equal(await inspectOwnedObject(f.fs,parts),true);assert.equal(f.accessed.some(x=>x.includes('unrelated')),false)}
})
test('remaining file bytes, inaccessible storage, bind mounts and symlink redirects fail closed',async()=>{
  assert.equal(await inspectOwnedObject(filesystem({file:true}).fs,parts),false)
  for(const options of [{denied:true},{symlink:true},{escape:true},{device:true},{mount:true},{rootFile:true},{rootSymlink:true},{rootEscape:true},{race:true}])await assert.rejects(inspectOwnedObject(filesystem(options).fs,parts))
})
test('serialized owned-object probe executes only under the fixed /mnt root and proves exact-key absence with fakes',async()=>{
  const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor
  const source=physicalProbeSource(object,'stub','stub')
  assert.ok(!source.includes('/var/lib/storage'))
  const execute=new AsyncFunction('fs','process',source.slice(source.indexOf('\n')+1))
  for(const [options,absent] of [[{absent:true},true],[{},true],[{file:true},false]]){
    const f=filesystem(options);let output
    await execute(f.fs,{stdout:{write:v=>{output=JSON.parse(v)}}})
    assert.deepEqual(output,{absent})
    assert.ok(f.accessed.every(p=>p==='/mnt'||parts.some((_v,i)=>p==='/mnt/'+parts.slice(0,i+1).join('/'))||p==='/mnt/'+parts.join('/')+'/version'))
  }
})
test('probe accepts only exact generated object keys and safe tenant path components',()=>{
  assert.match(physicalProbeSource(object,'stub','stub'),/65534|inspectOwnedObject/)
  for(const args of [['../protected','stub','stub'],[object,'../windows','stub'],[object,'stub','x/y']])assert.throws(()=>physicalProbeSource(...args))
})
const migration=await readFile(new URL('../supabase/pending-migrations/20261022010000_account_privacy.sql',import.meta.url),'utf8')
test('additive SQL preserves closed lifecycle, immutable evidence and narrowly granted capabilities',()=>{
  assert.match(migration,/private\.lifecycle_gate\(\)/)
  assert.match(migration,/Recent password authentication required/)
  assert.match(migration,/matching_shadow_scopes where u=any\(fixture_users\)/)
  assert.match(migration,/state in\('pending','cleanup','aborting'\)/)
  assert.match(migration,/deleting_at=excluded.deleting_at,safety_excluded=true/)
  assert.match(migration,/approved=false,revision=revision\+1/)
  assert.match(migration,/auth\.sessions/);assert.match(migration,/auth\.refresh_tokens/)
  assert.match(migration,/from public,anon,authenticated,service_role/)
  assert.doesNotMatch(migration,/disable trigger|truncate |beta_initialize_clean\(|production_enabled\s*=\s*true/i)
  assert.doesNotMatch(migration,/delete from private\.(messages|safety_|matching_input)/i)
})
test('metadata is removed only after every ledger key and Auth/session erasure are checked',()=>{
  const finish=migration.slice(migration.indexOf('create function private.privacy_finish_operational'))
  assert.ok(finish.indexOf('verified_at is null')<finish.indexOf('delete from private.photo_assets'))
  assert.ok(finish.indexOf('auth.sessions')<finish.indexOf('delete from public.profiles'))
  assert.match(finish,/'retention_review'/);assert.match(finish,/'erasure_complete',false/)
  assert.match(finish,/set reauthentication_token='',reauthentication_sent_at=null\s+where id=u and deleted_at is not null/)
})
test('new deletion requires a current owned Auth session in addition to fresh signed password AMR',()=>{
  const body=migration.slice(migration.indexOf('create function public.request_my_account_deletion'),migration.indexOf('create function public.get_account_deletion_status'))
  assert.match(body,/sid text:=auth\.jwt\(\)->>'session_id'/)
  assert.match(body,/from auth\.sessions where id=sid::uuid and user_id=u/)
  assert.match(body,/not_after is null or not_after>clock_timestamp\(\)\) for share/)
  assert.match(body,/if not found then raise exception using errcode='42501'/)
  assert.ok(body.indexOf('from auth.sessions')<body.indexOf('insert into private.account_deletions'))
  assert.ok(body.indexOf("a->>'method'='password'")<body.indexOf('insert into private.account_deletions'))
})
test('migration bounds lock waits and DDL time and remains an atomic forward-only change',()=>{
  assert.match(migration,/^begin;$/m);assert.match(migration,/commit;\s*$/)
  assert.match(migration,/set local lock_timeout='5s'/)
  assert.match(migration,/set local statement_timeout='60s'/)
  assert.match(migration,/set local idle_in_transaction_session_timeout='30s'/)
  assert.match(migration,/notify pgrst,'reload schema';\s*commit;/)
  assert.doesNotMatch(migration,/drop (table|policy|role)|disable trigger|truncate|update (auth\.users|public\.profiles) set[^;]+;\s*commit/is)
})
test('operational erasure rejects unjournaled photo assets and renewed pending work',()=>{
  const finish=migration.slice(migration.indexOf('create function private.privacy_finish_operational'))
  assert.match(finish,/from private\.photo_assets a where a\.user_id=u and not exists/)
  assert.match(finish,/k\.request_id=p_request and k\.object_key=a\.object_key/)
  assert.match(finish,/from private\.photo_operations where user_id=u and state in\('pending','cleanup','aborting'\)/)
  assert.ok(finish.indexOf('from private.photo_operations')<finish.indexOf('delete from private.photo_assets'))
})
test('all migration routines have closed definer search paths and installation has no account-data DML',()=>{
  const functions=[...migration.matchAll(/create(?: or replace)? function ([a-z_.]+)\([^)]*\) returns ([\s\S]*?)\$\$([\s\S]*?)\$\$;/g)]
  assert.equal(functions.length,11)
  for(const [,name,header,body] of functions){
    assert.match(header,/security definer/,name);assert.match(header,/set search_path=''/,name)
    assert.doesNotMatch(body,/\bexecute\s+/i,name)
  }
  const top=migration.replace(/\$\$[\s\S]*?\$\$/g,'$$body$$').replace(/--[^\n]*/g,'')
  assert.doesNotMatch(top,/(?:^|;)\s*(insert|update|delete|truncate|drop)\b/im)
  assert.equal([...top.matchAll(/create trigger /g)].length,6)
  assert.equal([...top.matchAll(/create policy /g)].length,3)
})
test('owner installation instructions pin the corrected bytes and parse without executing SQL',async()=>{
  const document=await readFile(new URL('../docs/beyuno-privacy-migration-review.md',import.meta.url),'utf8')
  assert.ok(document.includes(createHash('sha256').update(migration).digest('hex')))
  const blocks=document.split("node --input-type=module <<'NODE'\n").slice(1).map(part=>part.split('\nNODE')[0])
  assert.equal(blocks.length,2)
  for(const input of blocks){const parsed=spawnSync(process.execPath,['--check','--input-type=module'],{input,encoding:'utf8'});assert.equal(parsed.status,0,parsed.stderr)}
  const [block,verification]=blocks
  assert.match(block,/inspectFresh\(\)/);assert.match(block,/assertReceipts\(docker.identity\)/)
  assert.match(block,/INSERT INTO supabase_migrations.schema_migrations/)
  assert.match(block,/privacy_install_existing_data_changed/)
  assert.match(verification,/BEGIN READ ONLY;/);assert.match(verification,/ROLLBACK;/)
  assert.match(verification,/migrationLedgerSql\(before.migrations\)/)
  assert.match(verification,/before.docker.psqlCommand\('beyuno_privacy_migration_verify'\)/)
  assert.match(verification,/application_name='beyuno_privacy_migration_install'/)
  assert.match(verification,/assert.deepEqual\(after.docker.identity,before.docker.identity\)/)
  assert.doesNotMatch(verification,/\b(?:INSERT INTO|DELETE FROM|UPDATE (?:private|public|auth|storage)\.|CREATE (?:FUNCTION|TABLE)|DROP|TRUNCATE)\b/)
  assert.doesNotMatch(verification,/SELECT\s+private\.\w+\(/i)
})

// Evaluate only the reviewed one-off JS, with every I/O dependency replaced.
// The SQL input is captured as text; no subprocess, Docker or SQL is dispatched.
async function documentedInstaller({result={},tty=true,source=migration,runtimeFailure=false,receiptFailure=false}={}) {
  const document=await readFile(new URL('../docs/beyuno-privacy-migration-review.md',import.meta.url),'utf8')
  const block=document.split("node --input-type=module <<'NODE'\n")[1].split('\nNODE')[0]
  const program=block.replace(/^import[^\n]*\n/gm,'')
  const calls=[],logs=[],errors=[],fakeProcess={platform:'linux',getuid:()=>1000,cwd:()=>'/home/developer/Projects/beyuno',stderr:{isTTY:tty},env:{},exitCode:0}
  const pins=JSON.parse(await readFile(new URL('../scripts/linux-fresh/migrations.json',import.meta.url),'utf8'))
  const context={assert,createHash,ROOT:'/home/developer/Projects/beyuno',process:fakeProcess,
    q:value=>"'"+String(value).replaceAll("'","''")+"'",
    readFileSync:path=>{assert.equal(path,'supabase/pending-migrations/20261022010000_account_privacy.sql');return source},
    rejectOverrides:env=>assert.equal(env,fakeProcess.env),
    inspectFresh:async()=>{
      if(runtimeFailure)throw Error('PRIVATE_RUNTIME_DETAILS')
      return {migrations:Object.keys(pins).map(name=>({name})),docker:{identity:{project:'fake'},psqlCommand:name=>{assert.equal(name,'beyuno_privacy_migration_install');return {file:'/FAKE/docker',args:['fake-verified-container'],cwd:'/FAKE',env:{PATH:'/FAKE'}}}}}
    },
    assertReceipts:()=>{if(receiptFailure)throw Error('PRIVATE_RECEIPT_DETAILS')},
    spawnSync:(file,args,options)=>{
      assert.equal(file,'/FAKE/docker');assert.ok(args.includes('fake-verified-container'));assert.deepEqual(Array.from(args.slice(-2)),['-v','VERBOSITY=verbose'])
      calls.push({args:Array.from(args),input:options.input,timeout:options.timeout})
      return {status:0,signal:null,stdout:'\nprivacy_migration_install_verified\n',stderr:'',...result}
    },console:{log:x=>logs.push(x),error:x=>errors.push(x)},
  }
  await runInNewContext('(async()=>{'+program+'})()',context,{timeout:1000})
  return {calls,logs,errors,exitCode:fakeProcess.exitCode}
}
test('documented installer preserves exact candidate bytes through SQL composition and ledger quoting',async()=>{
  const result=await documentedInstaller()
  assert.equal(result.exitCode,0);assert.equal(result.errors.length,0);assert.equal(result.calls.length,1)
  const {input,timeout}=result.calls[0],quoted="'"+migration.replaceAll("'","''")+"'",array='ARRAY['+quoted+']::text[]'
  assert.equal(timeout,120000);assert.equal(input.split(array).length,2)
  // Decode only this known SQL string literal, without interpreting any SQL.
  const start=input.indexOf('ARRAY[')+6;assert.equal(input[start],"'")
  let decoded='',i=start+1
  for(;i<input.length;i++){
    if(input[i]!=="'"){decoded+=input[i];continue}
    if(input[i+1]==="'"){decoded+="'";i++;continue}
    break
  }
  assert.equal(input.slice(i+1,i+12),']::text[]);')
  assert.equal(decoded,migration)
  assert.equal(createHash('sha256').update(decoded).digest('hex'),'0f649c0411dbffe457b973e7c3dfa2d1172e8588fe924b3402b89eae4bb81c56')
  const outer=input.replace(array,'ARRAY[FIXTURE_SOURCE]::text[]')
  assert.equal([...outer.matchAll(/^commit;$/gm)].length,1)
  assert.match(outer,/commit;\nselect 'privacy_migration_install_verified';\n$/)
  // Reproduce the original JS defect without SQL execution: dollar quoting and
  // regex end anchors in the ledger source are replacement-string patterns.
  const replacement='\n'+array+'\ncommit;\n'
  assert.ok(replacement.includes('$$'));assert.ok(replacement.includes("$'"))
  assert.notEqual(migration.replace(/\ncommit;\s*$/,replacement),migration.replace(/\ncommit;\s*$/,()=>replacement))
  assert.deepEqual(JSON.parse(result.logs[0]),{code:'PRIVACY_MIGRATION_INSTALLED',ledger:52,existingData:'unchanged',deletionRequests:0})
})
test('documented installer reports sanitized pre-dispatch stages without invoking its fake child',async()=>{
  for(const [options,stage] of [[{tty:false},'preconditions'],[{source:'changed'},'source_identity'],[{runtimeFailure:true},'runtime_identity'],[{receiptFailure:true},'runtime_receipts']]){
    const result=await documentedInstaller(options),report=JSON.parse(result.errors[0])
    assert.equal(result.calls.length,0);assert.equal(result.exitCode,1);assert.equal(report.stage,stage)
    assert.equal(report.sql_dispatch,'not_reached');assert.equal(report.failure,'CHECK_REJECTED');assert.equal(report.sqlstate,null)
    assert.doesNotMatch(result.errors.join(''),/PRIVATE_|changed/)
  }
})
test('documented installer never treats SQL errors, timeouts, signals or missing acknowledgment as rollback proof',async()=>{
  const secret='PRIVATE_PASSWORD_TOKEN_PERSONAL_DATA_SQL'
  for(const [child,failure,sqlstate] of [
    [{error:{code:'ETIMEDOUT',message:secret},status:null,signal:'SIGTERM',stderr:secret},'CHILD_TIMEOUT',null],
    [{error:{code:'EACCES',message:secret},status:null,stderr:secret},'CHILD_LAUNCH_FAILED',null],
    [{status:null,signal:'SIGINT',stderr:secret},'CHILD_INTERRUPTED',null],
    [{status:3,stdout:secret,stderr:'ERROR:  42601: '+secret},'COMMAND_OR_SQL_FAILED','42601'],
    [{status:3,stdout:secret,stderr:'ERROR:  42501: '+secret},'COMMAND_OR_SQL_FAILED','42501'],
    [{stdout:secret},'COMMIT_ACKNOWLEDGMENT_MISSING',null],
    [{stdout:'prefixprivacy_migration_install_verified'},'COMMIT_ACKNOWLEDGMENT_MISSING',null],
  ]){
    const result=await documentedInstaller({result:child}),report=JSON.parse(result.errors[0])
    assert.equal(result.calls.length,1);assert.equal(result.exitCode,1);assert.equal(result.logs.length,0)
    assert.equal(report.failure,failure);assert.equal(report.sqlstate,sqlstate);assert.equal(report.sql_dispatch,'attempted')
    assert.equal(report.action,'stop_preserve_evidence_and_obtain_read_only_verification')
    assert.doesNotMatch(result.errors.join(''),/PRIVATE_PASSWORD|TOKEN_PERSONAL|ERROR:|SIGINT|EACCES/)
  }
})

const require=createRequire(import.meta.url)
const componentCode=ts.transpileModule(await readFile(new URL('../src/privacy/PrivacyControls.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText
const privacyUi={}
for(const name of ['Button','Field','Surface']) {
 const exports={}
 const code=ts.transpileModule(await readFile(new URL('../src/components/ui/'+name+'.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText
 runInNewContext(code,{exports,require:n=>n==='react'?{useId:()=> 'privacy-test-field'}:require(n)})
 privacyUi[name]=exports[name]
}
function controls(options={}) {
  const states=[],refs=[],calls=[];let i=0,j=0
  const auth={user:options.googleOnly?{...identity,identities:[{provider:'google'}]}:identity}
  const service={async requestDeletionWithGoogle(...args){calls.push(['google_request',...args]);return {state:'queued'}},async requestDeletion(...args){calls.push(['request',...args]);if(options.fail)throw Error('PRIVATE');return {state:'queued'}},async exportData(){calls.push(['export']);return personal()}}
  const mocks={
    react:{useState(initial){const n=i++;if(!(n in states))states[n]=initial;return [states[n],v=>states[n]=v]},useRef(initial){return refs[j++]??=( {current:initial} )},useEffect(f){f()}},
    '../components/ui/Button':{Button:privacyUi.Button},'../components/ui/Field':{Field:privacyUi.Field},'../components/ui/Surface':{Surface:privacyUi.Surface},'../styles/account-design.css':{},
    'react-router-dom':{Link:'a'},'../auth/useAuth':{useAuth:()=>auth},'../lib/supabase':{supabase:{auth:{getSession:async()=>({data:{session:options.otherSession?{user:{id:other}}:null}})}}},
    './google-reauth':{hasReturnedGoogleReauth:()=>options.googleReturned===true,async googleDeletionSession(){calls.push(['google_verified']);return {}},async beginGoogleDeletionReauthentication(){calls.push(['google_start'])},googleReauthContext:()=>({})},
    './privacy-service':{createPrivacyService:()=>service},'./privacy-receipt':{prepareDeletionReceipt(){calls.push(['receipt']);if(options.storageFail)throw Error('denied');return 'a'.repeat(64)}},
  }
  const exports={}
  runInNewContext(componentCode,{exports,require:n=>mocks[n]??require(n),window:{location:{assign:p=>calls.push(['navigate',p])}},Blob,URL:{createObjectURL:()=>{calls.push(['blob']);return 'blob:synthetic'},revokeObjectURL(){}},document:{createElement:()=>({click(){calls.push(['download'])}})},setTimeout:f=>f()})
  function render(){i=0;j=0;return exports.PrivacyControls()}
  function find(tree,predicate){if(!tree||typeof tree!=='object')return;if(Object.values(privacyUi).includes(tree.type))return find(tree.type(tree.props),predicate);if(predicate(tree))return tree;for(const c of [tree.props?.children].flat(Infinity)){const v=find(c,predicate);if(v)return v}}
  const button=()=>find(render(),n=>n.type==='button'&&n.props.children==='Request account deletion')
  function change(type,value){find(render(),n=>n.type==='input'&&(type==='confirmation'?!n.props.type:n.props.type===type)).props.onChange({target:type==='checkbox'?{checked:value}:{value}})}
  return {render,calls,change,button,googleButton:()=>find(render(),n=>n.type==='button'&&n.props.children==='Confirm with Google')}
}
const tick=()=>new Promise(r=>setImmediate(r))
test('Settings deletion requires password, exact text and deliberate checkbox; receipt precedes mutation',async()=>{
  const c=controls();assert.equal(c.button().props.disabled,true)
  c.change('password','test-password');c.change('confirmation','delete');c.change('checkbox',true);assert.equal(c.button().props.disabled,true)
  c.change('confirmation','DELETE');assert.equal(c.button().props.disabled,false)
  c.button().props.onClick();await tick()
  assert.deepEqual(c.calls.map(x=>x[0]),['receipt','request','navigate'])
  assert.equal(c.calls.at(-1)[1],'/account-deletion')
})
test('failed dispatch stays pending without navigation, clears password and sanitizes error',async()=>{
  const c=controls({fail:true});c.change('password','test-password');c.change('confirmation','DELETE');c.change('checkbox',true)
  c.button().props.onClick();await tick()
  assert.equal(c.calls.some(x=>x[0]==='navigate'),false)
  assert.doesNotMatch(JSON.stringify(c.render()),/PRIVATE|test-password/)
  assert.match(JSON.stringify(c.render()),/Deletion is not confirmed as complete/)
})
test('unavailable receipt persistence prevents any deletion submission',async()=>{
  const c=controls({storageFail:true});c.change('password','test-password');c.change('confirmation','DELETE');c.change('checkbox',true)
  c.button().props.onClick();await tick();assert.deepEqual(c.calls.map(x=>x[0]),['receipt'])
})
test('accepted self logout still reaches status while another current identity is not redirected',async()=>{
  const c=controls({otherSession:true});c.change('password','test-password');c.change('confirmation','DELETE');c.change('checkbox',true)
  c.button().props.onClick();await tick();assert.equal(c.calls.some(x=>x[0]==='navigate'),false)
})

test('Google-only deletion UI requires reauthentication and never asks for a nonexistent password',async()=>{
 const c=controls({googleOnly:true});assert.equal(c.button().props.disabled,true);assert.ok(!JSON.stringify(c.render()).includes('Current password'));c.googleButton().props.onClick();await tick();assert.deepEqual(c.calls.map(v=>v[0]),['google_start']);assert.equal(c.button().props.disabled,true)
})
test('Google return never auto-submits deletion; explicit DELETE and checkbox still required',async()=>{
 const c=controls({googleOnly:true,googleReturned:true});c.render();await tick();assert.ok(!c.calls.some(v=>v[0]==='google_request'));assert.equal(c.button().props.disabled,true);c.change('confirmation','DELETE');c.change('checkbox',true);await tick();assert.equal(c.button().props.disabled,false);c.button().props.onClick();await tick();assert.equal(c.calls.filter(v=>v[0]==='google_request').length,1);assert.ok(!c.calls.some(v=>v[0]==='request'))
})
