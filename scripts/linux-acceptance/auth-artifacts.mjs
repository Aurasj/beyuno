// Fixed, unprivileged-container metadata commands. No host helper expansion.
import assert from 'node:assert/strict'
import {validateContainer,freshTarget} from '../local-docker.mjs'
import {STATE,STAGE,SOCKET,controlledEnvironment} from '../linux-fresh/policy.mjs'
import {runChild} from '../linux-fresh/process.mjs'
import {PROJECT,API,APP,hash,freeze} from './manifest.mjs'
import {checked,checkedAsync} from './auth-diagnostics.mjs'
export const serviceKinds=Object.freeze(['db','auth','storage','kong','inbucket','rest'])
const imagePins={db:['supabase/postgres:17.11.0.004'],auth:['supabase/gotrue:v2.197.0'],storage:['supabase/storage-api:v1.82.1'],kong:['library/kong:2.8.1','kong:2.8.1'],inbucket:['axllent/mailpit:v1.31.3'],rest:['postgrest/postgrest:v16.4']}
function command(args){return {file:'/usr/bin/docker',args:['--config',STATE+'/docker','--host',SOCKET,...args],cwd:STAGE,env:controlledEnvironment()}}
export function validateService(c,kind,{diagnostics}={}){
 checked(diagnostics,'service_'+kind+'_identity',()=>validateContainer(c,freshTarget,kind))
 checked(diagnostics,'service_'+kind+'_image',()=>{
 const mirrored=c.Config.Image.startsWith('public.ecr.aws/supabase/'),image=c.Config.Image.replace(/^public\.ecr\.aws\/supabase\//,'')
 const permitted=mirrored?imagePins[kind].map(p=>p.split('/').at(-1)):imagePins[kind]
 assert.ok(permitted.includes(image),'UNREVIEWED_SERVICE_IMAGE')
 assert.match(c.Image,/^sha256:[a-f0-9]{64}$/);assert.ok(Number.isFinite(Date.parse(c.State.StartedAt)),'SERVICE_EPOCH_REQUIRED')
 })
 return checked(diagnostics,'service_'+kind+'_configuration',()=>{
 assert.ok(c.HostConfig.Privileged===false,'SERVICE_PRIVILEGE_REJECTED');assert.ok(!c.HostConfig.CapAdd?.length&&!c.HostConfig.Devices?.length,'SERVICE_CAPABILITY_REJECTED')
 assert.ok(!c.HostConfig.PidMode,'SERVICE_PID_REJECTED')
 assert.ok(c.HostConfig.IpcMode==='private','SERVICE_IPC_REJECTED')
 assert.ok(c.HostConfig.NetworkMode==='supabase_network_'+PROJECT,'SERVICE_NETWORK_REJECTED')
 const names=new Set(),env=Object.fromEntries((c.Config.Env??[]).map(v=>{const i=v.indexOf('=');assert.ok(i>0&&!names.has(v.slice(0,i)),'SERVICE_ENV_REJECTED');names.add(v.slice(0,i));return [v.slice(0,i),v.slice(i+1)]}))
 for(const key of ['NODE_OPTIONS','LD_PRELOAD','LD_LIBRARY_PATH','NODE_PATH'])assert.ok(!env[key],'SERVICE_LOADER_REJECTED')
 if(kind==='auth'){
  assert.ok(env.GOTRUE_SITE_URL===APP,'AUTH_SITE_REJECTED')
  // CLI 2.121.0 derives its Auth external URL from the API origin + /auth/v1.
  assert.ok((env.API_EXTERNAL_URL??env.GOTRUE_API_EXTERNAL_URL)===API+'/auth/v1','AUTH_API_REJECTED')
  assert.ok(env.GOTRUE_SMTP_HOST==='supabase_inbucket_'+PROJECT,'EXTERNAL_SMTP_REJECTED');assert.ok(env.GOTRUE_SMTP_PORT==='1025','AUTH_SMTP_PORT_REJECTED')
  assert.ok(!env.GOTRUE_MAILER_EMAIL_BACKGROUND_SENDING||env.GOTRUE_MAILER_EMAIL_BACKGROUND_SENDING==='false','ASYNC_MAILER_REJECTED')
  assert.ok(env.GOTRUE_MAILER_AUTOCONFIRM==='false','CONFIRMATION_REQUIRED')
  for(const [key,value] of Object.entries(env)){
   if(/^GOTRUE_HOOK_.*_ENABLED$/.test(key)&&value==='true')assert.ok(key==='GOTRUE_HOOK_BEFORE_USER_CREATED_ENABLED','UNREVIEWED_AUTH_HOOK')
   if(/^GOTRUE_MAILER_TEMPLATES_/.test(key))assert.ok(value==='','REMOTE_MAIL_TEMPLATE_REJECTED')
   if(/^GOTRUE_MAILER_NOTIFICATIONS_.*_ENABLED$/.test(key))assert.ok(value==='false','UNREVIEWED_NOTIFICATION')
  }
  if(env.GOTRUE_HOOK_BEFORE_USER_CREATED_ENABLED==='true')assert.ok(env.GOTRUE_HOOK_BEFORE_USER_CREATED_URI==='pg-functions://postgres/private/check_signup_age','AUTH_SIGNUP_HOOK_REJECTED')
 }
 if(kind==='storage'){
  assert.ok(env.STORAGE_BACKEND==='file','FILE_STORAGE_REQUIRED')
  // CLI 2.121.0 pins its file backend and project volume destination to /mnt.
  // Storage v1.82.1 prefers the nonempty canonical setting over the legacy alias.
  assert.ok((env.STORAGE_FILE_BACKEND_PATH||env.FILE_STORAGE_BACKEND_PATH)==='/mnt','STORAGE_ROOT_REJECTED')
  const mounts=c.Mounts.filter(m=>m.Destination==='/mnt')
  assert.ok(mounts.length===1,'STORAGE_MOUNT_COUNT_REJECTED');assert.ok(mounts[0].Type==='volume','STORAGE_MOUNT_TYPE_REJECTED');assert.ok(mounts[0].Name==='supabase_storage_'+PROJECT,'STORAGE_VOLUME_REJECTED')
  assert.ok(!c.Mounts.some(m=>m.Destination.startsWith('/mnt/')),'NESTED_STORAGE_MOUNT_REJECTED')
 }
 if(kind==='inbucket'){
  const ports=c.NetworkSettings.Ports?.['8025/tcp'];assert.ok(ports?.length&&ports.every(p=>p.HostPort==='56324'),'MAIL_PORT_REJECTED')
  assert.ok(!env.MP_SMTP_RELAY_CONFIG&&!env.MP_SMTP_FORWARD_CONFIG&&!env.MP_SMTP_RELAY_ALL&&!env.MP_SMTP_FORWARD_ALL,'EXTERNAL_MAIL_RELAY_REJECTED')
 }
 // Hash configuration without retaining plaintext credentials in any receipt.
 return freeze({kind,id:c.Id,imageId:c.Image,startedAt:c.State.StartedAt,configurationDigest:hash({config:c.Config,host:c.HostConfig,mounts:c.Mounts,network:c.NetworkSettings.Networks,ports:c.NetworkSettings.Ports})})
 })
}
export async function captureServices({execute=runChild,signal,diagnostics}={}){
 const result=[]
 for(const kind of serviceKinds){
  const values=await checkedAsync(diagnostics,'service_'+kind+'_inspect',async()=>{
   const raw=await execute(command(['inspect','supabase_'+kind+'_'+PROJECT]),{timeoutMs:5000,signal})
   const values=JSON.parse(raw);assert.equal(values.length,1,'AMBIGUOUS_SERVICE');return values
  })
  result.push(validateService(values[0],kind,{diagnostics}))
 }
 return freeze(result)
}
// No file contents or object keys are returned. Stop on the first non-directory.
export const storageProbeSource=`import {opendir,lstat,realpath,readFile} from 'node:fs/promises';import {createHash} from 'node:crypto';
const root='/mnt',rows=[];const initial=await lstat(root);if(!initial.isDirectory()||initial.isSymbolicLink()||await realpath(root)!==root)throw Error('root');
const mounts=(await readFile('/proc/self/mountinfo','utf8')).trim().split('\\n');for(const line of mounts){const p=line.split(' ')[4];if(p.startsWith(root+'/'))throw Error('mount');}
async function walk(path){if(rows.length>=512)throw Error('limit');const s=await lstat(path);if(!s.isDirectory()||s.isSymbolicLink()||s.dev!==initial.dev||await realpath(path)!==path)throw Error('redirect');
rows.push([path.slice(root.length),s.dev,s.ino,s.mode,s.mtimeMs,s.ctimeMs]);const d=await opendir(path);for await(const e of d){if(!e.isDirectory())return false;if(!await walk(path+'/'+e.name))return false;}return true;}
const empty=await walk(root);const final=await lstat(root);if(initial.ino!==final.ino||initial.dev!==final.dev||initial.mtimeMs!==final.mtimeMs||initial.ctimeMs!==final.ctimeMs)throw Error('race');
process.stdout.write(JSON.stringify({empty,directoryDigest:createHash('sha256').update(JSON.stringify(rows.sort())).digest('hex')}));`
export function smtpConnections(text){
 assert.ok(typeof text==='string'&&/local_address/.test(text),'SOCKET_INVENTORY_REQUIRED')
 let active=0
 for(const table of text.trim().split(/(?=\s*sl\s+local_address)/).filter(v=>v.trim())){
  const rows=table.trim().split('\n');assert.match(rows.shift(),/local_address/,'SOCKET_INVENTORY_REJECTED')
  for(const row of rows){const parts=row.trim().split(/\s+/);assert.ok(parts.length>=4,'SOCKET_INVENTORY_REJECTED')
   const local=parts[1].split(':').at(-1),remote=parts[2].split(':').at(-1),state=parts[3]
   assert.match(local,/^[a-fA-F0-9]{4}$/);assert.match(state,/^[a-fA-F0-9]{2}$/)
   if((local==='0401'||remote==='0401')&&!['0A','06'].includes(state))active++
  }
 }
 return active
}
export function createArtifactProbe({services,inspectRuntime,inspectServices=captureServices,execute=runChild}){
 async function guarded(kind,args,signal){
  const runtime=await inspectRuntime();assert.deepEqual(await inspectServices({signal}),services,'SERVICE_EPOCH_CHANGED')
  const service=services.find(s=>s.kind===kind);assert.ok(service,'SERVICE_REQUIRED')
  const output=await execute(command(['exec','--user','65534:65534','--workdir','/',service.id,...args]),{timeoutMs:5000,signal})
  assert.deepEqual(await inspectRuntime(),runtime,'RUNTIME_CHANGED');assert.deepEqual(await inspectServices({signal}),services,'SERVICE_EPOCH_CHANGED')
  return output
 }
 return Object.freeze({async storage({signal}={}){
  const value=JSON.parse(await guarded('storage',['/usr/local/bin/node','--input-type=module','-e',storageProbeSource],signal))
  assert.deepEqual(Object.keys(value).sort(),['directoryDigest','empty']);assert.equal(value.empty,true,'PHYSICAL_STORAGE_ARTIFACT_PRESENT');assert.match(value.directoryDigest,/^[a-f0-9]{64}$/)
  return value
 },async smtp({signal}={}){return smtpConnections(await guarded('inbucket',['/bin/cat','/proc/net/tcp','/proc/net/tcp6'],signal))}})
}
