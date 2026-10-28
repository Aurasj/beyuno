// Reuse the enrolled Linux runtime and global lock. No URL, SQL or identity CLI options.
import assert from 'node:assert/strict'
import {readFileSync,mkdirSync,lstatSync,readdirSync} from 'node:fs'
import {spawn} from 'node:child_process'
import {loadEnv} from 'vite'
import {inspectFresh} from '../linux-fresh.mjs'
import {STATE,ROOT,PROJECT,rejectOverrides} from '../linux-fresh/policy.mjs'
import {canonicalPath,parseMounts,coveringMount,validateMount} from '../linux-fresh/provenance.mjs'
import {readRecord,writeRecord,acquire} from '../linux-fresh/state.mjs'
import {rejectCredentialLocation,writeRestrictedFile} from '../local-credentials.mjs'
import {runChild} from '../linux-fresh/process.mjs'
import {createDiagnostics} from '../linux-fresh/diagnostics.mjs'
import {sealSql,guardSql,validateScenario,people} from './scenario.mjs'
import {migrationLedgerSql} from './schema.mjs'
import {wallGuardSql} from './wall-time.mjs'
export const RECORD='dev-scenario.json'
export const WALL_RECORD='dev-wall-time-scenario.json'
export const DEVSTATE='/home/developer/.local/state/beyuno-linux-dev'
export function localInvocation({platform=process.platform,uid=process.getuid?.(),cwd=process.cwd(),tty=process.stdin.isTTY,env=process.env}={}) {
 assert.ok(platform==='linux'&&uid===1000&&cwd===ROOT&&tty,'local_owner_terminal_required')
 rejectOverrides(env)
 for(const key of Object.keys(env))if(/^(?:VITE_SUPABASE_|PG|RUN_LOCAL_|PHOTO_STORAGE_TEST|PHOTO_GALLERY_TEST)/.test(key))throw Error('ambient_target_override_rejected')
}
export function assertReceipts(identity,read=readRecord) {
 const smoke=read('smoke.json'),startup=read('startup.json')
 assert.equal(smoke?.status,'verified_clean','historical_clean_smoke_required')
 assert.equal(startup?.status,'started','started_runtime_required')
 for(const key of ['daemonId','containerId','policyDigest'])assert.equal(smoke[key],identity[key],'runtime_identity_changed')
 for(const key of ['daemonId','policyDigest'])assert.equal(startup[key],identity[key],'runtime_identity_changed')
 const acceptance=read('linux-e2e-state.json')?.current
 assert.ok(!acceptance||['verified_clean','cleaned_failed'].includes(acceptance.status),'pending_acceptance_blocks_development')
}
export function frontendConfig(env) {
 assert.equal(env.VITE_SUPABASE_URL,'http://127.0.0.1:56321','linux_frontend_target_required')
 const key=env.VITE_SUPABASE_PUBLISHABLE_KEY
 let publicKey=typeof key==='string'&&/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)
 if(!publicKey)try{publicKey=JSON.parse(Buffer.from(key.split('.')[1],'base64url').toString()).role==='anon'}catch{/* reject privileged or malformed keys */}
 assert.ok(publicKey,'frontend_public_key_required')
}
function privateDirectory(path) {
 const s=canonicalPath(path)
 assert.ok(s.isDirectory()&&s.uid===process.getuid()&&(s.mode&0o7777)===0o700,'private_directory_required')
}
function recordMode(s,record) {
 assert.ok([RECORD,WALL_RECORD].includes(record),'fixed_scenario_record_required')
 if(s)assert.equal(s.mode,record===WALL_RECORD?'wall-time':undefined,'scenario_record_mode_changed')
 return s
}
export function readScenario(record=RECORD) {
 recordMode(null,record)
 privateDirectory(DEVSTATE)
 const s=readRecord(record,DEVSTATE)
 return recordMode(s?validateScenario(s):null,record)
}
export function saveScenario(s,record=RECORD) {
 recordMode(validateScenario(s),record);writeRecord(record,s,{dir:DEVSTATE,exclusive:!readRecord(record,DEVSTATE)})
 const dir=credentialDirectory(s)
 try{privateDirectory(dir)}catch(e){if(e.code==='ENOENT'&&s.status==='pending'&&s.scope===null)return;throw e}
 // Per-scenario record survives the next cohort replacing the current pointer.
 writeRecord(record,s,{dir,exclusive:!readRecord(record,dir)})
}
export function credentialDirectory(s){return DEVSTATE+'/dev-scenario-'+s.id}
export function browserDirectory(s,slot) {
 assert.ok(people.some(p=>p.slot===slot),'fixed_person_required')
 return credentialDirectory(s)+'/firefox-'+slot
}
export async function prepareCredentials(s) {
 const dir=credentialDirectory(s);mkdirSync(dir,{mode:0o700});privateDirectory(dir)
 for(const user of s.users) {
  const path=dir+'/'+user.slot+'.txt'
  await writeRestrictedFile(path,`LOCAL DEVELOPMENT FIXTURE ${s.id}\nhttp://localhost:5173/login\nEmail: ${user.id}@worker-fixture.invalid\nPassword: ${user.password}\n`)
 }
}
export function assertBrowsersClosed(s,{entries=readdirSync,read=readFileSync,stat=lstatSync}={}) {
 const prefix=credentialDirectory(s)+'/firefox-'
 // Only owner processes; no environment reads, shell execution or process control.
 for(const pid of entries('/proc').filter(n=>/^\d+$/.test(n))) {
  try {
   if(stat('/proc/'+pid).uid!==1000)continue
   const args=read('/proc/'+pid+'/cmdline','utf8').split('\0')
   assert.ok(!args.some(arg=>arg.startsWith(prefix)),'close_fixture_firefox_before_cleanup')
  } catch(e){if(!['ENOENT','ESRCH'].includes(e.code))throw e}
 }
}
export function openFirefox(s,slot,launch=spawn) {
 const dir=browserDirectory(s,slot)
 try{mkdirSync(dir,{mode:0o700})}catch(e){if(e.code!=='EEXIST')throw e}
 privateDirectory(dir)
 const env={PATH:'/usr/bin:/bin',HOME:'/home/developer',LANG:'C.UTF-8'}
 for(const key of ['DISPLAY','WAYLAND_DISPLAY','XDG_RUNTIME_DIR','DBUS_SESSION_BUS_ADDRESS','XAUTHORITY'])if(process.env[key])env[key]=process.env[key]
 const child=launch('/usr/bin/firefox',['--no-remote','--profile',dir,'http://localhost:5173/login'],{env,detached:true,stdio:'ignore'})
 child.on('error',()=>{process.stderr.write('Firefox launch failed; no database action was performed.\n')});child.unref()
}
export async function liveRuntime({wallTime=false,inspect=inspectFresh,run=runChild,signal,diagnostics=createDiagnostics('linux_developer'),lifecycle={},invocation=localInvocation,directory=privateDirectory,
 checkFrontend=()=>frontendConfig(loadEnv('development',ROOT,'VITE_')),stateDirectory=prepareStateDirectory,readState=readRecord,
 read=()=>readScenario(wallTime?WALL_RECORD:RECORD),save=s=>saveScenario(s,wallTime?WALL_RECORD:RECORD),historical=readScenario,lock=acquire}={}) {
 diagnostics.check('invocation',invocation)
 diagnostics.check('local_state_permissions',()=>directory(STATE))
 diagnostics.check('frontend_config',checkFrontend)
 const {docker,migrations}=await diagnostics.checkAsync('runtime_preflight',()=>inspect(wallTime?{continuedRuntime:true}:undefined))
 diagnostics.check('runtime_receipts',()=>{
  assertReceipts(docker.identity,readState)
  if(wallTime)assert.match(docker.identity.continuityDigest,/^[a-f0-9]{64}$/,'approved_continued_runtime_required')
 })
 await diagnostics.checkAsync('state_directory',async()=>{lifecycle.stateDirectory='attempted';await stateDirectory();lifecycle.stateDirectory='verified'})
 const command=docker.psqlCommand('beyuno_linux_developer_scenario')
 return {identity:{...docker.identity,project:PROJECT,endpoint:'http://127.0.0.1:56321'},
  read,save,historical,credentials:prepareCredentials,open:openFirefox,closed:assertBrowsersClosed,
  async operation(s,action,body,{mutates=true}={}) {
   if(wallTime){
    assert.equal(s?.mode,'wall-time','wall_time_scenario_required')
    assert.ok(['wall-setup','wall-publish','wall-finalize','wall-inspect'].includes(action),'wall_time_operation_rejected')
   }
   if(s?.identity)assert.deepEqual(s.identity,this.identity,'scenario_runtime_changed')
   assert.ok(!s||!['pending','uncertain','cleaned'].includes(s.status),'scenario_requires_owner_review')
   const unlock=diagnostics.check('operation_lock',()=>{lifecycle.operationLock='acquisition_unconfirmed';const release=lock();lifecycle.operationLock='acquired';return()=>{release();lifecycle.operationLock='released'}}),prior=s?.status
   let dispatched=false
   // Re-read under the shared lock. A concurrent setup may have won after CLI parsing.
   try{if(wallTime)assert.deepEqual(this.read(),action==='wall-setup'?null:s,'scenario_changed_before_lock')}
   catch(error){unlock();throw error}
   const execute=async(sql,{readOnly=false,contract=false,creating=false}={})=>{
    // Only reviewed, internally constructed statements reach this closure.
    const input=diagnostics.check('sql_prepare',()=>{
     const guard=s?.scope?(wallTime?wallGuardSql(s,action):guardSql(s)):sealSql
     const ledger=migrationLedgerSql(migrations)
     return `begin${readOnly?' read only':''};set local lock_timeout='5s';set local statement_timeout='15s';set local transaction_timeout='20s';select pg_advisory_xact_lock(2101,1);${ledger}${creating?sealSql:guard}
     ${contract?'set local role matching_contract_worker;':''}${sql}${contract?'reset role;':''}${sealSql}commit;`
    })
    if(!readOnly)dispatched=true
    lifecycle.sqlDispatch='attempted'
    return (await diagnostics.checkAsync('sql_execution',()=>run(command,{input,timeoutMs:25000,signal}))).trim()
   }
   // SELECT of an advisory lock produces an empty row; caller JSON queries remain single-row.
   try {
    if(mutates)diagnostics.check('operation_intent',()=>{s.status='pending';s.events.push({action,status:'intent',at:new Date().toISOString()});this.save(s)})
    const result=await body(execute)
    diagnostics.check('operation_finalize',()=>{
     if(mutates){assert.notEqual(s.status,'pending','operation_completion_required');s.events.push({action,status:'completed',at:new Date().toISOString()});this.save(s)}
     unlock()
    });return result
   }catch(e){
    if(mutates){s.status=dispatched?'uncertain':prior;s.events.push({action,status:dispatched?'uncertain':'not_dispatched',at:new Date().toISOString()});this.save(s)}
    if(!dispatched)unlock() // SQL/client errors are never proof of rollback. No automatic recovery.
    throw e
   }
  },
 }
}
async function prepareStateDirectory() {
 const mounts=parseMounts(readFileSync('/proc/self/mountinfo','utf8'))
 for(const path of ['/home/developer','/home/developer/.local','/home/developer/.local/state',DEVSTATE]) {
  // Validate the covering mount before creating or traversing each location.
  validateMount(path,mounts,coveringMount(path,mounts),{subtree:path===DEVSTATE})
  if(path!=='/home/developer')try{mkdirSync(path,{mode:0o700})}catch(e){if(e.code!=='EEXIST')throw e}
  const s=canonicalPath(path);assert.ok(s.isDirectory()&&s.uid===1000&&(s.mode&0o022)===0,'private_state_parent_rejected')
 }
 privateDirectory(DEVSTATE)
 await rejectCredentialLocation(DEVSTATE)
}
