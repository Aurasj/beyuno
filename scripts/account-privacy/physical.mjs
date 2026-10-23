import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {validateService} from '../linux-acceptance/auth-artifacts.mjs'
import {STATE,STAGE,SOCKET,PROJECT,controlledEnvironment} from '../linux-fresh/policy.mjs'

// Exact owned-key metadata inspection only. No file bodies, unrelated object
// inventory, host filesystem privileges or file deletion. Supports reviewed local
// file backend with slash-version directories; other layouts remain pending.
export async function inspectOwnedObject(fs,parts) {
  if(!Array.isArray(parts)||parts.length!==4||parts[2]!=='private-profile-photos'
    ||!parts.slice(0,2).every(p=>typeof p==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(p))
    ||typeof parts[3]!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.jpg$/.test(parts[3]))throw Error('privacy_storage_scope_rejected')
  const root='/mnt' // Fixed CLI 2.121.0 volume root, never supplied by the caller.
  const base=await fs.lstat(root)
  if(!base.isDirectory()||base.isSymbolicLink()||await fs.realpath(root)!==root)throw Error('privacy_storage_root_rejected')
  for(const line of (await fs.readFile('/proc/self/mountinfo','utf8')).split('\n')) {
    if(line.split(' ')[4]?.startsWith(root+'/'))throw Error('privacy_storage_mount_rejected')
  }
  async function stat(p){try{return await fs.lstat(p)}catch(e){if(e.code==='ENOENT')return null;throw e}}
  let p=root
  for(const part of parts) {
    p+='/'+part
    const s=await stat(p)
    if(!s)return true
    if(s.isSymbolicLink()||s.dev!==base.dev||await fs.realpath(p)!==p)throw Error('privacy_storage_redirect_rejected')
    if(!s.isDirectory())return false
  }
  let count=0
  async function empty(path,depth=0) {
    if(++count>1000||depth>4)throw Error('privacy_storage_inventory_rejected')
    const s=await stat(path)
    if(!s)return true
    if(!s.isDirectory()||s.isSymbolicLink()||s.dev!==base.dev||await fs.realpath(path)!==path)return false
    const before={ino:s.ino,mtimeMs:s.mtimeMs,ctimeMs:s.ctimeMs}
    const d=await fs.opendir(path)
    for await(const e of d){if(!await empty(path+'/'+e.name,depth+1))return false}
    const after=await fs.lstat(path)
    if(after.ino!==before.ino||after.mtimeMs!==before.mtimeMs||after.ctimeMs!==before.ctimeMs)throw Error('privacy_storage_race')
    return true
  }
  return empty(p)
}
export function physicalProbeSource(key,bucket,tenant) {
  assert.match(key,/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.jpg$/)
  for(const part of [bucket,tenant])assert.match(part,/^[a-zA-Z0-9_-]{1,64}$/)
  return `import * as fs from 'node:fs/promises';\nconst inspect=${inspectOwnedObject.toString()};\nprocess.stdout.write(JSON.stringify({absent:await inspect(fs,${JSON.stringify([bucket,tenant,'private-profile-photos',key])})}));`
}
export function createPhysicalVerifier({execute=execFileSync,onStage=()=>{}}={}) {
  // validateService supplies fixed service/stage names; never inspect raw errors.
  const diagnostics={check(stage,run){onStage(stage);return run()}}
  function run(args){return execute('/usr/bin/docker',['--config',STATE+'/docker','--host',SOCKET,...args],{cwd:STAGE,env:controlledEnvironment(),encoding:'utf8',timeout:10000,maxBuffer:1024*1024,stdio:['ignore','pipe','pipe']})}
  function inspect(){
    onStage('storage_inspect')
    const values=JSON.parse(run(['inspect','supabase_storage_'+PROJECT]));assert.equal(values.length,1)
    const c=values[0],identity=validateService(c,'storage',{diagnostics})
    const env=Object.fromEntries(c.Config.Env.map(v=>{const i=v.indexOf('=');return [v.slice(0,i),v.slice(i+1)]}))
    onStage('storage_multitenancy')
    for(const key of ['MULTI_TENANT','IS_MULTITENANT'])assert.ok(!env[key]||env[key]==='false','privacy_multitenant_storage_rejected')
    // Match the pinned service's exact environment precedence, never guess a
    // different empty tenant when a preferred override selects the real data.
    const bucket=env.STORAGE_S3_BUCKET||env.GLOBAL_S3_BUCKET
    const tenant=env.PROJECT_REF||env.TENANT_ID||'storage-single-tenant'
    const root=env.STORAGE_FILE_BACKEND_PATH||env.FILE_STORAGE_BACKEND_PATH
    onStage('storage_location')
    assert.equal(root,'/mnt','privacy_storage_root_rejected')
    // The alternate flat -$v- layout needs its own exact-prefix inventory review.
    onStage('storage_layout');assert.ok(!env.TUS_USE_FILE_VERSION_SEPARATOR||env.TUS_USE_FILE_VERSION_SEPARATOR==='false','privacy_storage_layout_unreviewed')
    onStage('storage_namespace')
    assert.match(bucket??'',/^[a-zA-Z0-9_-]{1,64}$/,'privacy_storage_bucket_required')
    assert.match(tenant,/^[a-zA-Z0-9_-]{1,64}$/,'privacy_storage_tenant_required')
    return {identity,bucket,tenant}
  }
  return {async ready(){inspect();onStage('auth_inspect');const auth=JSON.parse(run(['inspect','supabase_auth_'+PROJECT]));assert.equal(auth.length,1);validateService(auth[0],'auth',{diagnostics})},async absent(key){
    const before=inspect()
    onStage('physical_absence')
    const value=JSON.parse(run(['exec','--user','65534:65534','--workdir','/',before.identity.id,'/usr/local/bin/node','--input-type=module','-e',physicalProbeSource(key,before.bucket,before.tenant)]))
    assert.deepEqual(inspect(),before,'privacy_storage_identity_changed')
    assert.deepEqual(Object.keys(value),['absent']);assert.equal(typeof value.absent,'boolean')
    return value.absent
  }}
}
