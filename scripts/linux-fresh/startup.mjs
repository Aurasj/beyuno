// A pre-start contract: no Supabase start is reachable until every read-only gate passes.
import assert from 'node:assert/strict'
import {readFileSync,readdirSync,realpathSync,lstatSync,accessSync,constants} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {dirname} from 'node:path'
import {pathToFileURL} from 'node:url'
import {ROOT,STAGE,STATE,POLICY,CLI,SOCKET,PROJECT,VERSION,sha,rejectOverrides,controlledEnvironment,validatePolicy,startCommand,validateStartCommand} from './policy.mjs'
import {parseMounts,coveringMount,validateMount,canonicalPath,readService,verifyFilesystemPaths,validateStorage,assertSafeBind} from './provenance.mjs'
import {ownerFile,readRecord,writeRecord,acquire} from './state.mjs'
import {verifyProject} from './project.mjs'
import {runChild} from './process.mjs'
import {createDiagnostics,formatFailure} from './diagnostics.mjs'
import {loadRuntimeApproval,validateVector,verifyVolumeMetadata,volumeNames} from './runtime-compatibility.mjs'
import {validateContainer,freshTarget} from '../local-docker.mjs'
import {loadContinuity,resourceSnapshot} from './continuity.mjs'
export function assertNoResources(resources) {
 assert.deepEqual(Object.keys(resources).sort(),['containers','networks','volumes'])
 for(const [kind,items] of Object.entries(resources)) {
  assert.ok(Array.isArray(items),'resource_inventory_unverifiable')
  for(const item of items) {
   const names=kind==='containers'?item.Names:[item.Name]
   assert.ok(Array.isArray(names)&&names.length&&names.every(n=>typeof n==='string'&&/^\/?[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(n))&&item.Labels&&typeof item.Labels==='object'&&!Array.isArray(item.Labels),'resource_identity_ambiguous')
   assert.ok(!names.some(n=>n.includes(PROJECT)||n.includes('dating-app')),'existing_project_resource_rejected')
   const labels=Object.entries(item.Labels).filter(([k])=>/supabase|compose.*project/i.test(k))
   assert.ok(!labels.some(([,v])=>typeof v!=='string'||v.includes(PROJECT)||v.includes('dating-app')),'existing_project_resource_rejected')
   if(kind==='containers')for(const bindings of Object.values(item.Ports??{}))for(const binding of bindings??[])assert.ok(!FRESH_PORTS.includes(Number(binding.HostPort)),'conflicting_project_port')
  }
 }
}
export function validateContextConfig(config) {
 assert.ok(config&&typeof config==='object'&&!Array.isArray(config),'docker_client_config_unverifiable')
 assert.ok(config.currentContext===undefined||config.currentContext===''||config.currentContext==='default','unintended_docker_context')
}
const FRESH_PORTS=[56320,56321,56322,56323,56324,56327,56329,8183]
export function assertPortsUnused(tables) {
 for(const table of tables) {
  const lines=table.trim().split('\n');assert.match(lines[0],/\blocal_address\b/,'listener_inventory_unverifiable')
  for(const line of lines.slice(1)) {
  const row=line.trim().split(/\s+/)
  assert.ok(row.length>=4&&/^(?:[a-f0-9]{8}|[a-f0-9]{32}):[a-f0-9]{4}$/i.test(row[1])&&/^[a-f0-9]{2}$/i.test(row[3]),'listener_inventory_unverifiable')
  if(row[3].toUpperCase()==='0A')assert.ok(!FRESH_PORTS.includes(parseInt(row[1].split(':')[1],16)),'occupied_project_port')
  }
 }
}
function command(file,args,env=controlledEnvironment(),execute=execFileSync) {
 return execute(file,args,{encoding:'utf8',env,cwd:STAGE,timeout:15000,maxBuffer:4*1024*1024,stdio:['ignore','pipe','pipe']})
}
export function readCliVersion(execute=execFileSync) {
 return command(CLI,['--version'],controlledEnvironment(),execute)
}
export function loadMachinePolicy() {
 const mounts=parseMounts(readFileSync('/proc/self/mountinfo','utf8'))
 validateMount(ROOT,mounts,coveringMount(ROOT,mounts),{subtree:true})
 canonicalPath(ROOT);canonicalPath(dirname(POLICY));canonicalPath(POLICY);ownerFile(POLICY)
 return validatePolicy(JSON.parse(readFileSync(POLICY,'utf8')))
}
export function verifySocketAccess(access=accessSync) {
 // A filesystem-only check gives EACCES its own code without parsing Docker stderr.
 // Successful access is not proof of daemon identity or API availability.
 access('/run/docker.sock',constants.W_OK)
}
export function livePlatform(policy,{running=false,diagnostics=createDiagnostics()}={}) {
 const check=(stage,run)=>diagnostics.check(stage,run)
 const systemMounts=check('storage_paths',()=>verifyFilesystemPaths(policy))
 check('runtime_permissions',()=>{
  for(const p of [ROOT,STAGE,STATE,STATE+'/docker',STATE+'/home',STATE+'/tmp',dirname(CLI)]) {
   const s=canonicalPath(p)
   assert.ok(s.isDirectory()&&s.uid===process.getuid()&&(s.mode&0o022)===0,'owner_directory_required')
  }
  for(const p of [STATE,STATE+'/docker',STATE+'/home',STATE+'/tmp'])assert.equal(lstatSync(p).mode&0o7777,0o700,'owner_runtime_directory_required')
 })
 // Ignore ambient Docker configuration for commands, but refuse an unintended selected context.
 const userConfig='/home/developer/.docker/config.json'
 check('docker_context',()=>{
  try{validateMount(userConfig,systemMounts,coveringMount(userConfig,systemMounts));canonicalPath(userConfig);validateContextConfig(JSON.parse(readFileSync(userConfig,'utf8')))}
  catch(e){if(e.code!=='ENOENT')throw e}
 })
 check('runtime_inputs',()=>{
  assert.equal(readdirSync(STATE+'/docker').length,0,'unreviewed_docker_client_input')
  if(!running)for(const name of ['home','tmp'])assert.equal(readdirSync(STATE+'/'+name).length,0,'unreviewed_private_runtime_input')
 })
 check('docker_socket',()=>{
  validateMount('/run/docker.sock',systemMounts,coveringMount('/run/docker.sock',systemMounts))
  const socket=canonicalPath('/run/docker.sock')
  assert.ok(socket.isSocket()&&socket.uid===0,'root_local_socket_required')
  verifySocketAccess()
 })
 check('system_inputs',()=>{
  for(const p of ['/etc/docker/daemon.json','/etc/containerd/config.toml','/usr/bin/docker','/usr/bin/systemctl']) {
   validateMount(p,systemMounts,coveringMount(p,systemMounts))
   const s=canonicalPath(p);assert.ok(s.uid===0&&(s.mode&0o022)===0,'trusted_system_input_required')
  }
 })
 const exec=(file,args)=>command(file,args)
 const services=check('service_metadata',()=>({docker:readService('docker',exec),containerd:readService('containerd',exec)}))
 if(!running)check('port_availability',()=>assertPortsUnused([readFileSync('/proc/net/tcp','utf8'),readFileSync('/proc/net/tcp6','utf8')]))
 const docker=args=>command('/usr/bin/docker',['--config',STATE+'/docker','--host',SOCKET,...args])
 const info=check('docker_api',()=>JSON.parse(docker(['info','--format','{{json .}}'])))
 check('daemon_identity',()=>assert.equal(info.ID,policy.daemonId,'daemon_identity_changed'))
 let facts
 const audit=check('storage_provenance',()=>{
  facts={repo:realpathSync(ROOT),mountinfo:readFileSync('/proc/self/mountinfo','utf8'),dockerConfig:readFileSync('/etc/docker/daemon.json','utf8'),containerdConfig:readFileSync('/etc/containerd/config.toml','utf8'),services,info}
  return validateStorage(facts,policy)
 })
 const versions=check('daemon_version',()=>{
  const v=JSON.parse(docker(['version','--format','{{json .Server}}']))
  assert.ok(v.Components?.some(c=>c.Name==='Engine')&&v.Components.some(c=>c.Name==='containerd'),'engine_containerd_identity_required')
  assert.equal(v.Components.find(c=>c.Name==='Engine').Version,v.Version,'ambiguous_engine_version')
  assert.equal(v.Version,info.ServerVersion,'daemon_version_changed')
  return v
 })
 const readInventory=()=>{
  const ids=docker(['container','ls','--all','--no-trunc','--quiet']).trim().split('\n').filter(Boolean)
  assert.ok(ids.every(id=>/^[a-f0-9]{64}$/.test(id)),'container_inventory_ambiguous')
  const detailed=ids.map(id=>JSON.parse(docker(['container','inspect','--format','{"Names":[{{json .Name}}],"Labels":{{json .Config.Labels}},"Ports":{{json .HostConfig.PortBindings}},"Mounts":{{json .Mounts}},"Id":{{json .Id}},"Image":{{json .Image}},"ConfigImage":{{json .Config.Image}},"Running":{{json .State.Running}}}',id])))
  const list=kind=>docker([kind,'ls','--quiet']).trim().split('\n').filter(Boolean)
  const volumeNames=list('volume'),networkIds=list('network')
  return {containers:detailed,volumes:volumeNames.length?JSON.parse(docker(['volume','inspect',...volumeNames])):[],networks:networkIds.length?JSON.parse(docker(['network','inspect',...networkIds])):[]}
 }
 return {audit:{...audit,versions:versions.Components.map(c=>({name:c.Name,version:c.Version}))},info,docker,readInventory,facts}
}
export async function preflight({env=process.env,platform=process.platform,repo=process.cwd(),lockToken,diagnostics=createDiagnostics(),loadPolicy=loadMachinePolicy,verifyInputs=verifyProject,inspectPlatform=livePlatform,readState=readRecord,cliVersion=readCliVersion,cliHash=()=>{const s=canonicalPath(CLI);assert.ok(s.isFile()&&s.uid===process.getuid()&&(s.mode&0o022)===0,'owner_cli_required');return sha(readFileSync(CLI))}}={}) {
 const check=(stage,run)=>diagnostics.check(stage,run)
 check('invocation',()=>{assert.equal(platform,'linux','linux_only');assert.equal(repo,ROOT,'fixed_repository_required')})
 check('environment',()=>rejectOverrides(env))
 const policy=check('machine_policy',()=>{const p=loadPolicy();validatePolicy(p);return p})
 await diagnostics.checkAsync('startup_inputs',verifyInputs)
 check('operation_state',()=>{
  assert.equal(readState('startup.json'),null,'previous_startup_attempt_rejected')
  const lock=readState('operation.lock')
  if(lockToken)assert.ok(lock?.pid===process.pid&&lock.operation===lockToken,'owned_operation_lock_required')
  else assert.equal(lock,null,'unconfirmed_operation_blocks_startup')
  assert.equal(readState('smoke.json'),null,'previous_database_use_rejected')
 })
 const inspected=inspectPlatform(policy,{diagnostics})
 check('daemon_identity',()=>assert.equal(inspected.info.ID,policy.daemonId,'daemon_identity_changed'))
 check('project_inventory',()=>assertNoResources(inspected.readInventory()))
 check('cli_validation',()=>{
  assert.equal(cliHash(),policy.cliSha256,'cli_binary_identity_changed')
  assert.equal(cliVersion().trim(),VERSION,'reviewed_cli_version_required')
 })
 return {policy,policyDigest:sha(JSON.stringify(policy)),inspected,command:startCommand(),diagnostics}
}
export async function launch({signal,tty=process.stdin.isTTY,gate=preflight,run=runChild,dir=STATE,diagnostics=createDiagnostics('startup')}={}) {
 const check=(stage,fn)=>diagnostics.check(stage,fn)
 check('terminal',()=>assert.ok(tty,'interactive_owner_terminal_required'))
 const checked=await diagnostics.checkAsync('initial_preflight',()=>gate({diagnostics:createDiagnostics('startup_preflight')}))
 const unlock=check('startup_lock',()=>acquire(dir))
 const final=await diagnostics.checkAsync('revalidation',()=>gate({lockToken:unlock.token,diagnostics:createDiagnostics('startup_revalidation')}))
 check('startup_command',()=>{
  assert.equal(final.policyDigest,checked.policyDigest,'policy_changed_during_startup')
  validateStartCommand(final.command)
 })
 const marker={status:'startup_unconfirmed',daemonId:checked.policy.daemonId,policyDigest:checked.policyDigest,project:PROJECT}
 check('startup_receipt',()=>writeRecord('startup.json',marker,{dir,exclusive:true}))
 await diagnostics.checkAsync('startup_execution',()=>run(final.command,{signal,timeoutMs:600000}))
 check('startup_finalize',()=>{writeRecord('startup.json',{...marker,status:'started'},{dir});unlock()})
 return {project:PROJECT,startup:'completed',database_smoke:'not_run'}
}
export function saveAudit(checked,{write=writeRecord,read=readRecord}={}) {
 const record={project:PROJECT,cliVersion:VERSION,cliSha256:checked.policy.cliSha256,policyDigest:checked.policyDigest,checkedAt:new Date().toISOString(),audit:checked.inspected.audit}
 checked.diagnostics.check('audit_write',()=>write('preflight-audit.json',record,{exclusive:!read('preflight-audit.json')}))
}
export function runningPlatform({diagnostics=createDiagnostics('fresh_smoke'),env=process.env,loadPolicy=loadMachinePolicy,inspectPlatform=livePlatform,readState=readRecord,loadApproval=loadRuntimeApproval,metadata=verifyVolumeMetadata,vectorVerifier=validateVector,continuedRuntime=false,continuityLoader=loadContinuity}={}) {
 const check=(stage,run)=>diagnostics.check(stage,run)
 check('environment',()=>rejectOverrides(env))
 const historicalPolicy=check('machine_policy',loadPolicy)
 const historicalApproval=continuedRuntime?check('runtime_approval',()=>loadApproval(historicalPolicy)):null
 const continuity=continuedRuntime?check('runtime_continuity',()=>continuityLoader(historicalPolicy,historicalApproval,readState)):null
 const policy=continuity?.policy??historicalPolicy,p=inspectPlatform(policy,{running:true,diagnostics})
 const receipt=check('startup_receipt',()=>{
  const r=readState('startup.json')
  assert.equal(r?.status,'started','verified_startup_receipt_required')
  assert.equal(r.daemonId,historicalPolicy.daemonId);assert.equal(r.policyDigest,sha(JSON.stringify(historicalPolicy)))
  return r
 })
 const approval=continuity?.approval??check('runtime_approval',()=>loadApproval(policy))
 const c=check('database_container',()=>validateContainer(JSON.parse(p.docker(['inspect','supabase_db_'+PROJECT]))[0],freshTarget))
 const mounts=parseMounts(p.facts.mountinfo)
 const resources=check('project_inventory',()=>{
  const inventory=p.readInventory()
  if(continuity)assert.deepEqual(resourceSnapshot(inventory),continuity.record.resources,'continued_project_resources_changed')
  return inventory
 })
 if(continuity)check('runtime_continuity',()=>assert.equal(c.Id,continuity.record.history.database,'continued_database_replaced'))
 check('project_mounts',()=>{
 let vectorCount=0
 for(const item of resources.containers)if(item.Labels?.['com.supabase.cli.project']===PROJECT||item.Names.some(n=>n.includes(PROJECT))) {
  assert.equal(item.Labels?.['com.supabase.cli.project'],PROJECT,'ambiguous_running_project')
  if(item.Names.includes('/supabase_vector_'+PROJECT)) {
   vectorCount++
   const vector=vectorVerifier(JSON.parse(p.docker(['inspect','supabase_vector_'+PROJECT]))[0],approval,mounts)
   assert.deepEqual(item.Names,[vector.Name]);assert.deepEqual(item.Mounts,vector.Mounts,'vector_mounts_changed_during_inspection')
   continue
  }
  for(const m of item.Mounts??[]) {
   if(m.Type==='bind')assertSafeBind(m.Source,mounts,policy)
   else {assert.ok(m.Type==='volume'&&m.Name.endsWith('_'+PROJECT),'foreign_project_volume')}
  }
 }
 assert.equal(vectorCount,approval.vector?1:0,'approved_vector_presence_changed')
 })
 check('service_containers',()=>{
 for(const kind of ['db','auth','storage','kong']) {
  const item=validateContainer(JSON.parse(p.docker(['inspect',`supabase_${kind}_${PROJECT}`]))[0],freshTarget,kind)
  for(const m of item.Mounts??[])if(m.Type==='bind')assertSafeBind(m.Source,mounts,policy)
 }
 })
 const volumes=resources.volumes.filter(v=>v.Name.includes(PROJECT)||v.Labels?.['com.supabase.cli.project']===PROJECT)
 check('volume_identity',()=>{
 assert.deepEqual(volumes.map(v=>v.Name).sort(),[...volumeNames].sort(),'fixed_project_volume_inventory_required')
 assert.ok(volumes.some(v=>v.Name==='supabase_db_'+PROJECT),'database_volume_identity_required')
 for(const volume of volumes) {
  assert.ok(volume.Name.startsWith('supabase_')&&volume.Name.endsWith('_'+PROJECT),'foreign_project_volume')
  assert.equal(volume.Driver,'local');assert.ok(!volume.Options||!Object.keys(volume.Options).length)
  assert.equal(volume.Labels?.['com.supabase.cli.project'],PROJECT)
  assert.equal(volume.Mountpoint,'/home/docker-data/volumes/'+volume.Name+'/_data','unexpected_volume_location')
  validateMount(volume.Mountpoint,mounts,policy.mounts['/home/docker-data'])
 }
 })
 // Canonical component verification is performed by the hash-pinned native helper.
 // No EACCES fallback, arbitrary path request, or repository code runs as root.
 metadata(approval,policy,{diagnostics})
 check('project_network',()=>{
 const network=resources.networks.filter(n=>n.Name==='supabase_network_'+PROJECT)
 assert.equal(network.length,1,'project_network_identity_required');assert.equal(network[0].Driver,'bridge');assert.equal(network[0].Scope,'local')
 assert.equal(c.NetworkSettings.Networks[network[0].Name].NetworkID,network[0].Id,'project_network_changed')
 })
 return {identity:{daemonId:policy.daemonId,containerId:c.Id,policyDigest:receipt.policyDigest,...(continuity?{continuityDigest:continuity.digest}: {})},psqlCommand:applicationName=>({file:'/usr/bin/docker',args:['--config',STATE+'/docker','--host',SOCKET,'exec','-i','-e','PGAPPNAME='+applicationName,c.Id,'psql','-X','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-Atq'],cwd:STAGE,env:controlledEnvironment()})}
}
export async function startupMain(args,{signal,check=preflight,start=launch,audit=saveAudit,log=console.log,error=console.error}={}) {
 const diagnostics=createDiagnostics('command')
 try{
  diagnostics.check('command',()=>assert.ok(args.length===1&&['preflight','start'].includes(args[0]),'explicit_startup_command_required'))
  if(args[0]==='start')log(JSON.stringify(await start({signal})))
  else {const p=await check();audit(p);log(JSON.stringify({preflight:'passed',project:PROJECT,cliVersion:VERSION,policyDigest:p.policyDigest,storage:'verified',supabase_started:false,auditFile:STATE+'/preflight-audit.json'}))}
  return 0
 }catch(failure){
  error(formatFailure(failure))
  error('Linux startup safety gate stopped. No reset or automatic retry is permitted. Review the owner policy and any unconfirmed operation record.')
  return 1
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const abort=new AbortController()
 process.once('SIGINT',()=>abort.abort());process.once('SIGTERM',()=>abort.abort())
 process.exitCode=await startupMain(process.argv.slice(2),{signal:abort.signal})
}
