// Machine-specific, owner-reviewed policy. Never enroll observed identities automatically.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
export const ROOT='/home/developer/Projects/beyuno'
export const STAGE=ROOT+'/.local/linux-fresh'
export const STATE=ROOT+'/.local/linux-fresh-state'
export const POLICY=ROOT+'/.local/linux-fresh-policy.json'
export const CLI=ROOT+'/.local/linux-tooling/supabase-2.121.0'
export const SOCKET='unix:///run/docker.sock'
export const PROJECT='beyuno-linux-fresh'
export const VERSION='2.121.0'
export const sha=data=>createHash('sha256').update(data).digest('hex')
export function rejectOverrides(env) {
 for(const key of Object.keys(env))if(env[key]!==undefined&&(/^(DOCKER_|SUPABASE_|CONTAINERD_|BUN_|DENO_)/.test(key)||['NODE_OPTIONS','LD_PRELOAD','LD_LIBRARY_PATH','OPENAI_API_KEY','S3_HOST','S3_REGION','S3_ACCESS_KEY','S3_SECRET_KEY'].includes(key)))throw Error('ambient_runtime_override_rejected')
 assert.notEqual(env.NODE_ENV,'production','development_only')
}
export function controlledEnvironment() {
 return {PATH:'/usr/bin:/bin',HOME:STATE+'/home',XDG_CONFIG_HOME:STATE+'/home/config',XDG_CACHE_HOME:STATE+'/home/cache',TMPDIR:STATE+'/tmp',LANG:'C.UTF-8',LC_ALL:'C.UTF-8',
  DOCKER_HOST:SOCKET,DOCKER_CONFIG:STATE+'/docker',SUPABASE_PROJECT_ID:PROJECT,SUPABASE_EXPERIMENTAL_STACK:'0',SUPABASE_NO_KEYRING:'1',SUPABASE_NO_UPDATE_NOTIFIER:'1',DO_NOT_TRACK:'1'}
}
export function validatePolicy(p) {
 assert.deepEqual(Object.keys(p).sort(),['cliSha256','containerdConfigSha256','daemonId','dockerConfigSha256','mounts','schema'].sort(),'policy_fields_required')
 assert.equal(p.schema,1)
 assert.match(p.daemonId,/^[a-zA-Z0-9:-]{12,128}$/,'reviewed_daemon_id_required')
 for(const k of ['cliSha256','dockerConfigSha256','containerdConfigSha256'])assert.match(p[k],/^[a-f0-9]{64}$/,'reviewed_digest_required')
 assert.deepEqual(Object.keys(p.mounts).sort(),[ROOT,'/home/docker-data','/home/containerd-data'].sort(),'reviewed_mounts_required')
 for(const m of Object.values(p.mounts)) {
  assert.deepEqual(Object.keys(m).sort(),['id','parent','device','root','target','fs','source','options','superOptions'].sort(),'complete_mount_identity_required')
  assert.ok(Number.isInteger(m.id)&&m.id>0&&Number.isInteger(m.parent),'mount_id_required')
 }
 return p
}
export function startCommand() {
 return {file:CLI,args:['--workdir',STAGE,'start','--exclude','studio,edge-runtime'],cwd:STAGE,env:controlledEnvironment()}
}
export function validateStartCommand(value) {
 assert.deepEqual(value,startCommand(),'fixed_startup_command_required')
 return value
}
