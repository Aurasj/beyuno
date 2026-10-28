// Application backend adapter, not an acceptance runner. Importing it performs no I/O.
import assert from 'node:assert/strict'
import {execFile,execFileSync} from 'node:child_process'
import {inspectFresh} from '../linux-fresh.mjs'
import {readRecord} from '../linux-fresh/state.mjs'
import {STATE,STAGE,SOCKET,PROJECT,controlledEnvironment} from '../linux-fresh/policy.mjs'
import {validateContainer,freshTarget} from '../local-docker.mjs'
import {createPhotoDatabase} from './database.mjs'
import {rejectPhotoOverrides} from './targets.mjs'
import {createPrivacyDatabase} from '../account-privacy/database.mjs'

export async function createLinuxPhotoBackend({platform=process.platform,env=process.env,continuedRuntime=false,inspect=inspectFresh,readState=readRecord,inspectContainer=execFileSync,execute=execFile}={}) {
  assert.equal(platform,'linux','linux_photo_platform_required')
  rejectPhotoOverrides(env)
  // Includes policy, daemon/storage provenance, helper, Vector approval, inputs and locks.
  const {docker}=await inspect(continuedRuntime?{continuedRuntime:true}:undefined)
  const identity=docker.identity
  if(continuedRuntime)assert.match(identity.continuityDigest,/^[a-f0-9]{64}$/,'continued_photo_approval_required')
  assert.match(identity.containerId,/^[a-f0-9]{64}$/,'verified_database_identity_required')
  let unconfirmed=false
  function idle() {
    assert.ok(!unconfirmed,'photo_database_outcome_unconfirmed')
    const receipt=readState('smoke.json'),startup=readState('startup.json')
    assert.equal(receipt?.status,'verified_clean','verified_linux_smoke_required')
    for(const key of ['daemonId','containerId','policyDigest'])assert.equal(receipt[key],identity[key],'photo_runtime_identity_changed')
    assert.equal(startup?.status,'started','verified_startup_receipt_required')
    for(const key of ['daemonId','policyDigest'])assert.equal(startup[key],identity[key],'photo_runtime_identity_changed')
    assert.equal(readState('operation.lock'),null,'pending_operation_blocks_photos')
    assert.equal(readState('recovery.lock'),null,'pending_recovery_blocks_photos')
  }
  idle()
  const command=docker.psqlCommand('beyuno_linux_photo_service')
  // Retain the inspected daemon, pinned container ID and controlled environment.
  assert.deepEqual(command,{file:'/usr/bin/docker',args:['--config',STATE+'/docker','--host',SOCKET,'exec','-i','-e','PGAPPNAME=beyuno_linux_photo_service',identity.containerId,'psql','-X','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-Atq'],cwd:STAGE,env:controlledEnvironment()},'fixed_photo_database_command_required')
  command.args.push('-v','VERBOSITY=verbose')
  let storage
  try {
    storage=validateContainer(JSON.parse(inspectContainer('/usr/bin/docker',['--config',STATE+'/docker','--host',SOCKET,'inspect','supabase_storage_'+PROJECT],{
      cwd:STAGE,env:controlledEnvironment(),encoding:'utf8',timeout:10000,maxBuffer:1024*1024,stdio:['ignore','pipe','pipe'],
    }))[0],freshTarget,'storage')
  } catch {throw Error('linux_photo_storage_identity_rejected')}
  const keys=storage.Config.Env?.filter(x=>x.startsWith('SERVICE_KEY='))??[]
  assert.ok(keys.length===1&&keys[0].length>'SERVICE_KEY='.length,'local_storage_key_required')
  const key=keys[0].slice('SERVICE_KEY='.length) // Server memory only; never log or persist.
  async function query(sql,{readOnly=false}={}) {
    idle()
    return new Promise((resolve,reject)=>{
      try {
        const child=execute(command.file,command.args,{cwd:command.cwd,env:command.env,encoding:'utf8',timeout:20000,maxBuffer:1024*1024,killSignal:'SIGTERM'},(error,stdout,stderr)=>{
          if(error||unconfirmed) {
            const code=!unconfirmed&&!error?.killed&&Number.isInteger(error?.code)&&stderr?.match(/(?:ERROR|FATAL):\s+(42501|PT409|22023):/)?.[1]
            if(code)return reject(Error('database_'+code))
            // Client exit is not rollback proof. Block this adapter until explicit restart/review.
            unconfirmed=true;return reject(Error('photo_database_outcome_unconfirmed'))
          }
          const output=stdout.trim()
          try{if(output)JSON.parse(output)}catch{unconfirmed=true;return reject(Error('photo_database_outcome_unconfirmed'))}
          resolve(output)
        })
        child.stdin.once('error',()=>{unconfirmed=true;child.kill('SIGTERM')})
        child.stdin.end(`begin${readOnly?' read only':''};set local lock_timeout='5s';set local statement_timeout='15s';${sql}commit;`)
      }catch{unconfirmed=true;reject(Error('photo_database_outcome_unconfirmed'))}
    })
  }
  return {photoDb:createPhotoDatabase(query),privacyDb:createPrivacyDatabase(query),localStorageKey:()=>{idle();return key}}
}
