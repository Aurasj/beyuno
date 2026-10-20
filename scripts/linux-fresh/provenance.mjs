// Read only metadata. Never traverse a Windows mount or inspect protected volumes.
import assert from 'node:assert/strict'
import {readFileSync,realpathSync,lstatSync} from 'node:fs'
import {dirname,resolve} from 'node:path'
import {ROOT,STAGE,STATE,CLI,sha} from './policy.mjs'
const native=new Set(['ext2','ext3','ext4','xfs','btrfs','f2fs','zfs','tmpfs'])
const decode=s=>s.replace(/\\([0-7]{3})/g,(_,oct)=>String.fromCharCode(parseInt(oct,8)))
// Root covers every absolute path; adding another slash would exclude its children.
const under=(p,base)=>p===base||p.startsWith(base==='/'?'/':base+'/')
export function parseMounts(text) {
 return text.trim().split('\n').map(line=>{
  const [left,right,...extra]=line.split(' - ');assert.ok(right&&!extra.length,'mountinfo_required')
  const a=left.split(' '),b=right.split(' ')
  assert.ok(a.length>=6&&b.length===3,'mountinfo_invalid')
  return {id:Number(a[0]),parent:Number(a[1]),device:a[2],root:decode(a[3]),target:decode(a[4]),options:a[5],fs:b[0],source:decode(b[1]),superOptions:b[2]}
 })
}
export function coveringMount(path,mounts) {
 const matches=mounts.filter(m=>under(path,m.target)).sort((a,b)=>b.target.length-a.target.length)
 assert.ok(matches.length&&(!matches[1]||matches[0].target!==matches[1].target),'ambiguous_mount_identity')
 return matches[0]
}
export function validateMount(path,mounts,expected,{subtree=false}={}) {
 const ancestors=mounts.filter(m=>under(path,m.target))
 for(const m of ancestors) {
  assert.ok(native.has(m.fs),'native_linux_filesystem_required')
  const subvolume=m.fs==='btrfs'&&/(?:^|,)subvolid=\d+(?:,|$)/.test(m.superOptions)
  assert.ok(m.root==='/'||subvolume,'bind_mount_rejected')
  assert.ok(!/(?:^|,)(?:bind|rbind)(?:,|$)/.test(m.options+','+m.superOptions),'bind_mount_rejected')
  assert.ok(!mounts.some(other=>other.id!==m.id&&other.device===m.device&&other.root===m.root&&other.target!==m.target),'duplicate_mount_alias_rejected')
 }
 const actual=coveringMount(path,mounts)
 assert.deepEqual(actual,expected,'reviewed_mount_identity_changed')
 if(subtree)assert.ok(!mounts.some(m=>m.target!==path&&under(m.target,path)),'nested_mount_rejected')
 return actual
}
export function canonicalPath(path,{realpath=realpathSync,stat=lstatSync}={}) {
 assert.equal(realpath(path),path,'symlink_or_canonical_path_escape')
 for(let p=path;;p=dirname(p)) {
  const s=stat(p);assert.ok(!s.isSymbolicLink(),'symlink_component_rejected')
  if(p==='/')break
 }
 return stat(path)
}
export function validateService(name,{pid,argv,uid}) {
 assert.ok(Number.isSafeInteger(pid)&&pid>1&&uid===0,'native_root_service_required')
 const spec=name==='docker'?{exe:'/usr/bin/dockerd',flags:{'-H':['fd://','unix:///run/docker.sock'],'--host':['fd://','unix:///run/docker.sock'],'--containerd':['/run/containerd/containerd.sock'],'--config-file':['/etc/docker/daemon.json'],'--data-root':['/home/docker-data']}}:
  {exe:'/usr/bin/containerd',flags:{'--config':['/etc/containerd/config.toml'],'-c':['/etc/containerd/config.toml'],'--root':['/home/containerd-data'],'--address':['/run/containerd/containerd.sock'],'-a':['/run/containerd/containerd.sock']}}
 assert.equal(argv[0],spec.exe,'unexpected_service_executable')
 const seen=new Set()
 for(let i=1;i<argv.length;i++) {
  const [key,...rest]=argv[i].split('='),value=rest.length?rest.join('='):argv[++i]
  assert.ok(spec.flags[key]?.includes(value)&&!seen.has(key),'unexpected_service_argument');seen.add(key)
 }
 return {pid,executable:spec.exe}
}
export function validateStorage(facts,policy) {
 const mounts=parseMounts(facts.mountinfo)
 assert.equal(facts.repo,ROOT,'repository_identity_required')
 assert.equal(facts.info.OSType,'linux','native_linux_daemon_required')
 assert.equal(facts.info.ID,policy.daemonId,'daemon_identity_changed')
 assert.equal(facts.info.DockerRootDir,'/home/docker-data','docker_root_changed')
 assert.ok(!/desktop|wsl|windows/i.test(facts.info.OperatingSystem??''),'native_engine_required')
 assert.equal(sha(facts.dockerConfig),policy.dockerConfigSha256,'docker_configuration_changed')
 assert.deepEqual(JSON.parse(facts.dockerConfig),{'data-root':'/home/docker-data'},'reviewed_docker_configuration_required')
 assert.equal(sha(facts.containerdConfig),policy.containerdConfigSha256,'containerd_configuration_changed')
 const config=facts.containerdConfig.split('\n').map(s=>s.replace(/#.*/,'').trim()).filter(Boolean)
 assert.equal(config.length,2,'reviewed_containerd_configuration_required')
 assert.equal(config.filter(s=>/^version\s*=\s*2$/.test(s)).length,1)
 assert.equal(config.filter(s=>/^root\s*=\s*"\/home\/containerd-data"$/.test(s)).length,1,'containerd_root_changed')
 validateService('docker',facts.services.docker);validateService('containerd',facts.services.containerd)
 assert.notEqual(facts.services.docker.pid,facts.services.containerd.pid,'ambiguous_service_identity')
 const audit={}
 for(const path of [ROOT,'/home/docker-data','/home/containerd-data'])audit[path]=validateMount(path,mounts,policy.mounts[path],{subtree:path===ROOT})
 for(const path of [STAGE,STATE,dirname(CLI)])validateMount(path,mounts,policy.mounts[ROOT],{subtree:true})
 return {daemonId:policy.daemonId,roots:audit,services:{docker:facts.services.docker.pid,containerd:facts.services.containerd.pid}}
}
export function readService(name,exec) {
 const pid=Number(exec('/usr/bin/systemctl',['show',name+'.service','--property=MainPID','--value']).trim())
 assert.ok(Number.isSafeInteger(pid)&&pid>1,'running_service_required')
 const status=readFileSync(`/proc/${pid}/status`,'utf8')
 const uids=status.match(/^Uid:\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)$/m)
 assert.ok(uids&&uids.slice(1).every(v=>v==='0'),'root_service_identity_required')
 const argv=readFileSync(`/proc/${pid}/cmdline`,'utf8').split('\0').filter(Boolean)
 return {pid,argv,uid:0}
}
export function verifyFilesystemPaths(policy) {
 const mounts=parseMounts(readFileSync('/proc/self/mountinfo','utf8'))
 // Classify mounts BEFORE realpath/stat accesses on these locations.
 for(const p of [ROOT,'/home/docker-data','/home/containerd-data']) {
  validateMount(p,mounts,policy.mounts[p],{subtree:p===ROOT})
  const s=canonicalPath(p);assert.ok(s.isDirectory(),'native_directory_required')
 }
 for(const p of [STAGE,STATE,dirname(CLI)]) {
  validateMount(p,mounts,policy.mounts[ROOT],{subtree:true});canonicalPath(p)
 }
 return mounts
}
export function assertSafeBind(source,mounts,policy) {
 const path=resolve(source)
 assert.ok(under(path,STAGE)||under(path,STATE),'protected_data_bind_rejected')
 validateMount(path,mounts,policy.mounts[ROOT]);canonicalPath(path)
}
