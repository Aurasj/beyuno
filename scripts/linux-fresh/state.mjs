// Persistent local interlocks. Pending records survive SIGKILL and client disconnects.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,renameSync,unlinkSync,lstatSync,openSync,closeSync,fsyncSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {STATE} from './policy.mjs'
export function ownerFile(path) {
 const s=lstatSync(path)
 assert.ok(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&s.uid===process.getuid()&&(s.mode&0o7777)===0o600,'owner_state_file_required')
 return s
}
export function readRecord(name,dir=STATE) {
 const path=join(dir,name)
 try{ownerFile(path);return JSON.parse(readFileSync(path,'utf8'))}catch(e){if(e.code==='ENOENT')return null;throw e}
}
export function writeRecord(name,value,{dir=STATE,exclusive=false}={}) {
 const path=join(dir,name),text=JSON.stringify(value)+'\n'
 const create=(file)=>{const fd=openSync(file,'wx',0o600);try{writeFileSync(fd,text);fsyncSync(fd)}finally{closeSync(fd)}ownerFile(file)}
 if(exclusive){create(path);syncDirectory(dir);return}
 ownerFile(path)
 const temp=path+'.'+randomUUID()+'.tmp'
 create(temp);renameSync(temp,path);syncDirectory(dir)
}
function syncDirectory(dir){const fd=openSync(dir,'r');try{fsyncSync(fd)}finally{closeSync(fd)}}
export function acquire(dir=STATE) {
 const path=join(dir,'operation.lock')
 const fd=openSync(path,'wx',0o600)
 const token=randomUUID()
 try{writeFileSync(fd,JSON.stringify({pid:process.pid,operation:token})+'\n');fsyncSync(fd)}finally{closeSync(fd)}
 syncDirectory(dir)
 const release=()=>{unlinkSync(path);syncDirectory(dir)};release.token=token
 return release
}
export function assertSmokeAllowed(record) {
 assert.ok(!record||record.status==='verified_clean','rollback_unconfirmed_mutation_blocked')
}
export async function guardedSmoke(run,{dir=STATE,identity={},operation=randomUUID(),diagnostics}={}) {
 const check=(stage,fn)=>diagnostics?diagnostics.check(stage,fn):fn()
 check('smoke_eligibility',()=>assertSmokeAllowed(readRecord('smoke.json',dir)))
 const unlock=check('operation_lock',()=>acquire(dir))
 const pending={...identity,operation,applicationName:'beyuno_linux_smoke_'+operation.replaceAll('-',''),status:'rollback_unconfirmed'}
 check('smoke_receipt',()=>{const prior=readRecord('smoke.json',dir);writeRecord('smoke.json',pending,{dir,exclusive:!prior})})
 // Keep lock and pending marker for every failure, including spawn errors.
 const output=await run(pending.applicationName)
 check('rollback_proof',()=>assert.ok(output.trim().endsWith('fresh_synthetic_rollback_passed'),'rollback_unconfirmed_postcondition'))
 check('smoke_finalize',()=>{writeRecord('smoke.json',{...pending,status:'verified_clean'},{dir});unlock()})
 return pending
}
export function assertOrphanedLock(dir=STATE) {
 const lock=readRecord('operation.lock',dir)
 assert.ok(lock&&Number.isSafeInteger(lock.pid),'operation_record_required')
 try{process.kill(lock.pid,0);throw Error('operation_process_still_alive')}catch(e){if(e.code!=='ESRCH')throw e}
}
export async function verifyRecovery(run,{dir=STATE,identity={},assertLock=assertOrphanedLock,diagnostics}={}) {
 const check=(stage,fn)=>diagnostics?diagnostics.check(stage,fn):fn()
 check('recovery_identity',()=>assertLock(dir))
 const releaseRecovery=check('recovery_lock',()=>acquireRecovery(dir))
 try {
 const pending=check('recovery_identity',()=>{
  const r=readRecord('smoke.json',dir)
  assert.equal(r?.status,'rollback_unconfirmed','pending_smoke_required')
  for(const key of ['daemonId','containerId','policyDigest'])assert.equal(r[key],identity[key],'recovery_identity_changed')
  return r
 })
 const output=await run(pending.applicationName)
 check('recovery_proof',()=>assert.ok(output.trim().endsWith('fresh_read_only_clean_passed'),'cleanup_still_unconfirmed'))
 check('recovery_finalize',()=>{
  writeRecord('smoke.json',{...pending,status:'verified_clean'},{dir})
  unlinkSync(join(dir,'operation.lock'));syncDirectory(dir)
 })
 }finally{releaseRecovery()}
}
function acquireRecovery(dir){
 const path=join(dir,'recovery.lock'),fd=openSync(path,'wx',0o600)
 try{writeFileSync(fd,JSON.stringify({pid:process.pid})+'\n');fsyncSync(fd)}finally{closeSync(fd)}
 return ()=>{unlinkSync(path);syncDirectory(dir)}
}
