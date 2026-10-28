// Fakes only: never launch a service/browser, inspect live Docker, or dispatch SQL.
import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {readFile} from 'node:fs/promises'
import {legacyPhotoTarget,linuxPhotoTarget,parsePhotoCommand,validatePhotoTarget,rejectPhotoOverrides} from '../scripts/private-photo/targets.mjs'
import {localConfig,authVerifier} from '../scripts/private-photo/service.mjs'
import {createPrivateStorage} from '../scripts/private-photo/storage.mjs'
import {createPhotoDatabase} from '../scripts/private-photo/database.mjs'
import {createLinuxPhotoBackend} from '../scripts/private-photo/linux-runtime.mjs'
import {STATE,STAGE,SOCKET,PROJECT,controlledEnvironment} from '../scripts/linux-fresh/policy.mjs'
import {freshConfig} from '../scripts/linux-fresh/project.mjs'
import {loadTs} from './load-ts.mjs'
const {allowsDevelopmentSignup}=await loadTs('../src/lib/signup.ts')
const publicKey='sb_publishable_synthetic_only'
const config=target=>({VITE_SUPABASE_URL:target.api,VITE_SUPABASE_PUBLISHABLE_KEY:publicKey})

test('explicit photo commands keep legacy defaults and require a separate Linux choice',()=>{
  assert.equal(parsePhotoCommand(['--local-photo-processing']),legacyPhotoTarget)
  assert.equal(parsePhotoCommand(['--fresh-synthetic-linux-photo-processing']),linuxPhotoTarget)
  assert.equal(parsePhotoCommand(['--continued-linux-photo-processing']),linuxPhotoTarget)
  for(const args of [[],['--local-photo-processing','linux'],['--fresh-synthetic-linux-photo-processing','--url','http://127.0.0.1:56321'],['--project',PROJECT]])assert.throws(()=>parsePhotoCommand(args))
  for(const target of [undefined,{}, {...linuxPhotoTarget}, {project:PROJECT,api:'https://remote.invalid'}])assert.throws(()=>validatePhotoTarget(target))
})
test('signup and photo targets agree; production signup is disabled for both',()=>{
  for(const target of [legacyPhotoTarget,linuxPhotoTarget]) {
    assert.equal(allowsDevelopmentSignup(target.api),true)
    assert.equal(allowsDevelopmentSignup(target.api,false),false)
    assert.deepEqual(localConfig(config(target),target),{key:publicKey})
  }
  assert.deepEqual(localConfig(config(legacyPhotoTarget)),{key:publicKey})
  assert.throws(()=>localConfig(config(linuxPhotoTarget)))
  assert.throws(()=>localConfig(config(legacyPhotoTarget),linuxPhotoTarget))
  for(const url of ['http://localhost:56321','http://127.0.0.1:56320','http://127.0.0.1:56321/','http://127.0.0.1:56321@remote.invalid','http://127.0.0.1:56321/?remote=1','https://example.supabase.co'])assert.throws(()=>localConfig({...config(linuxPhotoTarget),VITE_SUPABASE_URL:url},linuxPhotoTarget))
})
test('ambient and dotenv backend/loader/proxy overrides fail closed without leaking values',()=>{
  for(const name of ['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_CONFIG','DOCKER_API_VERSION','SUPABASE_PROJECT_ID','SUPABASE_WORKDIR','SUPABASE_EXPERIMENTAL_STACK','CONTAINERD_ADDRESS','NODE_OPTIONS','LD_PRELOAD','LD_LIBRARY_PATH','PHOTO_API_URL','PHOTO_PORT','VITE_PHOTO_PROXY','VITE_SUPABASE_SERVICE_ROLE_KEY','HTTP_PROXY','http_proxy','HTTPS_PROXY','ALL_PROXY','NO_PROXY','NODE_USE_ENV_PROXY','NODE_EXTRA_CA_CERTS','NODE_TLS_REJECT_UNAUTHORIZED']) {
    for(const value of ['private-sensitive-value','']) {
      assert.throws(()=>rejectPhotoOverrides({[name]:value}),e=>!e.message.includes('private-sensitive-value'))
      assert.throws(()=>localConfig({...config(linuxPhotoTarget),[name]:value},linuxPhotoTarget))
    }
  }
  assert.throws(()=>localConfig({...config(linuxPhotoTarget),NODE_ENV:'production'},linuxPhotoTarget))
  assert.doesNotThrow(()=>rejectPhotoOverrides({PATH:'/untrusted',UNRELATED_SECRET:'not forwarded'}))
})
test('frontend configuration accepts public material only, never service-role or secret keys',()=>{
  const jwt=role=>'eyJhbGciOiJIUzI1NiJ9.'+Buffer.from(JSON.stringify({role})).toString('base64url')+'.synthetic'
  for(const target of [legacyPhotoTarget,linuxPhotoTarget]) {
    assert.equal(localConfig({...config(target),VITE_SUPABASE_PUBLISHABLE_KEY:jwt('anon')},target).key,jwt('anon'))
    for(const key of [jwt('service_role'),jwt('authenticated'),'sb_secret_synthetic','sb_publishable_','sb_publishable_bad\nheader',''])assert.throws(()=>localConfig({...config(target),VITE_SUPABASE_PUBLISHABLE_KEY:key},target))
  }
})
test('Auth verification uses only the explicitly selected local endpoint, with redirects denied',async()=>{
  for(const target of [legacyPhotoTarget,linuxPhotoTarget]) {
    const calls=[],user={id:'00000000-0000-4000-8000-000000000001',role:'authenticated',is_anonymous:false,email_confirmed_at:'synthetic'}
    const verify=authVerifier(publicKey,async(...args)=>{calls.push(args);return {ok:true,json:async()=>user}},target)
    assert.equal(await verify('synthetic-token'),user.id)
    assert.equal(calls[0][0],target.api+'/auth/v1/user');assert.equal(calls[0][1].redirect,'error')
    user.is_anonymous=true;assert.equal(await verify('synthetic-token'),null)
  }
  let url
  await authVerifier(publicKey,async u=>{url=u;return {ok:false}})('synthetic')
  assert.equal(url,legacyPhotoTarget.api+'/auth/v1/user')
})
test('Storage selection preserves private bucket, limits, no-upsert and exact deletion proof',async()=>{
  for(const target of [legacyPhotoTarget,linuxPhotoTarget]) {
    const calls=[],asset='00000000-0000-4000-8000-000000000001.jpg';let removed=false
    const storage=createPrivateStorage('synthetic-server-only',async(url,options)=>{
      calls.push({url,options})
      if(url.includes('/bucket/'))return Response.json({id:'private-profile-photos',public:false,file_size_limit:5_000_000,allowed_mime_types:['image/jpeg']})
      if(options.method==='DELETE'){removed=true;return new Response('[]')}
      if(removed)return new Response('',{status:404})
      return new Response('synthetic',{headers:{'Content-Type':'image/jpeg'}})
    },target)
    await storage.check();await storage.put(asset,Buffer.from('synthetic'));await storage.get(asset);await storage.remove(asset)
    assert.ok(calls.every(c=>c.url.startsWith(target.api+'/storage/v1/')&&c.options.redirect==='error'))
    assert.equal(calls.find(c=>c.options.method==='POST').options.headers['x-upsert'],'false')
    assert.equal(calls.at(-1).url,target.api+'/storage/v1/object/private-profile-photos/'+asset)
    await assert.rejects(storage.get('../other'));await assert.rejects(storage.put('https://remote.invalid',Buffer.alloc(1)))
    const publicBucket=createPrivateStorage('synthetic',async()=>Response.json({id:'private-profile-photos',public:true}),target)
    await assert.rejects(publicBucket.check())
  }
})
test('photo SQL adapter retains its fixed procedure/arity allowlist and backend role',async()=>{
  const queries=[],db=createPhotoDatabase(async sql=>{queries.push(sql);return '{"synthetic":true}'})
  assert.deepEqual(await db('photo_status',"synthetic'identity"),{synthetic:true})
  assert.equal(queries[0],"set local role photo_storage_backend;select private.photo_status('synthetic''identity');")
  for(const name of ['beta_initialize_clean','photo_status;delete from auth.users','constructor','toString'])await assert.rejects(db(name))
  await assert.rejects(db('photo_status'));await assert.rejects(db('photo_recovery_list','unexpected'))
  assert.equal(queries.length,1)
})

function runtimeFixture() {
  const identity={daemonId:'synthetic-reviewed-daemon',containerId:'a'.repeat(64),policyDigest:'b'.repeat(64)},calls=[]
  const records={'smoke.json':{...identity,status:'verified_clean'},'startup.json':{...identity,status:'started'}}
  const storage={Name:'/supabase_storage_'+PROJECT,Id:'c'.repeat(64),Config:{Labels:{'com.supabase.cli.project':PROJECT},Env:['SERVICE_KEY=synthetic-server-only']},State:{Running:true},NetworkSettings:{Networks:{['supabase_network_'+PROJECT]:{}}}}
  const command=()=>({file:'/usr/bin/docker',args:['--config',STATE+'/docker','--host',SOCKET,'exec','-i','-e','PGAPPNAME=beyuno_linux_photo_service',identity.containerId,'psql','-X','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-Atq'],cwd:STAGE,env:controlledEnvironment()})
  let failure=null,stderr='',response='{"synthetic":true}',inspections=0
  const options={platform:'linux',env:{},inspect:async()=>{inspections++;return {docker:{identity,psqlCommand:command}}},readState:name=>records[name]??null,
    inspectContainer:(file,args,opts)=>{calls.push({kind:'inspect',file,args,opts});return JSON.stringify([storage])},
    execute:(file,args,opts,done)=>{
      const stdin=new EventEmitter()
      stdin.end=input=>{calls.push({kind:'sql-fake',file,args,opts,input});queueMicrotask(()=>done(failure,response,stderr))}
      return {stdin,kill:()=>{}}
    }}
  return {options,records,storage,calls,identity,inspections:()=>inspections,fail:(error,privateText='private-sensitive-value')=>{failure=error;stderr=privateText},response:value=>{response=value}}
}
test('Linux adapter preflights before key access and constructs only pinned controlled commands',async()=>{
  const f=runtimeFixture(),backend=await createLinuxPhotoBackend(f.options)
  assert.equal(f.inspections(),1);assert.equal(f.calls.length,1);assert.equal(backend.localStorageKey(),'synthetic-server-only')
  await backend.photoDb('photo_status','synthetic')
  const [inspection,sql]=f.calls
  assert.deepEqual(inspection.args,['--config',STATE+'/docker','--host',SOCKET,'inspect','supabase_storage_'+PROJECT])
  for(const call of f.calls){assert.equal(call.file,'/usr/bin/docker');assert.deepEqual(call.opts.env,controlledEnvironment());assert.equal(call.opts.cwd,STAGE)}
  assert.ok(sql.args.includes(f.identity.containerId));assert.ok(sql.args.includes('PGAPPNAME=beyuno_linux_photo_service'))
  assert.equal(sql.input,"begin;set local lock_timeout='5s';set local statement_timeout='15s';set local role photo_storage_backend;select private.photo_status('synthetic');commit;")
  assert.equal(sql.opts.env.UNRELATED_SECRET,undefined)
})
test('wrong platforms, environment, preflight/approval failures and altered commands never dispatch',async()=>{
  for(const mutate of [f=>f.options.platform='win32',f=>f.options.env={DOCKER_HOST:'tcp://remote:2375'},f=>f.options.inspect=async()=>{throw Error('runtime_approval_rejected')},f=>f.options.inspect=async()=>({docker:{identity:f.identity,psqlCommand:()=>({file:'/bin/sh'})}})]) {
    const f=runtimeFixture();mutate(f);await assert.rejects(createLinuxPhotoBackend(f.options));assert.equal(f.calls.length,0)
  }
})
test('missing or mismatched receipts, pending smoke/recovery and wrong Storage fail before SQL',async()=>{
  for(const mutate of [f=>delete f.records['smoke.json'],f=>f.records['smoke.json'].status='rollback_unconfirmed',f=>f.records['smoke.json'].daemonId='other',f=>f.records['smoke.json'].containerId='d'.repeat(64),f=>f.records['startup.json'].policyDigest='other',f=>f.records['operation.lock']={},f=>f.records['recovery.lock']={},f=>f.storage.Config.Labels['com.supabase.cli.project']='dating-app',f=>f.storage.Config.Env.push('SERVICE_KEY=ambiguous')]) {
    const f=runtimeFixture();mutate(f);await assert.rejects(createLinuxPhotoBackend(f.options));assert.ok(!f.calls.some(c=>c.kind==='sql-fake'))
  }
})
test('new operation interlocks are checked again before each photo database request',async()=>{
  const f=runtimeFixture(),backend=await createLinuxPhotoBackend(f.options)
  f.records['operation.lock']={};await assert.rejects(backend.photoDb('photo_status','synthetic'));assert.equal(f.calls.length,1)
  assert.throws(()=>backend.localStorageKey())
})
test('privacy job lookup is enforced read-only while photo calls and privacy acknowledgments retain their existing transaction mode',async()=>{
  const f=runtimeFixture(),backend=await createLinuxPhotoBackend(f.options)
  await backend.privacyDb('privacy_job','00000000-0000-4000-8000-000000000001')
  await backend.privacyDb('privacy_object_verified','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002.jpg')
  const queries=f.calls.filter(c=>c.kind==='sql-fake')
  assert.match(queries[0].input,/^begin read only;.*set local role account_privacy_backend;select private.privacy_job\(/)
  assert.match(queries[1].input,/^begin;.*select private.privacy_object_verified\(/)
})
test('known SQL authorization/conflict errors expose fixed codes only',async()=>{
  for(const code of ['42501','PT409','22023']) {
    const f=runtimeFixture(),backend=await createLinuxPhotoBackend(f.options)
    f.fail({code:1},`ERROR:  ${code}: private-sensitive-value`)
    await assert.rejects(backend.photoDb('photo_status','synthetic'),e=>e.message==='database_'+code)
  }
})
test('timeouts, spawn failures and invalid responses block further calls without claiming rollback',async()=>{
  for(const fault of ['timeout','spawn','invalid-json','unknown-sql-error']) {
    const f=runtimeFixture(),backend=await createLinuxPhotoBackend(f.options)
    if(fault==='invalid-json')f.response('private-sensitive-value')
    else f.fail(fault==='timeout'?{killed:true,code:null}:fault==='spawn'?{code:'EACCES'}:{code:1})
    await assert.rejects(backend.photoDb('photo_status','synthetic'),e=>e.message==='photo_database_outcome_unconfirmed')
    await assert.rejects(backend.photoDb('photo_status','synthetic'),/photo_database_outcome_unconfirmed/)
    assert.equal(f.calls.filter(c=>c.kind==='sql-fake').length,1)
  }
})
test('existing Auth callbacks support Linux without changing committed Supabase configuration',async()=>{
  const source=await readFile(new URL('../supabase/config.toml',import.meta.url),'utf8'),linux=freshConfig(source)
  for(const config of [source,linux])for(const callback of ['http://localhost:5173/auth/callback','http://localhost:5173/reset-password'])assert.ok(config.includes('"'+callback+'"'))
  assert.ok(linux.includes('project_id = "beyuno-linux-fresh"'));assert.ok(linux.includes('port = 56324'))
  assert.match(linux,/enable_confirmations = true/);assert.match(linux,/\[auth.hook.before_user_created\]\s+enabled = true/)
})

test('continued photo startup requires explicit metadata approval and keeps the original receipt checks',async()=>{
  const absent=runtimeFixture();absent.options.continuedRuntime=true
  await assert.rejects(createLinuxPhotoBackend(absent.options));assert.equal(absent.calls.length,0)
  const f=runtimeFixture();f.options.continuedRuntime=true;f.identity.continuityDigest='c'.repeat(64)
  const original=f.options.inspect
  f.options.inspect=async options=>{assert.deepEqual(options,{continuedRuntime:true});return original()}
  const backend=await createLinuxPhotoBackend(f.options)
  assert.equal(backend.localStorageKey(),'synthetic-server-only')
  f.records['smoke.json'].status='rollback_unconfirmed'
  await assert.rejects(backend.photoDb('photo_status','synthetic'))
  assert.ok(!f.calls.some(c=>c.kind==='sql-fake'))
})
