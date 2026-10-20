// No Docker/Supabase command or database connection is made by this inventory.
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm,mkdir,symlink,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {EventEmitter} from 'node:events'
import {ROOT,STAGE,CLI,PROJECT,SOCKET,VERSION,sha,rejectOverrides,controlledEnvironment,startCommand,validateStartCommand,validatePolicy} from '../scripts/linux-fresh/policy.mjs'
import {parseMounts,coveringMount,validateMount,validateStorage,canonicalPath,validateService} from '../scripts/linux-fresh/provenance.mjs'
import {preflight,assertNoResources,assertPortsUnused,validateContextConfig,launch,verifySocketAccess,saveAudit,startupMain,readCliVersion} from '../scripts/linux-fresh/startup.mjs'
import {createDiagnostics,formatFailure} from '../scripts/linux-fresh/diagnostics.mjs'
import {assertInputInventory,inspectProjectTree,verifiedInputs,verifiedMigrations} from '../scripts/linux-fresh/project.mjs'
import {guardedSmoke,readRecord,verifyRecovery} from '../scripts/linux-fresh/state.mjs'
import {runChild} from '../scripts/linux-fresh/process.mjs'
import {rejectCredentialLocation} from '../scripts/local-credentials.mjs'
import {recoverySql} from '../scripts/linux-fresh/checks.mjs'
const mountinfo='1 0 8:1 / / rw,relatime - ext4 /dev/root rw\n2 1 8:2 / /home rw,relatime - ext4 /dev/home rw\n'
// Fake-only reproduction of the observed native Arch layout; no live mounts required.
const archMountinfo='40 1 8:5 / / rw,relatime - ext4 /dev/sda5 rw\n51 40 0:28 / /run rw,nosuid,nodev - tmpfs tmpfs rw,mode=755\n65 40 8:6 / /home rw,relatime - ext4 /dev/sda6 rw\n'
const dockerConfig='{"data-root":"/home/docker-data"}\n',containerdConfig='version = 2\nroot = "/home/containerd-data"\n'
function policy(){return {schema:1,daemonId:'reviewed-native-daemon',cliSha256:'a'.repeat(64),dockerConfigSha256:sha(dockerConfig),containerdConfigSha256:sha(containerdConfig),mounts:Object.fromEntries([ROOT,'/home/docker-data','/home/containerd-data'].map(p=>[p,parseMounts(mountinfo)[1]]))}}
function facts(){return {repo:ROOT,mountinfo,dockerConfig,containerdConfig,info:{ID:policy().daemonId,OSType:'linux',DockerRootDir:'/home/docker-data',OperatingSystem:'Arch Linux'},services:{docker:{pid:100,uid:0,argv:['/usr/bin/dockerd','-H','fd://','--containerd=/run/containerd/containerd.sock']},containerd:{pid:101,uid:0,argv:['/usr/bin/containerd']}}}}
function gate(overrides={}) {
 const p=policy()
 return {env:{},platform:'linux',repo:ROOT,loadPolicy:()=>p,verifyInputs:async()=>{},inspectPlatform:()=>({info:facts().info,readInventory:()=>({containers:[],volumes:[],networks:[]})}),readState:()=>null,cliHash:()=>p.cliSha256,cliVersion:()=>'2.121.0',...overrides}
}
async function temporary(fn){const dir=await mkdtemp(join(tmpdir(),'beyuno-startup-test-'));try{return await fn(dir)}finally{await rm(dir,{recursive:true,force:true})}}
test('ambient Docker, Supabase, backend, loader and image overrides stop before any inspection',async()=>{
 for(const key of ['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_CONFIG','DOCKER_TLS_VERIFY','DOCKER_API_VERSION','SUPABASE_PROJECT_ID','SUPABASE_EXPERIMENTAL_STACK','SUPABASE_WORKDIR','SUPABASE_DB_PORT','SUPABASE_INTERNAL_IMAGE_REGISTRY','CONTAINERD_ADDRESS','NODE_OPTIONS','LD_PRELOAD','OPENAI_API_KEY']) {
  let touched=false
  await assert.rejects(preflight(gate({env:{[key]:'unexpected'},loadPolicy:()=>{touched=true;return policy()}})),/ambient_runtime_override_rejected/)
  assert.equal(touched,false)
 }
 rejectOverrides({PATH:'/untrusted',UNRELATED_SECRET:'must not enter child'})
 const env=controlledEnvironment();assert.equal(env.UNRELATED_SECRET,undefined);assert.equal(env.DOCKER_HOST,SOCKET);assert.equal(env.SUPABASE_PROJECT_ID,PROJECT);assert.equal(env.SUPABASE_EXPERIMENTAL_STACK,'0')
})
test('only the exact reviewed startup binary, backend, workdir and command can run',()=>{
 const c=startCommand();validateStartCommand(c);assert.equal(c.file,CLI);assert.equal(c.cwd,STAGE);assert.ok(!c.args.includes('--yes'))
 for(const mutate of [c=>c.env.SUPABASE_PROJECT_ID='dating-app',c=>c.env.SUPABASE_EXPERIMENTAL_STACK='1',c=>c.env.DOCKER_HOST='tcp://remote:2375',c=>c.file='/usr/bin/supabase',c=>c.cwd=ROOT,c=>c.args.push('--ignore-health-check')]){const v=startCommand();mutate(v);assert.throws(()=>validateStartCommand(v))}
})
test('only the native default context is accepted independently of inherited HOME',()=>{
 validateContextConfig({});validateContextConfig({currentContext:'default'})
 for(const config of [null,[],{currentContext:'desktop-linux'},{currentContext:'remote'},{currentContext:5}])assert.throws(()=>validateContextConfig(config))
})
test('preflight pins CLI version/hash, source repository, policy and daemon identity',async()=>{
 await preflight(gate())
 for(const change of [{platform:'win32'},{repo:'/other'},{cliVersion:()=>'latest'},{cliHash:()=>'b'.repeat(64)},{loadPolicy:()=>({...policy(),daemonId:''})},{loadPolicy:()=>({...policy(),backend:'native'})},{inspectPlatform:()=>({info:{ID:'other'},readInventory:()=>({containers:[],volumes:[],networks:[]})})}])await assert.rejects(preflight(gate(change)))
 validatePolicy(policy())
})
test('existing, stopped, legacy, mislabeled and ambiguous project resources are rejected',()=>{
 const empty=()=>({containers:[],volumes:[],networks:[]});assertNoResources(empty())
 for(const kind of ['containers','volumes','networks'])for(const name of ['supabase_db_'+PROJECT,'supabase_storage_dating-app']) {
  const r=empty();r[kind]=[kind==='containers'?{Names:['/'+name],Labels:{}}:{Name:name,Labels:{}}];assert.throws(()=>assertNoResources(r))
 }
 for(const item of [{Names:['/unrelated'],Labels:{'com.supabase.cli.project':PROJECT}},{Names:[],Labels:{}},{Names:['/unknown']},{Names:['/unknown'],Labels:{'com.supabase.cli.project':null}}]){const r=empty();r.containers=[item];assert.throws(()=>assertNoResources(r))}
 assert.throws(()=>assertNoResources({...empty(),volumes:null}))
})
test('past startup attempts and pending rollback interlocks block a new startup',async()=>{
 for(const name of ['startup.json','operation.lock','smoke.json'])await assert.rejects(preflight(gate({readState:n=>n===name?{status:'unconfirmed'}:null})))
})
test('native daemon, root service arguments, storage configuration and mount identities are all required',()=>{
 validateStorage(facts(),policy())
 for(const mutate of [f=>f.info.ID='other',f=>f.info.DockerRootDir='/var/lib/docker',f=>f.info.OperatingSystem='Docker Desktop',f=>f.services.docker.uid=1000,f=>f.services.containerd.pid=100,f=>f.services.containerd.argv.push('--root','/mnt/windows'),f=>f.dockerConfig='{}',f=>f.containerdConfig+='imports = ["other.toml"]\n',f=>f.repo='/other']){const f=facts();mutate(f);assert.throws(()=>validateStorage(f,policy()))}
 assert.throws(()=>validateService('docker',{pid:2,uid:0,argv:['/usr/bin/dockerd','-H','tcp://127.0.0.1:2375']}))
})
test('Windows/NTFS, remote filesystems, bind aliases, submounts and changed device IDs fail closed',()=>{
 const expected=parseMounts(mountinfo)[1]
 for(const fs of ['ntfs','ntfs3','fuseblk','9p','cifs','nfs','overlay'])assert.throws(()=>validateMount(ROOT,parseMounts(mountinfo.replace('ext4 /dev/home',fs+' /dev/home')),expected))
 for(const text of [mountinfo.replace('8:2','8:9'),mountinfo.replace('8:2 / /home','8:2 /windows /home'),mountinfo+'3 2 8:2 / /alias rw - ext4 /dev/home rw\n',mountinfo+`3 2 8:3 / ${ROOT}/.local rw - ext4 /dev/bind rw\n`])assert.throws(()=>validateMount(ROOT,parseMounts(text),expected,{subtree:true}))
})
test('native Arch root, run and home mounts cover the real failing system paths',()=>{
 const mounts=parseMounts(archMountinfo)
 const paths=[
  ['/','/'],['/etc/docker/daemon.json','/'],['/etc/containerd/config.toml','/'],
  ['/usr/bin/docker','/'],['/usr/bin/systemctl','/'],['/run/docker.sock','/run'],
  [ROOT,'/home'],['/home/docker-data','/home'],['/home/containerd-data','/home'],
 ]
 for(const ordered of [mounts,[...mounts].reverse()])for(const [path,target] of paths) {
  const expected=mounts.find(m=>m.target===target)
  assert.equal(coveringMount(path,ordered),expected)
  assert.equal(validateMount(path,ordered,expected),expected)
 }
})
test('root containment retains component boundaries and rejects missing absolute coverage',()=>{
 const mounts=parseMounts(archMountinfo+'70 40 8:7 / /etc rw - ext4 /dev/native-extra rw\n')
 assert.equal(coveringMount('/etc/docker/daemon.json',mounts).target,'/etc')
 for(const path of ['/etcetera/config','/runaway/socket','/home-other/file'])assert.equal(coveringMount(path,mounts).target,'/')
 assert.throws(()=>coveringMount('relative/file',mounts),/ambiguous_mount_identity/)
 assert.throws(()=>coveringMount('/etc/docker/daemon.json',mounts.filter(m=>m.target==='/run')),/ambiguous_mount_identity/)
})
test('stacked or competing mounts at the most specific target remain ambiguous',()=>{
 const stacks=[
  ['/etc/docker/daemon.json','71 40 8:7 / / rw - ext4 /dev/stacked-root rw\n'],
  [ROOT,'72 65 8:8 / /home rw - ext4 /dev/stacked-home rw\n'],
  ['/run/docker.sock','73 51 0:30 / /run rw - tmpfs tmpfs rw\n'],
 ]
 for(const [path,extra] of stacks) {
  const mounts=parseMounts(archMountinfo+extra)
  for(const ordered of [mounts,[...mounts].reverse()]) {
   assert.throws(()=>coveringMount(path,ordered),/ambiguous_mount_identity/)
   assert.throws(()=>validateMount(path,ordered,mounts[0]),/ambiguous_mount_identity/)
  }
 }
})
test('unsupported root filesystems are rejected even above a native run or home mount',()=>{
 for(const fs of ['ntfs','ntfs3','fuseblk','9p','cifs','nfs','overlay']) {
  const mounts=parseMounts(archMountinfo.replace('ext4 /dev/sda5',fs+' /dev/sda5'))
  for(const [path,target] of [['/etc/docker/daemon.json','/'],['/run/docker.sock','/run'],[ROOT,'/home']]) {
   assert.throws(()=>validateMount(path,mounts,mounts.find(m=>m.target===target)),/native_linux_filesystem_required/)
  }
 }
})
test('root bind mounts, unsafe file binds and duplicate-device aliases remain rejected',()=>{
 const unsafe=[
  archMountinfo.replace('8:5 / /','8:5 /protected /'),
  archMountinfo.replace('/ / rw,relatime','/ / rw,bind'),
  archMountinfo.replace('ext4 /dev/sda5 rw','ext4 /dev/sda5 rw,rbind'),
  archMountinfo+'80 40 8:5 / /alias rw - ext4 /dev/sda5 rw\n',
  archMountinfo+'81 40 8:9 /protected/config /etc/docker/daemon.json rw - ext4 /dev/foreign rw\n',
 ]
 for(const text of unsafe) {
  const mounts=parseMounts(text)
  assert.throws(()=>validateMount('/etc/docker/daemon.json',mounts,coveringMount('/etc/docker/daemon.json',mounts)),/bind_mount_rejected|duplicate_mount_alias_rejected/)
 }
})
test('root coverage preserves complete identity pins and nested-storage-mount rejection',()=>{
 const mounts=parseMounts(archMountinfo),expected=mounts.find(m=>m.target==='/home')
 for(const change of [{id:999},{parent:999},{device:'8:9'},{root:'/other'},{target:'/other'},{fs:'xfs'},{source:'/dev/other'},{options:'ro'},{superOptions:'ro'}]) {
  assert.throws(()=>validateMount(ROOT,mounts,{...expected,...change}),/reviewed_mount_identity_changed/)
 }
 const nested=parseMounts(archMountinfo+`90 65 8:9 / ${ROOT}/.local rw - ext4 /dev/foreign rw\n`)
 assert.throws(()=>validateMount(ROOT,nested,expected,{subtree:true}),/nested_mount_rejected/)
})
test('system-path symlink escapes still stop before any filesystem traversal',()=>{
 assert.throws(()=>canonicalPath('/etc/docker/daemon.json',{
  realpath:()=>'/unintended/config',stat:()=>assert.fail('redirected path must not be traversed'),
 }),/symlink_or_canonical_path_escape/)
 assert.throws(()=>canonicalPath('/usr/bin/docker',{
  realpath:path=>path,stat:path=>({isSymbolicLink:()=>path==='/usr'}),
 }),/symlink_component_rejected/)
})
test('symlink escapes are rejected before using a canonical storage path',async()=>temporary(async dir=>{
 await mkdir(join(dir,'native'));await symlink(join(dir,'native'),join(dir,'escape'))
 assert.throws(()=>canonicalPath(join(dir,'escape')),/symlink_or_canonical_path_escape/)
}))
test('the complete startup allowlist rejects every additional CLI-consumed input',()=>{
 const expected=['supabase/config.toml','supabase/seed.sql','supabase/migrations/reviewed.sql']
 const base=['supabase/','supabase/migrations/',...expected];assertInputInventory(base,expected)
 for(const path of ['supabase/roles.sql','supabase/config.json','.env','.env.local','supabase/.env','supabase/functions/','supabase/functions/config.toml','supabase/.temp/rest-version','supabase/migrations/extra.sql','supabase/extra-seed.sql','supabase/.branches/_current_branch','supabase/anything'])assert.throws(()=>assertInputInventory([...base,path],expected))
 assert.throws(()=>assertInputInventory(base.slice(1,-1),expected))
})
test('actual tree inspection refuses links and foreign inputs without calling a CLI',async()=>temporary(async dir=>{
 await mkdir(join(dir,'supabase'));await symlink('/does-not-exist',join(dir,'supabase','roles.sql'))
 await assert.rejects(inspectProjectTree(new URL('file://'+dir+'/')),/owner_staged_input_required/)
}))
test('config, legal seed and all 51 migrations match the committed baseline',async()=>{
 const input=await verifiedInputs();assert.match(input.config.toString(),/project_id = "dating-app"/);assert.equal((await verifiedMigrations()).length,51)
})
test('repository-contained and other Git worktree/bare-repository credentials are refused',async()=>{
 const canonical=async p=>p
 for(const dir of [ROOT,ROOT+'/tmp',ROOT+'/.git'])await assert.rejects(rejectCredentialLocation(dir,{canonical,repo:ROOT,git:()=>assert.fail('must reject before Git')}))
 await assert.rejects(rejectCredentialLocation('/tmp/other-repo',{canonical,repo:ROOT,git:()=>'/tmp/other-repo/.git'}),/git_repository_credentials_forbidden/)
 await assert.rejects(rejectCredentialLocation('/tmp/unverifiable',{canonical,repo:ROOT,git:()=>{throw Error('git unavailable')}}),/unverifiable/)
 await rejectCredentialLocation('/tmp/native',{canonical,repo:ROOT,git:()=>{throw {status:128,stderr:'fatal: not a git repository'}}})
})
test('timeout/interruption/error persist an unconfirmed record and block another mutation',async()=>{
 for(const failure of ['timeout','SIGINT','spawn failure','postcondition'])await temporary(async dir=>{
  let calls=0
  const run=async()=>{calls++;if(failure==='postcondition')return 'no proof';throw Error(failure)}
  await assert.rejects(guardedSmoke(run,{dir,operation:'a'.repeat(32)}))
  assert.equal(readRecord('smoke.json',dir).status,'rollback_unconfirmed')
  await assert.rejects(guardedSmoke(run,{dir}),/rollback_unconfirmed/);assert.equal(calls,1)
 })
})
test('successful rollback proof releases the interlock and preserves an audit record',async()=>temporary(async dir=>{
 await guardedSmoke(async name=>{assert.match(name,/^beyuno_linux_smoke_[a-f0-9]{32}$/);return 'fresh_synthetic_rollback_passed'},{dir})
 assert.equal(readRecord('smoke.json',dir).status,'verified_clean');assert.equal(readRecord('operation.lock',dir),null)
}))
test('only separately verified read-only recovery can release a pending rollback',async()=>temporary(async dir=>{
 const identity={daemonId:'reviewed',containerId:'fixed',policyDigest:'pinned'}
 await assert.rejects(guardedSmoke(async()=>{throw Error('timeout')},{dir,identity}))
 const options={dir,identity,assertLock:()=>{}}
 await assert.rejects(verifyRecovery(async()=>{throw Error('still active')},options))
 assert.equal(readRecord('smoke.json',dir).status,'rollback_unconfirmed')
 await assert.rejects(verifyRecovery(async()=> 'fresh_read_only_clean_passed',{...options,identity:{...identity,containerId:'wrong'}}))
 await verifyRecovery(async name=>{assert.match(recoverySql([],name),/begin read only/);return 'fresh_read_only_clean_passed'},options)
 assert.equal(readRecord('smoke.json',dir).status,'verified_clean');assert.equal(readRecord('operation.lock',dir),null)
}))
function childFake(){const c=new EventEmitter();c.stdout=new EventEmitter();c.stderr=new EventEmitter();c.stdin=new EventEmitter();c.stdin.end=()=>{};c.kill=()=>{c.killed=true};return c}
test('process timeout and abort do not equate Docker client termination with rollback',async()=>{
 const c=childFake();await assert.rejects(runChild(startCommand(),{spawnProcess:()=>c,timeoutMs:5}),/timeout_cleanup_unconfirmed/);assert.equal(c.killed,true)
 const d=childFake(),abort=new AbortController();const pending=runChild(startCommand(),{spawnProcess:()=>d,timeoutMs:1000,signal:abort.signal});abort.abort();await assert.rejects(pending,/interrupted_cleanup_unconfirmed/)
})
test('the launcher executes no Supabase command on a failed gate and records failures conservatively',async()=>temporary(async dir=>{
 let ran=0;await assert.rejects(launch({dir,tty:true,gate:async()=>{throw Error('unsafe')},run:async()=>{ran++}}));assert.equal(ran,0)
 const checked={policy:policy(),policyDigest:'reviewed',command:startCommand()}
 let gates=0
 await assert.rejects(launch({dir,tty:true,gate:async()=>{gates++;return checked},run:async()=>{ran++;throw Error('start timeout')}}))
 assert.equal(gates,2);assert.equal(ran,1);assert.equal(readRecord('startup.json',dir).status,'startup_unconfirmed')
}))
test('a successful mocked launcher uses only the fixed child command after both gates',async()=>temporary(async dir=>{
 const checked={policy:policy(),policyDigest:'reviewed',command:startCommand()};let calls=0
 const result=await launch({dir,tty:true,gate:async()=>checked,run:async cmd=>{calls++;assert.deepEqual(cmd,startCommand());return ''}})
 assert.equal(calls,1);assert.equal(result.database_smoke,'not_run');assert.equal(readRecord('startup.json',dir).status,'started')
}))

test('preflight rejects TCP listeners and published container ports in the fresh inventory',()=>{
 assertPortsUnused(['local_address\n 0: 0100007F:1234 00000000:0000 0A'])
 assert.throws(()=>assertPortsUnused(['local_address\n 0: 0100007F:DC01 00000000:0000 0A']))
 for(const table of ['', 'unknown header', 'local_address\n malformed'])assert.throws(()=>assertPortsUnused([table]))
 assert.throws(()=>assertNoResources({containers:[{Names:['/other'],Labels:{},Ports:{'80/tcp':[{HostPort:'56321'}]}}],volumes:[],networks:[]}))
})

async function rejectedReport(run) {
 let failure
 try{await run()}catch(error){failure=error}
 assert.ok(failure,'fake operation must fail closed')
 return JSON.parse(formatFailure(failure))
}
test('early preflight failures identify the gate and leave later checks unreached',async()=>{
 const cases=[
  ['invocation',{repo:'/unexpected'}],
  ['environment',{env:{DOCKER_HOST:'private-value'}}],
  ['machine_policy',{loadPolicy:()=>({...policy(),daemonId:''})}],
  ['startup_inputs',{verifyInputs:async()=>{throw Error('private source bytes')}}],
  ['operation_state',{readState:()=>({status:'pending'})}],
 ]
 for(const [stage,options] of cases) {
  let inspections=0
  const report=await rejectedReport(()=>preflight(gate({...options,inspectPlatform:()=>{inspections++;assert.fail('unreached')}})))
  assert.equal(report.phase,'preflight');assert.equal(report.stage,stage);assert.equal(report.code,stage.toUpperCase()+'_REJECTED')
  assert.equal(report.checks[stage],'failed');assert.equal(report.checks.storage_paths,'not_reached')
  assert.equal(report.checks.project_inventory,'not_reached');assert.equal(report.checks.cli_validation,'not_reached')
  assert.equal(inspections,0)
 }
})
test('socket EACCES has a dedicated diagnostic before any daemon or inventory call',async()=>{
 let apiCalls=0,cliCalls=0
 const report=await rejectedReport(()=>preflight(gate({
  inspectPlatform:(_policy,{diagnostics})=>{
   diagnostics.check('docker_socket',()=>verifySocketAccess((path,mode)=>{
    assert.equal(path,'/run/docker.sock');assert.equal(mode,2)
    throw Object.assign(Error('secret socket details'),{code:'EACCES',stderr:'private daemon output'})
   }))
   apiCalls++;assert.fail('daemon API must not be reached')
  },cliVersion:()=>{cliCalls++;return '2.121.0'},
 })))
 assert.equal(report.stage,'docker_socket');assert.equal(report.code,'DOCKER_SOCKET_EACCES')
 assert.equal(report.checks.operation_state,'passed');assert.equal(report.checks.docker_socket,'failed')
 for(const stage of ['docker_api','daemon_identity','storage_provenance','project_inventory','cli_validation','audit_write'])assert.equal(report.checks[stage],'not_reached')
 assert.equal(apiCalls,0);assert.equal(cliCalls,0)
})
test('API failures never infer socket EACCES from subprocess stderr',async()=>{
 const report=await rejectedReport(()=>preflight(gate({inspectPlatform:(_policy,{diagnostics})=>{
  diagnostics.check('docker_socket',()=>verifySocketAccess(()=>{}))
  diagnostics.check('docker_api',()=>{throw Object.assign(Error('private command'),{status:1,stderr:'permission denied: sensitive token'})})
 }})))
 assert.equal(report.stage,'docker_api');assert.equal(report.code,'DOCKER_API_REJECTED')
 assert.equal(report.checks.docker_socket,'passed');assert.equal(report.checks.daemon_identity,'not_reached')
})
test('daemon identity, storage provenance, project inventory and CLI failures stay distinct',async()=>{
 const cases=[
  ['daemon_identity',{inspectPlatform:()=>({info:{ID:'unintended-daemon'}})}],
  ['storage_paths',{inspectPlatform:(_policy,{diagnostics})=>diagnostics.check('storage_paths',()=>{throw Object.assign(Error('private path'),{code:'EACCES'})})},'STORAGE_PATHS_EACCES'],
  ['storage_provenance',{inspectPlatform:(_policy,{diagnostics})=>diagnostics.check('storage_provenance',()=>validateStorage({...facts(),dockerConfig:'{}'},policy()))}],
  ['project_inventory',{inspectPlatform:()=>({info:facts().info,readInventory:()=>({containers:[],volumes:[{Name:'supabase_db_dating-app',Labels:{}}],networks:[]})})}],
  ['project_inventory',{inspectPlatform:()=>({info:facts().info,readInventory:()=>{throw Object.assign(Error('private inspect output'),{stderr:'private data'})}})}],
  ['cli_validation',{cliHash:()=>'b'.repeat(64)}],
  ['cli_validation',{cliVersion:()=>'unreviewed-version'}],
 ]
 for(const [stage,options,code=stage.toUpperCase()+'_REJECTED'] of cases) {
  const report=await rejectedReport(()=>preflight(gate(options)))
  assert.equal(report.stage,stage);assert.equal(report.code,code);assert.equal(report.checks[stage],'failed')
  assert.equal(report.checks.audit_write,'not_reached')
  if(stage!=='cli_validation')assert.equal(report.checks.cli_validation,'not_reached')
 }
})
test('diagnostics suppress error payloads, getters, assertion values and arbitrary error codes',async()=>{
 const secret='SENSITIVE_TOKEN_CONFIG_AND_PROTECTED_DATA'
 const errors=[
  Object.assign(Error(secret),{code:secret,stderr:secret,stdout:secret,cause:Error(secret),actual:secret,expected:secret}),
  {get message(){throw Error(secret)},get stderr(){throw Error(secret)},get code(){throw Error(secret)},toJSON(){throw Error(secret)}},
  secret,
 ]
 for(const failure of errors) {
  const diagnostics=createDiagnostics()
  const report=await rejectedReport(()=>diagnostics.check('project_inventory',()=>{throw failure}))
  assert.equal(report.code,'PROJECT_INVENTORY_REJECTED');assert.equal(JSON.stringify(report).includes(secret),false)
  assert.deepEqual(Object.keys(report),['result','phase','stage','code','checks'])
 }
 for(const code of ['EACCES','EPERM','ENOENT','ETIMEDOUT']) {
  const report=await rejectedReport(()=>createDiagnostics().check('cli_validation',()=>{throw {code}}))
  assert.equal(report.code,'CLI_VALIDATION_'+code)
 }
})
test('terminal preflight output is sanitized and stops before audit or startup',async()=>{
 const stdout=[],stderr=[],secret='PRIVATE_AUTH_TOKEN';let starts=0,audits=0
 const status=await startupMain(['preflight'],{
  check:()=>preflight(gate({env:{SUPABASE_ACCESS_TOKEN:secret}})),
  start:()=>{starts++;assert.fail('startup forbidden')},audit:()=>{audits++;assert.fail('audit unreached')},
  log:line=>stdout.push(line),error:line=>stderr.push(line),
 })
 assert.equal(status,1);assert.equal(starts,0);assert.equal(audits,0);assert.deepEqual(stdout,[])
 assert.equal(stderr.length,2);assert.equal(JSON.parse(stderr[0]).code,'ENVIRONMENT_REJECTED')
 assert.equal(stderr.join('\n').includes(secret),false);assert.match(stderr[1],/No reset or automatic retry/)
})
test('unknown terminal errors and invalid commands cannot print raw exception details',async()=>{
 for(const args of [['preflight'],['PRIVATE_INVALID_ARGUMENT']]) {
  const output=[]
  assert.equal(await startupMain(args,{check:()=>{throw Object.assign(Error('PRIVATE_ERROR'),{stderr:'PRIVATE_STDERR'})},log:()=>assert.fail('no success output'),error:line=>output.push(line)}),1)
  const report=JSON.parse(output[0]);assert.equal(report.stage,'command')
  assert.equal(report.code,args[0]==='preflight'?'UNCLASSIFIED_FAILURE':'COMMAND_REJECTED')
  assert.equal(output.join('\n').includes('PRIVATE_'),false)
 }
})
test('audit write failure is distinguished from passed preflight validation',async()=>{
 const checked=await preflight(gate()),output=[]
 assert.equal(await startupMain(['preflight'],{
  check:async()=>checked,
  audit:p=>saveAudit(p,{read:()=>null,write:()=>{throw Object.assign(Error('private audit location'),{code:'EACCES'})}}),
  log:()=>assert.fail('no success output'),error:line=>output.push(line),
 }),1)
 const report=JSON.parse(output[0]);assert.equal(report.stage,'audit_write');assert.equal(report.code,'AUDIT_WRITE_EACCES')
 assert.equal(report.checks.cli_validation,'passed');assert.equal(report.checks.project_inventory,'passed')
 assert.equal(report.checks.audit_write,'failed')
})
test('startup revalidation reports its own phase and retains the operation interlock',async()=>temporary(async dir=>{
 let gates=0,runs=0
 const report=await rejectedReport(()=>launch({dir,tty:true,
  gate:options=>{gates++;return preflight(gate({...options,readState:name=>readRecord(name,dir),cliVersion:()=>gates===1?'2.121.0':'wrong'}))},
  run:async()=>{runs++;assert.fail('startup forbidden')},
 }))
 assert.equal(report.phase,'startup_revalidation');assert.equal(report.stage,'cli_validation');assert.equal(report.code,'CLI_VALIDATION_REJECTED')
 assert.equal(gates,2);assert.equal(runs,0);assert.ok(readRecord('operation.lock',dir));assert.equal(readRecord('startup.json',dir),null)
}))
test('startup execution failure stays unconfirmed and never reports finalization passed',async()=>temporary(async dir=>{
 const checked={policy:policy(),policyDigest:'reviewed',command:startCommand()}
 const report=await rejectedReport(()=>launch({dir,tty:true,gate:async()=>checked,run:async()=>{throw Error('process_timeout_cleanup_unconfirmed PRIVATE_STDERR')}}))
 assert.equal(report.phase,'startup');assert.equal(report.stage,'startup_execution');assert.equal(report.code,'STARTUP_EXECUTION_REJECTED')
 assert.equal(report.checks.startup_receipt,'passed');assert.equal(report.checks.startup_execution,'failed');assert.equal(report.checks.startup_finalize,'not_reached')
 assert.equal(readRecord('startup.json',dir).status,'startup_unconfirmed');assert.ok(readRecord('operation.lock',dir))
}))

function versionFixture() {
 const expected=['supabase/config.toml','supabase/seed.sql','supabase/migrations/pinned.sql']
 const inputs=['supabase/','supabase/migrations/',...expected]
 let calls=0
 return {inputs,expected,get calls(){return calls},verify:async()=>assertInputInventory(inputs,expected),
  execute:(file,args,options)=>{
   assert.equal(file,CLI);assert.deepEqual(args,['--version']);assert.equal(options.cwd,STAGE)
   calls++
   // Fake of the pinned CLI's post-success notifier; never execute a real CLI.
   if(options.env.SUPABASE_NO_UPDATE_NOTIFIER!=='1')inputs.push('supabase/.temp/','supabase/.temp/cli-latest')
   return VERSION+'\n'
  },
 }
}
test('version and startup commands force notifier opt-out without accepting ambient overrides',async()=>{
 let calls=0
 assert.equal(readCliVersion((file,args,options)=>{
  calls++;assert.equal(file,CLI);assert.deepEqual(args,['--version']);assert.equal(options.cwd,STAGE)
  assert.deepEqual(options.env,controlledEnvironment());assert.equal(options.env.SUPABASE_NO_UPDATE_NOTIFIER,'1')
  assert.equal(options.timeout,15000);assert.deepEqual(options.stdio,['ignore','pipe','pipe'])
  return VERSION+'\n'
 }),VERSION+'\n')
 assert.equal(calls,1)
 assert.equal(startCommand().env.SUPABASE_NO_UPDATE_NOTIFIER,'1')
 const altered=startCommand();delete altered.env.SUPABASE_NO_UPDATE_NOTIFIER
 assert.throws(()=>validateStartCommand(altered),/fixed_startup_command_required/)
 await assert.rejects(preflight(gate({env:{SUPABASE_NO_UPDATE_NOTIFIER:'0'},loadPolicy:()=>assert.fail('ambient override must stop first')})),/ambient_runtime_override_rejected/)
})
test('consecutive preflights leave the complete staged-input inventory unchanged',async()=>{
 const fixture=versionFixture(),before=[...fixture.inputs]
 const options=gate({verifyInputs:fixture.verify,cliVersion:()=>readCliVersion(fixture.execute)})
 await preflight(options);await preflight(options)
 assert.equal(fixture.calls,2);assert.deepEqual(fixture.inputs,before)
 // Prove the fake reproduces the original failure if opt-out is absent.
 const regression=versionFixture()
 regression.execute(CLI,['--version'],{cwd:STAGE,env:{}})
 await assert.rejects(regression.verify(),/unexpected_cli_consumed_input/)
})
test('standalone preflight followed by startup double preflight never generates version metadata',async()=>temporary(async dir=>{
 const fixture=versionFixture(),before=[...fixture.inputs];let starts=0
 const check=options=>preflight(gate({...options,verifyInputs:fixture.verify,cliVersion:()=>readCliVersion(fixture.execute),readState:name=>readRecord(name,dir)}))
 await check()
 const result=await launch({dir,tty:true,gate:check,run:async command=>{
  starts++;assert.equal(command.env.SUPABASE_NO_UPDATE_NOTIFIER,'1');assert.deepEqual(command,startCommand())
 }})
 assert.equal(fixture.calls,3);assert.equal(starts,1);assert.deepEqual(fixture.inputs,before)
 assert.equal(result.database_smoke,'not_run');assert.equal(readRecord('operation.lock',dir),null)
 assert.equal(readRecord('startup.json',dir).status,'started')
}))
test('existing matching or mismatched cli-latest files still fail before Docker or CLI inspection',async()=>{
 for(const content of ['v2.121.0','v2.120.0','', 'v2.121.0\nprivate-extra-metadata'])await temporary(async dir=>{
  await mkdir(join(dir,'supabase','.temp'),{recursive:true})
  await writeFile(join(dir,'supabase','.temp','cli-latest'),content,{mode:0o600,flag:'wx'})
  for(const runtime of [false,true]) {
   const report=await rejectedReport(()=>preflight(gate({
    verifyInputs:()=>inspectProjectTree(new URL('file://'+dir+'/'),{runtime}),
    inspectPlatform:()=>assert.fail('existing cache must stop before Docker'),
    cliVersion:()=>assert.fail('existing cache must not become version authority'),
   })))
   assert.equal(report.stage,'startup_inputs');assert.equal(report.code,'STARTUP_INPUTS_REJECTED')
   assert.equal(report.checks.cli_validation,'not_reached')
  }
 })
})
test('temporary-directory allowlist stays strict for pristine and runtime projects',()=>{
 const {inputs,expected}=versionFixture()
 assert.throws(()=>assertInputInventory([...inputs,'supabase/.temp/'],expected),/unexpected_cli_consumed_input/)
 assertInputInventory([...inputs,'supabase/.temp/'],expected,{runtime:true})
 for(const entry of ['cli-latest','CLI-LATEST','cli-latest/','rest-version','storage-migration','config.json','.env','nested/','anything'])for(const runtime of [false,true]) {
  assert.throws(()=>assertInputInventory([...inputs,'supabase/.temp/','supabase/.temp/'+entry],expected,{runtime}),/unexpected_cli_consumed_input/)
 }
})
test('disabled notifier never substitutes for exact binary version validation',async()=>{
 for(const version of ['2.120.0','v2.121.0','2.121.0\nprivate-output']) {
  const report=await rejectedReport(()=>preflight(gate({cliVersion:()=>readCliVersion((_file,_args,options)=>{
   assert.equal(options.env.SUPABASE_NO_UPDATE_NOTIFIER,'1');return version
  })})))
  assert.equal(report.stage,'cli_validation');assert.equal(report.code,'CLI_VALIDATION_REJECTED')
  assert.equal(report.checks.project_inventory,'passed');assert.equal(report.checks.audit_write,'not_reached')
  assert.equal(JSON.stringify(report).includes('private-output'),false)
 }
})
