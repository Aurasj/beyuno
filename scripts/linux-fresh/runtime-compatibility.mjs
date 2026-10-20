// Additional owner approval, separate from the unchanged startup receipt/machine policy.
import assert from 'node:assert/strict'
import {readFileSync,lstatSync,statSync} from 'node:fs'
import {dirname} from 'node:path'
import {execFileSync} from 'node:child_process'
import {PROJECT,sha} from './policy.mjs'
import {canonicalPath,coveringMount,parseMounts,validateMount} from './provenance.mjs'
import {validateContainer,freshTarget} from '../local-docker.mjs'

export const APPROVAL='/etc/beyuno-linux-fresh-runtime.json'
export const HELPER='/usr/local/libexec/beyuno-linux-volume-metadata'
export const volumeNames=['supabase_db_'+PROJECT,'supabase_storage_'+PROJECT]
export const metadataPaths=['/','/home','/home/docker-data','/home/docker-data/volumes',
 ...volumeNames.flatMap(name=>['/home/docker-data/volumes/'+name,'/home/docker-data/volumes/'+name+'/_data'])]
const keys=(value,expected)=>assert.deepEqual(Object.keys(value).sort(),expected.sort(),'exact_runtime_schema_required')
const hex=value=>assert.match(value,/^[a-f0-9]{64}$/,'reviewed_runtime_digest_required')
const decimal=value=>assert.ok(typeof value==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(value),'metadata_integer_required')

export function validateApproval(record,policy) {
 keys(record,['schema','project','daemonId','policyDigest','helperSha256','vector'])
 assert.equal(record.schema,1);assert.equal(record.project,PROJECT)
 assert.equal(record.daemonId,policy.daemonId);assert.equal(record.policyDigest,sha(JSON.stringify(policy)))
 hex(record.helperSha256)
 if(record.vector!==null) {
  keys(record.vector,['containerId','imageId','socket']);hex(record.vector.containerId)
  assert.match(record.vector.imageId,/^sha256:[a-f0-9]{64}$/)
  keys(record.vector.socket,['device','inode']);decimal(record.vector.socket.device);decimal(record.vector.socket.inode)
 }
 return record
}
export function trustedRootFile(path,mounts,{mode,maxBytes=1024*1024,canonical=canonicalPath,stat=lstatSync}={}) {
 validateMount(path,mounts,coveringMount(path,mounts))
 const s=canonical(path)
 assert.ok(s.isFile()&&s.nlink===1&&s.uid===0&&(s.mode&0o022)===0&&s.size<=maxBytes,'trusted_runtime_file_required')
 if(mode!==undefined)assert.equal(s.mode&0o7777,mode,'trusted_runtime_mode_required')
 for(let p=dirname(path);;p=dirname(p)) {
  const d=stat(p);assert.ok(d.isDirectory()&&!d.isSymbolicLink()&&d.uid===0&&(d.mode&0o022)===0,'trusted_runtime_parent_required')
  if(p==='/')break
 }
}
export function loadRuntimeApproval(policy) {
 const mounts=parseMounts(readFileSync('/proc/self/mountinfo','utf8'))
 trustedRootFile(APPROVAL,mounts,{mode:0o644,maxBytes:16384})
 return validateApproval(JSON.parse(readFileSync(APPROVAL,'utf8')),policy)
}
export function validateVector(c,approval,mounts,{socketStat=()=>lstatSync('/run/docker.sock',{bigint:true}),canonical=canonicalPath}={}) {
 assert.ok(approval.vector,'vector_capability_approval_required')
 validateContainer(c,freshTarget,'vector')
 assert.equal(c.Id,approval.vector.containerId,'approved_vector_container_changed')
 assert.equal(c.Image,approval.vector.imageId,'approved_vector_image_changed')
 assert.equal(c.Config.Image,'public.ecr.aws/supabase/vector:0.58.0-alpine','reviewed_vector_image_required')
 assert.equal(c.Config.User,'');assert.equal(c.HostConfig.Privileged,false)
 assert.ok(!c.HostConfig.CapAdd||c.HostConfig.CapAdd.length===0)
 assert.deepEqual(c.HostConfig.Devices,[]);assert.equal(c.HostConfig.PidMode,'')
 assert.equal(c.HostConfig.IpcMode,'private');assert.equal(c.HostConfig.NetworkMode,'supabase_network_'+PROJECT)
 assert.equal(c.Mounts.length,1,'single_vector_socket_mount_required')
 const m=c.Mounts[0]
 assert.equal(m.Type,'bind');assert.equal(m.Source,'/run/docker.sock');assert.equal(m.Destination,'/var/run/docker.sock')
 assert.equal(m.RW,false);assert.equal(m.Mode,'ro');assert.equal(m.Propagation,'rprivate')
 validateMount(m.Source,mounts,coveringMount(m.Source,mounts));canonical(m.Source)
 const s=socketStat()
 assert.ok(s.isSocket()&&s.uid===0n&&(s.mode&0o7777n)===0o660n,'approved_socket_identity_required')
 assert.equal(s.dev.toString(),approval.vector.socket.device);assert.equal(s.ino.toString(),approval.vector.socket.inode)
 return c
}
export function validateVolumeMetadata(record,mounts,policy,namespace,{accessibleStat=path=>lstatSync(path,{bigint:true})}={}) {
 keys(record,['schema','namespace','paths']);assert.equal(record.schema,1)
 keys(record.namespace,['device','inode']);assert.deepEqual(record.namespace,namespace,'metadata_mount_namespace_changed')
 assert.ok(Array.isArray(record.paths));assert.equal(record.paths.length,metadataPaths.length)
 assert.deepEqual(record.paths.map(p=>p.path),metadataPaths,'fixed_metadata_paths_required')
 for(const item of record.paths) {
  keys(item,['path','device','inode','mountId','mode','uid','gid']);decimal(item.inode)
  for(const field of ['mountId','mode','uid','gid'])assert.ok(Number.isSafeInteger(item[field])&&item[field]>=0,'metadata_integer_required')
  assert.equal(item.mode&0o170000,0o040000,'metadata_directory_required')
  const expected=item.path==='/home'||item.path.startsWith('/home/')?policy.mounts['/home/docker-data']:coveringMount(item.path,mounts)
  const mount=validateMount(item.path,mounts,expected)
  assert.equal(item.mountId,mount.id,'metadata_mount_identity_changed');assert.equal(item.device,mount.device,'metadata_device_changed')
  // Compare every host-accessible component; only DAC denial delegates proof to the helper.
  try {
   const s=accessibleStat(item.path)
   assert.ok(s.isDirectory()&&!s.isSymbolicLink(),'metadata_directory_required')
   assert.equal(s.ino.toString(),item.inode);assert.equal(Number(s.mode),item.mode)
   assert.equal(Number(s.uid),item.uid);assert.equal(Number(s.gid),item.gid)
  } catch(error) {if(error.code!=='EACCES'&&error.code!=='EPERM')throw error}
 }
 return record
}
export function verifyVolumeMetadata(approval,policy,{execute=execFileSync,diagnostics,read=readFileSync,trust=trustedRootFile,namespaceStat=()=>statSync('/proc/self/ns/mnt',{bigint:true}),accessibleStat}={}) {
 const check=(stage,run)=>diagnostics?diagnostics.check(stage,run):run()
 const before=read('/proc/self/mountinfo','utf8'),mounts=parseMounts(before)
 check('metadata_helper',()=>{
  trust(HELPER,mounts,{mode:0o755});trust('/usr/bin/sudo',mounts)
  const bytes=read(HELPER)
  assert.ok(bytes.subarray(0,4).equals(Buffer.from([0x7f,0x45,0x4c,0x46])),'native_metadata_helper_required')
  assert.equal(sha(bytes),approval.helperSha256,'metadata_helper_identity_changed')
 })
 return check('volume_metadata',()=>{
 for(const path of metadataPaths)validateMount(path,mounts,path==='/home'||path.startsWith('/home/')?policy.mounts['/home/docker-data']:coveringMount(path,mounts))
 const ns=namespaceStat(),namespace={device:ns.dev.toString(),inode:ns.ino.toString()}
 const output=execute('/usr/bin/sudo',['-n','--',HELPER],{cwd:'/',env:{PATH:'/usr/bin:/bin',LANG:'C.UTF-8',LC_ALL:'C.UTF-8'},encoding:'utf8',timeout:5000,maxBuffer:32768,stdio:['ignore','pipe','pipe']})
 assert.equal(read('/proc/self/mountinfo','utf8'),before,'mounts_changed_during_metadata_verification')
 const after=namespaceStat()
 assert.equal(after.dev,ns.dev);assert.equal(after.ino,ns.ino)
 return validateVolumeMetadata(JSON.parse(output),mounts,policy,namespace,{accessibleStat})
 })
}
