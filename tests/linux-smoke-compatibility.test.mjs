// Fake Docker/privileged operations only. Never execute the helper, SQL, or Supabase.
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {PROJECT,ROOT,sha} from '../scripts/linux-fresh/policy.mjs'
import {parseMounts,coveringMount,assertSafeBind} from '../scripts/linux-fresh/provenance.mjs'
import {APPROVAL,HELPER,volumeNames,metadataPaths,validateApproval,validateVector,validateVolumeMetadata,verifyVolumeMetadata,trustedRootFile} from '../scripts/linux-fresh/runtime-compatibility.mjs'
import {runningPlatform} from '../scripts/linux-fresh/startup.mjs'
import {createDiagnostics,formatFailure} from '../scripts/linux-fresh/diagnostics.mjs'
import {inspectFresh,runFreshCheck,freshMain} from '../scripts/linux-fresh.mjs'
import {guardedSmoke,verifyRecovery,readRecord} from '../scripts/linux-fresh/state.mjs'
const mountinfo='1 0 8:5 / / rw - ext4 /dev/native-root rw\n2 1 8:6 / /home rw - ext4 /dev/native-home rw\n3 1 0:3 / /run rw - tmpfs tmpfs rw\n'
const mounts=parseMounts(mountinfo),namespace={device:'5',inode:'7'}
const elf=Buffer.from([0x7f,0x45,0x4c,0x46,1,2,3,4])
function policy(){return {schema:1,daemonId:'reviewed-native-daemon',cliSha256:'1'.repeat(64),dockerConfigSha256:'2'.repeat(64),containerdConfigSha256:'3'.repeat(64),mounts:Object.fromEntries([ROOT,'/home/docker-data','/home/containerd-data'].map(path=>[path,mounts[1]]))}}
function approval(p=policy()){return {schema:1,project:PROJECT,daemonId:p.daemonId,policyDigest:sha(JSON.stringify(p)),helperSha256:sha(elf),vector:{containerId:'a'.repeat(64),imageId:'sha256:'+'c'.repeat(64),socket:{device:'3',inode:'4'}}}}
function metadataRecord(){return {schema:1,namespace:{...namespace},paths:metadataPaths.map((path,i)=>{const mount=coveringMount(path,mounts);return {path,device:mount.device,inode:String(100+i),mountId:mount.id,mode:0o40700,uid:0,gid:0}})}}
const denied=()=>{throw Object.assign(Error('private path'),{code:'EACCES'})}
const socket=()=>({isSocket:()=>true,uid:0n,mode:0o660n,dev:3n,ino:4n})
const vectorOptions={socketStat:socket,canonical:path=>assert.equal(path,'/run/docker.sock')}
function container(kind){
 const c={Id:kind==='vector'?'a'.repeat(64):'b'.repeat(64),Name:'/supabase_'+kind+'_'+PROJECT,Image:'sha256:'+'c'.repeat(64),
  Config:{Labels:{'com.supabase.cli.project':PROJECT},Image:kind==='db'?'supabase/postgres:17.6':'public.ecr.aws/supabase/vector:0.58.0-alpine',User:''},
  State:{Running:true},NetworkSettings:{Networks:{['supabase_network_'+PROJECT]:{NetworkID:'network-fixed'}},Ports:{}},
  HostConfig:{Privileged:false,CapAdd:null,Devices:[],PidMode:'',IpcMode:'private',NetworkMode:'supabase_network_'+PROJECT},Mounts:[]}
 if(kind==='db'){c.Mounts=[{Type:'volume',Name:volumeNames[0],Destination:'/var/lib/postgresql/data',RW:true}];c.NetworkSettings.Ports['5432/tcp']=[{HostPort:'56322',HostIp:'127.0.0.1'}]}
 if(kind==='storage')c.Mounts=[{Type:'volume',Name:volumeNames[1],Destination:'/mnt',RW:true}]
 if(kind==='kong')c.NetworkSettings.Ports['8000/tcp']=[{HostPort:'56321',HostIp:'127.0.0.1'}]
 if(kind==='vector')c.Mounts=[{Type:'bind',Source:'/run/docker.sock',Destination:'/var/run/docker.sock',RW:false,Mode:'ro',Propagation:'rprivate'}]
 return c
}
function platformFixture(){
 const p=policy(),a=approval(p),containers=Object.fromEntries(['db','auth','storage','kong','vector'].map(kind=>[kind,container(kind)]))
 const inventory={containers:Object.values(containers).map(c=>({Names:[c.Name],Labels:c.Config.Labels,Mounts:c.Mounts})),
  volumes:volumeNames.map(Name=>({Name,Driver:'local',Options:{},Labels:{'com.supabase.cli.project':PROJECT},Mountpoint:'/home/docker-data/volumes/'+Name+'/_data'})),
  networks:[{Name:'supabase_network_'+PROJECT,Driver:'bridge',Scope:'local',Id:'network-fixed'}]}
 let calls=0
 const options={env:{},loadPolicy:()=>p,loadApproval:()=>validateApproval(a,p),readState:()=>({status:'started',daemonId:p.daemonId,policyDigest:sha(JSON.stringify(p))}),
  inspectPlatform:()=>({facts:{mountinfo},readInventory:()=>inventory,docker:args=>{assert.equal(args[0],'inspect');const c=Object.values(containers).find(c=>c.Name==='/'+args[1]);assert.ok(c);return JSON.stringify([c])}}),
  metadata:(_a,_p,{diagnostics})=>{calls++;return diagnostics.check('volume_metadata',()=>validateVolumeMetadata(metadataRecord(),mounts,p,namespace,{accessibleStat:denied}))},
  vectorVerifier:(c,a,m)=>validateVector(c,a,m,vectorOptions)}
 return {p,a,containers,inventory,options,get metadataCalls(){return calls}}
}
async function report(run){let caught;try{await run()}catch(e){caught=e}assert.ok(caught);return JSON.parse(formatFailure(caught))}
async function temporary(run){const dir=await mkdtemp(join(tmpdir(),'beyuno-smoke-unit-'));try{return await run(dir)}finally{await rm(dir,{recursive:true,force:true})}}

test('root approval is exact, bound to the unchanged machine policy, and placeholders cannot enroll',()=>{
 validateApproval(approval(),policy())
 for(const mutate of [a=>a.schema=2,a=>a.project='dating-app',a=>a.daemonId='other',a=>a.policyDigest='0'.repeat(64),a=>a.helperSha256='OWNER_REVIEW_REQUIRED',a=>a.vector.containerId='wrong',a=>a.vector.imageId='mutable-tag',a=>a.vector.socket.inode='../escape',a=>a.extra=true]){const a=approval();mutate(a);assert.throws(()=>validateApproval(a,policy()))}
 assert.ok(APPROVAL.startsWith('/etc/'));assert.ok(HELPER.startsWith('/usr/local/libexec/'))
})
test('the only bind exception pins the existing Vector container, image, socket and restrictions',()=>{
 validateVector(container('vector'),approval(),mounts,vectorOptions)
 for(const mutate of [c=>c.Name='/supabase_auth_'+PROJECT,c=>c.Id='f'.repeat(64),c=>c.Image='sha256:'+'f'.repeat(64),c=>c.Config.Image='unreviewed/vector:latest',c=>c.Config.Labels['com.supabase.cli.project']='dating-app',c=>c.Config.User='other',c=>c.State.Running=false,c=>c.HostConfig.Privileged=true,c=>c.HostConfig.CapAdd=['SYS_ADMIN'],c=>c.HostConfig.Devices=[{}],c=>c.HostConfig.PidMode='host',c=>c.HostConfig.IpcMode='host',c=>c.HostConfig.NetworkMode='host',c=>c.Mounts.push({...c.Mounts[0]}),c=>c.Mounts[0].Source='/var/run/docker.sock',c=>c.Mounts[0].Destination='/other',c=>c.Mounts[0].RW=true,c=>c.Mounts[0].Mode='rw',c=>c.Mounts[0].Propagation='shared']){const c=container('vector');mutate(c);assert.throws(()=>validateVector(c,approval(),mounts,vectorOptions))}
 assert.throws(()=>validateVector(container('vector'),{...approval(),vector:null},mounts,vectorOptions))
 assert.throws(()=>validateVector(container('vector'),approval(),mounts,{...vectorOptions,socketStat:()=>({...socket(),ino:99n})}))
 assert.throws(()=>validateVector(container('vector'),approval(),mounts,{...vectorOptions,socketStat:()=>({...socket(),mode:0o666n})}))
})
test('general binds remain rejected and another service cannot borrow the Vector exception',()=>{
 assert.throws(()=>assertSafeBind('/run/docker.sock',mounts,policy()),/protected_data_bind_rejected/)
 const f=platformFixture();f.containers.auth.Mounts.push({...f.containers.vector.Mounts[0]})
 assert.throws(()=>runningPlatform(f.options),/protected_data_bind_rejected/)
 assert.equal(f.metadataCalls,0)
})
test('existing started receipt works without modification after explicit separate approval',()=>{
 const f=platformFixture(),before=JSON.stringify(f.a),result=runningPlatform(f.options)
 assert.equal(result.identity.daemonId,f.p.daemonId);assert.equal(result.identity.policyDigest,sha(JSON.stringify(f.p)))
 assert.equal(f.metadataCalls,1);assert.equal(JSON.stringify(f.a),before)
})
test('absent approval, missing or changed Vector, foreign volume and network identities fail closed',async()=>{
 const absent=platformFixture();absent.options.loadApproval=()=>{throw Object.assign(Error('private record'),{code:'ENOENT'})}
 const missing=await report(()=>runningPlatform(absent.options));assert.equal(missing.code,'RUNTIME_APPROVAL_ENOENT');assert.equal(missing.checks.sql_execution,'not_reached')
 for(const mutate of [f=>f.inventory.containers.pop(),f=>f.inventory.volumes[0].Options={device:'/protected'},f=>f.inventory.volumes[0].Mountpoint='/other',f=>f.inventory.volumes.push({...f.inventory.volumes[0],Name:'supabase_other_'+PROJECT}),f=>f.inventory.networks[0].Id='changed',f=>f.containers.vector.Id='f'.repeat(64)]){const f=platformFixture();mutate(f);assert.throws(()=>runningPlatform(f.options))}
})
test('a missing privileged metadata verifier never degrades to Docker strings or lexical checks',async()=>{
 const f=platformFixture();f.options.metadata=(_a,_p,{diagnostics})=>diagnostics.check('metadata_helper',()=>{throw Object.assign(Error('private installation'),{code:'ENOENT'})})
 const r=await report(()=>runningPlatform(f.options));assert.equal(r.code,'METADATA_HELPER_ENOENT');assert.equal(r.checks.volume_identity,'passed');assert.equal(r.checks.sql_execution,'not_reached')
})
test('fixed volume metadata supports DAC-denied components and preserves complete mount identity',()=>{
 validateVolumeMetadata(metadataRecord(),mounts,policy(),namespace,{accessibleStat:denied})
 for(const mutate of [r=>r.schema=2,r=>r.extra='private',r=>r.namespace.inode='8',r=>r.paths.pop(),r=>r.paths.reverse(),r=>r.paths[4].path='/protected',r=>r.paths[5].mountId=77,r=>r.paths[5].device='8:9',r=>r.paths[5].mode=0o120777,r=>r.paths[5].inode='../escape',r=>r.paths[5].extra=true]){const r=metadataRecord();mutate(r);assert.throws(()=>validateVolumeMetadata(r,mounts,policy(),namespace,{accessibleStat:denied}))}
 const unsafe=parseMounts(mountinfo+`9 2 8:7 / /home/docker-data/volumes/${volumeNames[0]}/_data rw - ext4 /dev/foreign rw\n`)
 assert.throws(()=>validateVolumeMetadata(metadataRecord(),unsafe,policy(),namespace,{accessibleStat:denied}))
 for(const fs of ['ntfs3','nfs','fuseblk'])assert.throws(()=>validateVolumeMetadata(metadataRecord(),parseMounts(mountinfo.replace('ext4 /dev/native-home',fs+' /dev/native-home')),policy(),namespace,{accessibleStat:denied}))
})
test('host-visible inode/type mismatches and errors other than DAC denial cannot be hidden',()=>{
 for(const accessibleStat of [()=>{throw {code:'ENOENT'}},()=>({isDirectory:()=>false,isSymbolicLink:()=>true}),()=>({isDirectory:()=>true,isSymbolicLink:()=>false,ino:999n,mode:0o40700n,uid:0n,gid:0n})])assert.throws(()=>validateVolumeMetadata(metadataRecord(),mounts,policy(),namespace,{accessibleStat}))
})
test('installed files require canonical root ownership, exact modes and trusted parents',()=>{
 const dir={isDirectory:()=>true,isSymbolicLink:()=>false,uid:0,mode:0o40755}
 const file={isFile:()=>true,nlink:1,uid:0,mode:0o100755,size:128}
 trustedRootFile(HELPER,mounts,{mode:0o755,canonical:()=>file,stat:()=>dir})
 for(const change of [{uid:1000},{mode:0o100777},{nlink:2},{size:2000000},{mode:0o104755}])assert.throws(()=>trustedRootFile(HELPER,mounts,{mode:0o755,canonical:()=>({...file,...change}),stat:()=>dir}))
 assert.throws(()=>trustedRootFile(HELPER,mounts,{canonical:()=>file,stat:()=>({...dir,uid:1000})}))
 assert.throws(()=>trustedRootFile(HELPER,mounts,{canonical:()=>{throw Error('symlink')},stat:()=>dir}))
})
function helperFixture(){
 let executions=0
 const opts={read:path=>path===HELPER?elf:mountinfo,trust:()=>{},namespaceStat:()=>({dev:5n,ino:7n}),accessibleStat:denied,
  execute:(file,args,options)=>{executions++;assert.equal(file,'/usr/bin/sudo');assert.deepEqual(args,['-n','--',HELPER]);assert.equal(options.cwd,'/');assert.deepEqual(options.env,{PATH:'/usr/bin:/bin',LANG:'C.UTF-8',LC_ALL:'C.UTF-8'});assert.deepEqual(options.stdio,['ignore','pipe','pipe']);assert.equal(options.timeout,5000);assert.equal(options.maxBuffer,32768);return JSON.stringify(metadataRecord())}}
 return {opts,get executions(){return executions}}
}
test('helper invocation has no caller paths, input, SQL, ambient environment or arbitrary commands',()=>{
 const f=helperFixture();verifyVolumeMetadata(approval(),policy(),f.opts);assert.equal(f.executions,1)
})
test('missing, non-native or hash-changed helper cannot be invoked',()=>{
 for(const mutate of [o=>o.trust=()=>{throw {code:'ENOENT'}},o=>o.read=path=>path===HELPER?Buffer.from('shell script'):mountinfo]){const f=helperFixture();mutate(f.opts);assert.throws(()=>verifyVolumeMetadata(approval(),policy(),f.opts));assert.equal(f.executions,0)}
 const f=helperFixture();assert.throws(()=>verifyVolumeMetadata({...approval(),helperSha256:'f'.repeat(64)},policy(),f.opts));assert.equal(f.executions,0)
})
test('helper failure, malformed output, namespace and concurrent mount changes remain sanitized',async()=>{
 for(const mutate of [o=>o.execute=()=>{throw Object.assign(Error('PRIVATE_STDERR'),{stderr:'PRIVATE_TOKEN'})},o=>o.execute=()=>'PRIVATE_INVALID_JSON',o=>{let n=0;o.namespaceStat=()=>({dev:5n,ino:++n===1?7n:8n})},o=>{let n=0;o.read=path=>path===HELPER?elf:++n===1?mountinfo:mountinfo+'\n'}]){
  const f=helperFixture();mutate(f.opts);const diagnostics=createDiagnostics('fresh_inspect')
  const r=await report(()=>verifyVolumeMetadata(approval(),policy(),{...f.opts,diagnostics}));assert.equal(r.stage,'volume_metadata');assert.equal(JSON.stringify(r).includes('PRIVATE'),false)
 }
})
function inspectionFixture(){return {platform:'linux',repo:ROOT,tty:true,running:()=>({identity:{daemonId:'fixed',containerId:'fixed',policyDigest:'fixed'},psqlCommand:()=>{throw Error('SQL must not be prepared')}}),verifyInputs:async()=>{},loadMigrations:async()=>[],readState:()=>null}}
test('inspect command validates pre-SQL gates without a lock, receipt write, fixture or SQL dispatch',async()=>{
 const output=[];let inspections=0
 const status=await freshMain(['--fresh-synthetic-linux','inspect'],{inspect:options=>{inspections++;return inspectFresh({...inspectionFixture(),...options})},run:()=>assert.fail('no smoke or recovery'),prepare:()=>assert.fail('no prepare'),log:s=>output.push(s),error:()=>assert.fail('no error')})
 assert.equal(status,0);assert.equal(inspections,1);assert.equal(JSON.parse(output[0]).sql_dispatch,'not_reached');assert.equal(JSON.parse(output[0]).database_cleanliness,'not_verified')
})
test('inspection rejects pending records and runtime-input failures before SQL eligibility',async()=>{
 const f=inspectionFixture();f.readState=name=>name==='operation.lock'?{pid:1}:null
 assert.equal((await report(()=>inspectFresh(f))).stage,'operation_state')
 const bad=inspectionFixture();bad.verifyInputs=async()=>{throw Error('PRIVATE_CONFIG')}
 const r=await report(()=>inspectFresh(bad));assert.equal(r.stage,'project_inputs');assert.equal(r.checks.sql_execution,'not_reached');assert.equal(JSON.stringify(r).includes('PRIVATE_CONFIG'),false)
})
test('fresh smoke diagnostics distinguish pre-dispatch failure and keep SQL unreached',async()=>{
 const errors=[];let dispatched=0
 const status=await freshMain(['--fresh-synthetic-linux','check'],{run:options=>runFreshCheck({...options,inspect:async({diagnostics})=>diagnostics.check('metadata_helper',()=>{throw {code:'ENOENT'}}),run:()=>{dispatched++}}),error:s=>errors.push(s),log:()=>assert.fail('no success')})
 assert.equal(status,1);assert.equal(dispatched,0);assert.equal(JSON.parse(errors[0]).code,'METADATA_HELPER_ENOENT');assert.equal(JSON.parse(errors[1]).sql_dispatch,'not_reached')
})
test('SQL preparation failure retains interlocks while reporting no dispatch in this invocation',async()=>temporary(async dir=>{
 const lifecycle={executionAttempted:false}
 await assert.rejects(runFreshCheck({lifecycle,inspect:async()=>({docker:{identity:{},psqlCommand:()=>({})},migrations:[]}),smoke:(run,options)=>guardedSmoke(run,{...options,dir}),fixture:()=>{throw Error('prepare failed')},run:()=>assert.fail('must not dispatch')}))
 assert.equal(lifecycle.executionAttempted,false);assert.ok(readRecord('operation.lock',dir));assert.equal(readRecord('smoke.json',dir).status,'rollback_unconfirmed')
}))
test('timeout after attempted dispatch retains receipts, blocks repetition, and never launches recovery',async()=>temporary(async dir=>{
 const errors=[];let dispatches=0
 const invoke=options=>runFreshCheck({...options,inspect:async()=>({docker:{identity:{},psqlCommand:()=>({})},migrations:[]}),smoke:(run,opts)=>guardedSmoke(run,{...opts,dir}),fixture:()=> 'FAKE_ONLY',recover:()=>assert.fail('no automatic recovery'),run:async()=>{dispatches++;throw Error('process_timeout_cleanup_unconfirmed PRIVATE_TOKEN')}})
 assert.equal(await freshMain(['--fresh-synthetic-linux','check'],{run:invoke,error:s=>errors.push(s),log:()=>assert.fail('no success')}),1)
 assert.equal(JSON.parse(errors[0]).stage,'sql_execution');assert.equal(JSON.parse(errors[1]).sql_dispatch,'attempted');assert.equal(JSON.parse(errors[1]).cleanup,'unconfirmed');assert.equal(errors.join('\n').includes('PRIVATE_TOKEN'),false)
 assert.equal(readRecord('smoke.json',dir).status,'rollback_unconfirmed');assert.ok(readRecord('operation.lock',dir))
 await assert.rejects(invoke({}));assert.equal(dispatches,1)
}))
test('rollback proof remains mandatory and successful fake smoke retains a verified receipt',async()=>temporary(async dir=>{
 const diagnostics=createDiagnostics('fresh_smoke')
 await guardedSmoke(async()=> 'fresh_synthetic_rollback_passed',{dir,diagnostics})
 assert.equal(readRecord('smoke.json',dir).status,'verified_clean');assert.equal(readRecord('operation.lock',dir),null)
}))
test('recovery remains separately invoked and identity/pending-state gated',async()=>temporary(async dir=>{
 await assert.rejects(verifyRecovery(()=>assert.fail('no SQL'),{dir,diagnostics:createDiagnostics('fresh_recovery')}))
 assert.equal(readRecord('smoke.json',dir),null)
}))
test('native verifier fake syscalls reject arguments, symlinks, redirection, filesystem and identity races',
 {skip:process.platform!=='linux'||process.getuid()===0},async()=>temporary(async dir=>{
  const binary=join(dir,'metadata-fake')
  execFileSync('/usr/bin/cc',['-std=c11','-Wall','-Wextra','-Werror','tests/linux-volume-metadata-fake.c','-o',binary],{stdio:'pipe'})
  const options={encoding:'utf8',env:{PATH:'/usr/bin:/bin'},stdio:['ignore','pipe','pipe']}
  const record=JSON.parse(execFileSync(binary,['success'],options))
  validateVolumeMetadata(record,mounts,policy(),namespace,{accessibleStat:denied})
  for(const scenario of ['arguments','unprivileged','caller','symlink','redirect','filesystem','namespace','race','no-mount-id']) {
   assert.throws(()=>execFileSync(binary,[scenario],options),error=>error.status===1&&String(error.stderr)==='metadata_verification_refused\n')
  }
 }))
