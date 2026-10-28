// Explicit continuity for the existing populated Linux runtime, never a fresh DB claim.
import assert from 'node:assert/strict'
import {readFileSync,lstatSync} from 'node:fs'
import {ROOT,PROJECT,sha,validatePolicy} from './policy.mjs'
import {canonicalPath,coveringMount,parseMounts,validateMount} from './provenance.mjs'
import {trustedRootFile,validateApproval} from './runtime-compatibility.mjs'
export const CONTINUITY='/etc/beyuno-linux-fresh-continuity.json'
const kinds=['analytics','auth','db','inbucket','kong','pg_meta','realtime','rest','storage','vector']
const exact=(value,keys)=>assert.deepEqual(Object.keys(value).sort(),[...keys].sort(),'continuity_fields_required')
const hash=value=>assert.match(value,/^[a-f0-9]{64}$/,'continuity_digest_required')
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value
const same=(a,b)=>assert.deepEqual(a,b,'continuity_identity_changed')
export function resourceSnapshot(resources) {
 const selected=resources.containers.filter(c=>c.Labels?.['com.supabase.cli.project']===PROJECT||c.Names.some(n=>n.includes(PROJECT)))
 same(selected.flatMap(c=>c.Names).sort(),kinds.map(k=>'/supabase_'+k+'_'+PROJECT).sort())
 const containers=selected.map(c=>{
  same(c.Names.length,1);same(c.Labels['com.supabase.cli.project'],PROJECT)
  hash(c.Id);assert.match(c.Image,/^sha256:[a-f0-9]{64}$/);assert.match(c.ConfigImage,/^(?:public\.ecr\.aws\/)?supabase\/[a-z0-9_-]+:[a-zA-Z0-9_.-]+$/)
  same(c.Running,true);assert.ok(Array.isArray(c.Mounts));assert.ok(c.Ports===null||c.Ports&&typeof c.Ports==='object'&&!Array.isArray(c.Ports))
  return {id:c.Id,name:c.Names[0],image:c.Image,configImage:c.ConfigImage,labelsDigest:sha(JSON.stringify(canonical(c.Labels))),mounts:c.Mounts,ports:c.Ports??{}}
 }).sort((a,b)=>a.name.localeCompare(b.name))
 same(new Set(containers.map(c=>c.id)).size,kinds.length)
 const volumes=resources.volumes.filter(v=>v.Name.includes(PROJECT)||v.Labels?.['com.supabase.cli.project']===PROJECT)
 same(volumes.map(v=>v.Name).sort(),['supabase_db_'+PROJECT,'supabase_storage_'+PROJECT].sort())
 const networks=resources.networks.filter(n=>n.Name.includes(PROJECT)||n.Labels?.['com.supabase.cli.project']===PROJECT)
 same(networks.length,1);const network=networks[0]
 same(network.Name,'supabase_network_'+PROJECT);same(network.Driver,'bridge');same(network.Scope,'local')
 hash(network.Id);same(Object.keys(network.Containers??{}).sort(),containers.map(c=>c.id).sort())
 return canonical({containers,volumes:volumes.map(v=>({name:v.Name,driver:v.Driver,options:v.Options??null,labelsDigest:sha(JSON.stringify(canonical(v.Labels))),mountpoint:v.Mountpoint})).sort((a,b)=>a.name.localeCompare(b.name)),network:{id:network.Id,name:network.Name,labelsDigest:sha(JSON.stringify(canonical(network.Labels??null)))}})
}
export function historicalEvidence(policy,approval,readState) {
 validatePolicy(policy);validateApproval(approval,policy)
 const startup=readState('startup.json'),smoke=readState('smoke.json')
 same(startup?.status,'started');same(startup.project,PROJECT);same(smoke?.status,'verified_clean')
 for(const r of [startup,smoke]){same(r.daemonId,policy.daemonId);same(r.policyDigest,sha(JSON.stringify(policy)))}
 hash(smoke.containerId);assert.ok(approval.vector,'reviewed_vector_required')
 same(readState('operation.lock'),null);same(readState('recovery.lock'),null)
 return {policy:sha(JSON.stringify(policy)),approval:sha(JSON.stringify(approval)),startup:sha(JSON.stringify(startup)),smoke:sha(JSON.stringify(smoke)),database:smoke.containerId}
}
export function validateContinuity(record,policy,approval,readState) {
 exact(record,['schema','project','populated','history','mounts','socket','resources'])
 same(record.schema,1);same(record.project,PROJECT);same(record.populated,true)
 same(record.history,historicalEvidence(policy,approval,readState))
 exact(record.mounts,Object.keys(policy.mounts))
 for(const [path,old] of Object.entries(policy.mounts)) {
  const current=record.mounts[path];exact(current,Object.keys(old))
  // The confirmed incident changed only mount ID. Even parent changes need new review.
  assert.ok(Number.isSafeInteger(current.id)&&current.id>0)
  same({...current,id:old.id},old)
 }
 exact(record.socket,['device','inode']);same(record.socket.device,approval.vector.socket.device)
 assert.match(record.socket.inode,/^[1-9][0-9]{0,19}$/)
 assert.ok(record.resources&&typeof record.resources==='object')
 const currentPolicy=validatePolicy({...policy,mounts:structuredClone(record.mounts)})
 const currentApproval={...approval,vector:{...approval.vector,socket:{...record.socket}}}
 return {policy:currentPolicy,approval:currentApproval,digest:sha(JSON.stringify(record)),record}
}
export function observedContinuity(policy,approval,readState,{mounts=parseMounts(readFileSync('/proc/self/mountinfo','utf8')),socket=()=>lstatSync('/run/docker.sock',{bigint:true}),canonicalPathCheck=canonicalPath}={}) {
 const currentMounts={}
 for(const path of Object.keys(policy.mounts)) {
  const m=coveringMount(path,mounts);validateMount(path,mounts,m,{subtree:path===ROOT});canonicalPathCheck(path)
  currentMounts[path]=structuredClone(m)
 }
 validateMount('/run/docker.sock',mounts,coveringMount('/run/docker.sock',mounts));canonicalPathCheck('/run/docker.sock')
 const s=socket();assert.ok(s.isSocket()&&s.uid===0n&&(s.mode&0o7777n)===0o660n,'continuity_socket_rejected')
 const record={schema:1,project:PROJECT,populated:true,history:historicalEvidence(policy,approval,readState),mounts:currentMounts,socket:{device:s.dev.toString(),inode:s.ino.toString()},resources:{}}
 validateContinuity(record,policy,approval,readState)
 return record
}
export function loadContinuity(policy,approval,readState,{read=readFileSync,trust=trustedRootFile}={}) {
 const mounts=parseMounts(read('/proc/self/mountinfo','utf8'))
 trust(CONTINUITY,mounts,{mode:0o644,maxBytes:131072})
 return validateContinuity(JSON.parse(read(CONTINUITY,'utf8')),policy,approval,readState)
}
