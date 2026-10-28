// Fakes only: no Docker, helper, SQL, private state or service startup.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {PROJECT,ROOT,sha} from '../scripts/linux-fresh/policy.mjs'
import {parseMounts} from '../scripts/linux-fresh/provenance.mjs'
import {validateVector} from '../scripts/linux-fresh/runtime-compatibility.mjs'
import {CONTINUITY,resourceSnapshot,historicalEvidence,validateContinuity,observedContinuity,loadContinuity} from '../scripts/linux-fresh/continuity.mjs'
import {continuityMain} from '../scripts/linux-fresh/continuity-inspect.mjs'
import {runningPlatform} from '../scripts/linux-fresh/startup.mjs'
import {inspectFresh,runFreshCheck} from '../scripts/linux-fresh.mjs'
import {createDiagnostics,formatFailure} from '../scripts/linux-fresh/diagnostics.mjs'
const id=n=>n.toString(16).padStart(64,'0')
const oldMounts=parseMounts('1 0 8:5 / / rw - ext4 /dev/root rw\n2 1 8:6 / /home rw - ext4 /dev/home rw\n3 1 0:3 / /run rw - tmpfs tmpfs rw\n')
const mountinfo='1 0 8:5 / / rw - ext4 /dev/root rw\n20 1 8:6 / /home rw - ext4 /dev/home rw\n3 1 0:3 / /run rw - tmpfs tmpfs rw\n'
const mounts=parseMounts(mountinfo)
function fixture() {
 const policy={schema:1,daemonId:'reviewed-native-daemon',cliSha256:id(101),dockerConfigSha256:id(102),containerdConfigSha256:id(103),mounts:Object.fromEntries([ROOT,'/home/docker-data','/home/containerd-data'].map(p=>[p,{...oldMounts[1]}]))}
 const kinds=['analytics','auth','db','inbucket','kong','pg_meta','realtime','rest','storage','vector']
 const containers=Object.fromEntries(kinds.map((kind,i)=>{
  const c={Id:id(i+1),Name:'/supabase_'+kind+'_'+PROJECT,Image:'sha256:'+id(i+100),Config:{Image:kind==='db'?'supabase/postgres:17.11.0.004':kind==='vector'?'public.ecr.aws/supabase/vector:0.58.0-alpine':'supabase/'+kind+':1',Labels:{'com.supabase.cli.project':PROJECT},User:''},State:{Running:true},HostConfig:{Privileged:false,CapAdd:null,Devices:[],PidMode:'',IpcMode:'private',NetworkMode:'supabase_network_'+PROJECT},NetworkSettings:{Networks:{['supabase_network_'+PROJECT]:{NetworkID:id(90)}},Ports:{}},Mounts:[]}
  if(kind==='db'){c.Mounts=[{Type:'volume',Name:'supabase_db_'+PROJECT,Destination:'/var/lib/postgresql/data',RW:true}];c.NetworkSettings.Ports['5432/tcp']=[{HostPort:'56322',HostIp:'127.0.0.1'}]}
  if(kind==='storage')c.Mounts=[{Type:'volume',Name:'supabase_storage_'+PROJECT,Destination:'/mnt',RW:true}]
  if(kind==='kong')c.NetworkSettings.Ports['8000/tcp']=[{HostPort:'56321',HostIp:'127.0.0.1'}]
  if(kind==='vector')c.Mounts=[{Type:'bind',Source:'/run/docker.sock',Destination:'/var/run/docker.sock',RW:false,Mode:'ro',Propagation:'rprivate'}]
  return [kind,c]
 }))
 const approval={schema:1,project:PROJECT,daemonId:policy.daemonId,policyDigest:sha(JSON.stringify(policy)),helperSha256:id(104),vector:{containerId:containers.vector.Id,imageId:containers.vector.Image,socket:{device:'3',inode:'4'}}}
 const records={'startup.json':{status:'started',project:PROJECT,daemonId:policy.daemonId,policyDigest:approval.policyDigest},'smoke.json':{status:'verified_clean',containerId:containers.db.Id,daemonId:policy.daemonId,policyDigest:approval.policyDigest}}
 const read=name=>records[name]??null
 const inventory={containers:Object.values(containers).map(c=>({Id:c.Id,Image:c.Image,ConfigImage:c.Config.Image,Running:true,Names:[c.Name],Labels:c.Config.Labels,Mounts:c.Mounts,Ports:c.NetworkSettings.Ports})),volumes:['db','storage'].map(kind=>({Name:'supabase_'+kind+'_'+PROJECT,Driver:'local',Options:null,Labels:{'com.supabase.cli.project':PROJECT},Mountpoint:'/home/docker-data/volumes/supabase_'+kind+'_'+PROJECT+'/_data'})),networks:[{Id:id(90),Name:'supabase_network_'+PROJECT,Driver:'bridge',Scope:'local',Containers:Object.fromEntries(Object.values(containers).map(c=>[c.Id,{}]))}]}
 const socket=()=>({isSocket:()=>true,uid:0n,mode:0o660n,dev:3n,ino:9n})
 const record=observedContinuity(policy,approval,read,{mounts,socket,canonicalPathCheck:()=>{}})
 record.resources=resourceSnapshot(inventory)
 const calls=[]
 const inspectPlatform=current=>{assert.equal(current.mounts[ROOT].id,20,'stale_mount_rejected');calls.push('platform');return{facts:{mountinfo},readInventory:()=>inventory,docker:args=>{calls.push('docker-inspect');assert.equal(args[0],'inspect');return JSON.stringify([Object.values(containers).find(c=>c.Name==='/'+args[1])])}}}
 const options={env:{},loadPolicy:()=>policy,loadApproval:()=>approval,readState:read,inspectPlatform,continuedRuntime:true,continuityLoader:(p,a,r)=>validateContinuity(record,p,a,r),vectorVerifier:(c,a,m)=>validateVector(c,a,m,{socketStat:socket,canonical:()=>{}}),metadata:(_a,p)=>{assert.equal(p.mounts[ROOT].id,20);calls.push('fixed-volume-metadata')}}
 return {policy,approval,records,read,inventory,containers,record,options,calls,inspectPlatform}
}
test('current mount IDs and socket are authorized separately; history and live freshness never get conflated',()=>{
 const f=fixture(),before=JSON.stringify([f.policy,f.approval,f.records])
 const context=validateContinuity(f.record,f.policy,f.approval,f.read)
 assert.equal(context.policy.mounts[ROOT].id,20);assert.equal(context.approval.vector.socket.inode,'9')
 const runtime=runningPlatform(f.options)
 assert.equal(runtime.identity.containerId,f.containers.db.Id)
 assert.equal(runtime.identity.policyDigest,f.approval.policyDigest)
 assert.equal(runtime.identity.continuityDigest,sha(JSON.stringify(f.record)))
 assert.equal(JSON.stringify([f.policy,f.approval,f.records]),before)
 assert.ok(f.calls.includes('fixed-volume-metadata'))
})
test('continuity is explicit; existing strict runtime verification still rejects stale mounts',()=>{
 const f=fixture();assert.throws(()=>runningPlatform({...f.options,continuedRuntime:false}),/stale_mount_rejected/)
})
test('changes beyond the observed mount ID and socket inode are rejected',()=>{
 for(const mutate of [r=>r.project='dating-app',r=>r.populated=false,r=>r.schema=2,r=>r.extra=true,r=>r.mounts[ROOT].parent=999,r=>r.mounts[ROOT].device='8:9',r=>r.mounts[ROOT].source='/dev/other',r=>r.mounts[ROOT].fs='ntfs3',r=>r.mounts[ROOT].options='rw,bind',r=>r.mounts[ROOT].root='/other',r=>r.mounts[ROOT].target='/other',r=>r.mounts[ROOT].id=-1,r=>r.socket.device='4',r=>r.socket.inode='../path']){
  const f=fixture();mutate(f.record);assert.throws(()=>validateContinuity(f.record,f.policy,f.approval,f.read))
 }
})
test('all historical receipts and original policy/approval are bound exactly; unresolved operations stay blocked',()=>{
 for(const mutate of [f=>f.records['startup.json'].status='unconfirmed',f=>f.records['smoke.json'].status='rollback_unconfirmed',f=>delete f.records['smoke.json'],f=>f.records['smoke.json'].containerId=id(999),f=>f.records['startup.json'].policyDigest=id(999),f=>f.policy.cliSha256=id(999),f=>f.approval.helperSha256=id(999),f=>f.records['operation.lock']={},f=>f.records['recovery.lock']={}]){
  const f=fixture();mutate(f);assert.throws(()=>validateContinuity(f.record,f.policy,f.approval,f.read))
 }
})
test('resource snapshot rejects extra, duplicate, missing and foreign project resources and attachments',()=>{
 for(const mutate of [i=>i.containers.pop(),i=>i.containers.push(i.containers[0]),i=>i.containers[0].Names=['/supabase_foreign_'+PROJECT],i=>i.containers[0].Labels={'com.supabase.cli.project':'dating-app'},i=>i.containers[0].Running=false,i=>i.volumes.push({...i.volumes[0],Name:'unexpected_'+PROJECT}),i=>i.networks.push({...i.networks[0]}),i=>i.networks[0].Containers[id(999)]={}]){
  const f=fixture();mutate(f.inventory);assert.throws(()=>resourceSnapshot(f.inventory))
 }
})
test('an unrelated isolated stack is ignored but cannot impersonate or attach to the reviewed project',()=>{
 const f=fixture();f.inventory.containers.push({Names:['/supabase_db_dating-app'],Labels:{'com.supabase.cli.project':'dating-app'}})
 assert.deepEqual(resourceSnapshot(f.inventory),f.record.resources)
})
test('replacement images, ports, volumes, networks, database and bind mounts fail the live comparison',()=>{
 for(const mutate of [f=>f.inventory.containers[0].Image='sha256:'+id(999),f=>f.inventory.containers[0].Ports={'1/tcp':[{HostPort:'9999'}]},f=>f.inventory.volumes[0].Options={device:'/foreign'},f=>f.inventory.networks[0].Id=id(999),f=>f.containers.db.Id=id(999),f=>f.inventory.containers[0].Mounts=[{Type:'bind',Source:'/protected'}]]){
  const f=fixture();mutate(f);assert.throws(()=>runningPlatform(f.options))
 }
})
test('missing/untrusted continuity approval does not degrade to accepting observed metadata',()=>{
 const f=fixture();let readRecord=false
 assert.throws(()=>loadContinuity(f.policy,f.approval,f.read,{read:path=>{if(path===CONTINUITY)readRecord=true;return mountinfo},trust:()=>{throw Error('root_ownership_required')}}),/root_ownership_required/)
 assert.equal(readRecord,false)
 assert.throws(()=>runningPlatform({...f.options,continuityLoader:()=>{throw {code:'ENOENT'}}}))
})
test('fresh smoke and recovery reject a continued populated runtime before locks or SQL are prepared',async()=>{
 for(const recovery of [false,true]){
  let reached=false
  await assert.rejects(runFreshCheck({recovery,inspect:async()=>({docker:{identity:{continuityDigest:id(1)},psqlCommand:()=>{reached=true}},migrations:[]}),smoke:()=>{reached=true},recover:()=>{reached=true},run:()=>{reached=true}}))
  assert.equal(reached,false)
 }
 let reached=false
 await assert.rejects(inspectFresh({platform:'linux',repo:ROOT,tty:true,interactive:true,continuedRuntime:true,running:()=>{reached=true}}))
 assert.equal(reached,false)
})
test('metadata inspection never prepares SQL or replays a zero-account baseline',async()=>{
 const f=fixture()
 await inspectFresh({platform:'linux',repo:ROOT,continuedRuntime:true,running:options=>{assert.equal(options.continuedRuntime,true);return runningPlatform(f.options)},verifyInputs:async()=>{},loadMigrations:async()=>[],readState:f.read})
 assert.ok(!f.calls.some(c=>c.includes('sql')))
})
function cliFixture(f=fixture()) {
 const logs=[],errors=[],saved=[]
 return {f,logs,errors,saved,options:{platform:'linux',uid:1000,repo:ROOT,tty:true,env:{},policy:()=>f.policy,approval:()=>f.approval,read:f.read,observe:()=>({...structuredClone(f.record),resources:{}}),inspectPlatform:f.inspectPlatform,running:options=>runningPlatform({...f.options,...options,inspectPlatform:f.inspectPlatform,readState:f.read}),inputs:async options=>{assert.equal(options.continuedRuntime,true);if(options.running)options.running();return{}},absent:()=>{},save:r=>saved.push(structuredClone(r)),log:s=>logs.push(JSON.parse(s)),error:s=>errors.push(JSON.parse(s))}}
}
test('candidate preparation validates the complete runtime but never installs approval or edits receipts',async()=>{
 const t=cliFixture(),before=JSON.stringify(t.f.records)
 assert.equal(await continuityMain(['prepare'],t.options),0)
 assert.equal(t.saved.length,1);assert.deepEqual(t.saved[0],t.f.record);assert.equal(JSON.stringify(t.f.records),before)
 assert.equal(t.logs[0].candidate,'prepared_not_approved');assert.equal(t.logs[0].sql_dispatch,'not_reached');assert.equal(t.logs[0].database_cleanliness,'not_verified')
})
test('candidate failure preserves existing files and logs only fixed diagnostic codes',async()=>{
 for(const mutate of [o=>o.tty=false,o=>o.uid=0,o=>o.repo='/other',o=>o.env={DOCKER_HOST:'tcp://remote'},o=>o.absent=()=>{throw Error('PRIVATE_RECORD')},o=>o.running=()=>{throw Error('PRIVATE_STDERR')},o=>o.inputs=()=>{throw Error('PRIVATE_INPUT')}]) {
  const t=cliFixture();mutate(t.options);assert.equal(await continuityMain(['prepare'],t.options),1);assert.equal(t.saved.length,0);assert.ok(!JSON.stringify(t.errors).includes('PRIVATE'))
 }
})
test('inspect command cannot write candidates or call the photo service',async()=>{
 const t=cliFixture();t.options.save=()=>assert.fail('must not write')
 assert.equal(await continuityMain(['inspect'],t.options),0);assert.equal(t.saved.length,0);assert.equal(t.logs[0].photo_recovery,'not_started')
 assert.equal(await continuityMain(['start'],t.options),1)
 const source=readFileSync(new URL('../scripts/linux-fresh/continuity-inspect.mjs',import.meta.url),'utf8')
 assert.doesNotMatch(source,/\.psqlCommand\(|\.recover\(|startPhotoService|unlinkSync|renameSync/)
})
test('continuity failure diagnostics cannot leak enrolled identifiers or raw exceptions',()=>{
 const f=fixture(),diagnostics=createDiagnostics('fresh_inspect');f.record.socket.inode='../PRIVATE'
 try{runningPlatform({...f.options,diagnostics})}catch(error){const report=JSON.parse(formatFailure(error));assert.equal(report.stage,'runtime_continuity');assert.equal(report.code,'RUNTIME_CONTINUITY_REJECTED');assert.equal(report.checks.sql_execution,'not_reached');assert.ok(!JSON.stringify(report).includes('PRIVATE'))}
 assert.ok(historicalEvidence(f.policy,f.approval,f.read).database)
})
test('existing reviewed-code closure automatically binds the new continuity dependency',async()=>{
 const {reviewInventory,reviewDigest}=await import('../scripts/linux-acceptance/review.mjs')
 const path='scripts/linux-fresh/continuity.mjs'
 assert.ok(reviewInventory().includes(path))
 const baseline=reviewDigest()
 assert.notEqual(reviewDigest({read:p=>{const bytes=readFileSync(new URL('../'+p,import.meta.url));return p===path?Buffer.concat([bytes,Buffer.from('\n// fake offline change\n')]):bytes}}),baseline)
})

test('Docker null and empty port bindings both represent no published port, not an unknown identity',()=>{
 const f=fixture();f.inventory.containers[0].Ports=null
 assert.deepEqual(resourceSnapshot(f.inventory),f.record.resources)
 for(const value of [undefined,[], 'unknown']){f.inventory.containers[0].Ports=value;assert.throws(()=>resourceSnapshot(f.inventory))}
})
test('observing new IDs never accepts unsafe mounts or symlinked paths',()=>{
 const f=fixture(),socket=()=>({isSocket:()=>true,uid:0n,mode:0o660n,dev:3n,ino:9n})
 for(const text of [mountinfo.replace('ext4 /dev/home','ntfs3 /dev/home'),mountinfo.replace('8:6 / /home','8:6 /redirect /home'),mountinfo+'21 1 8:6 / /alias rw - ext4 /dev/home rw\n',mountinfo+`22 20 8:7 / ${ROOT}/.local rw - ext4 /dev/foreign rw\n`])assert.throws(()=>observedContinuity(f.policy,f.approval,f.read,{mounts:parseMounts(text),socket,canonicalPathCheck:()=>{}}))
 assert.throws(()=>observedContinuity(f.policy,f.approval,f.read,{mounts,socket,canonicalPathCheck:()=>{throw Error('symlink')}}))
})
test('installed continuity uses only the fixed trusted root file and binds its complete parsed record',()=>{
 const f=fixture();let trusted=0
 const result=loadContinuity(f.policy,f.approval,f.read,{read:path=>{assert.ok(path==='/proc/self/mountinfo'||path===CONTINUITY);return path===CONTINUITY?JSON.stringify(f.record):mountinfo},trust:(path,_mounts,options)=>{assert.equal(path,CONTINUITY);assert.deepEqual(options,{mode:0o644,maxBytes:131072});trusted++}})
 assert.equal(trusted,1);assert.equal(result.digest,sha(JSON.stringify(f.record)))
})
