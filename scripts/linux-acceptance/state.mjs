// One atomic owner-only journal plus the EXISTING global operation lock.
// Hashes detect damage; the host owner/root remain trusted (not an adversarial UID).
import assert from 'node:assert/strict'
import {lstatSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {readRecord,writeRecord,acquire,assertOrphanedLock} from '../linux-fresh/state.mjs'
import {canonicalPath} from '../linux-fresh/provenance.mjs'
import {STATE} from '../linux-fresh/policy.mjs'
import {hash,groupById,freeze} from './manifest.mjs'
export const RECORD='linux-e2e-state.json'
const statuses=['started','baseline_verified','running','awaiting_cleanup','cleaning','verified_clean','cleaned_failed','failed','uncertain']
function noSecrets(value){
 if(value&&typeof value==='object')for(const [key,child] of Object.entries(value)){
  assert.ok(!/password|token|authorization|cookie|secret|credential|headers|body|content/i.test(key),'PRIVATE_PAYLOAD_FORBIDDEN');noSecrets(child)
 }
}
function validateRun(run){
 assert.deepEqual(Object.keys(run).sort(),['runId','lockId','group','reviewed','manifestDigest','identity','startedAt','plan','status','events'].sort(),'RUN_SCHEMA_REJECTED')
 assert.ok(run&&statuses.includes(run.status),'JOURNAL_STATUS_REJECTED');groupById(run.group)
 assert.match(run.runId,/^[a-f0-9-]{36}$/,'JOURNAL_ID_REJECTED')
 assert.match(run.lockId,/^[a-f0-9-]{36}$/,'GLOBAL_LOCK_ID_REQUIRED')
 for(const name of ['reviewed','manifestDigest'])assert.match(run[name],/^[a-f0-9]{64}$/,'REVIEW_IDENTITY_REQUIRED')
 assert.ok(Number.isFinite(Date.parse(run.startedAt)),'START_TIME_REQUIRED')
 assert.deepEqual(run.plan,Array.from({length:groupById(run.group).maxAccounts},(_,slot)=>({slot,email:`lxe2e.${run.runId}.${slot}@linux-fresh.invalid`})),'FIXTURE_PLAN_REJECTED')
 assert.ok(Array.isArray(run.events)&&run.events.length>0&&run.events.length<=2048,'JOURNAL_EVENTS_REJECTED')
 let previous='0'.repeat(64)
 for(const event of run.events){
  const {digest,...body}=event;assert.equal(body.previous,previous,'JOURNAL_CHAIN_REJECTED');assert.equal(digest,hash(body),'JOURNAL_CHAIN_REJECTED');previous=digest
  assert.ok(['start','runtime-enrolled','baseline','intent','request-intent','request-submitted','request-acknowledged','enrollment-ack','mail-evidence','mail-read','browser-closed','observed','checks','awaiting-cleanup','audit-preserved','cleanup-intent','cleanup-observed','complete','stopped'].includes(body.kind),'EVENT_REJECTED')
 }
 const last=run.events.at(-1).kind
 assert.ok(({started:['start','runtime-enrolled'],baseline_verified:['baseline'],running:['intent','request-intent','request-submitted','request-acknowledged','enrollment-ack','mail-evidence','mail-read','browser-closed','observed','checks'],awaiting_cleanup:['awaiting-cleanup'],cleaning:['audit-preserved','cleanup-intent','cleanup-observed'],verified_clean:['complete'],cleaned_failed:['complete'],failed:['stopped','browser-closed'],uncertain:['stopped','browser-closed']})[run.status].includes(last),'STATUS_EVIDENCE_REJECTED')
 if(run.status==='awaiting_cleanup')assert.deepEqual(run.events.find(e=>e.kind==='checks')?.data.checks,groupById(run.group).cases,'COMPLETE_CHECKS_REQUIRED')
 if(['verified_clean','cleaned_failed'].includes(run.status)){
  assert.ok(run.events.some(e=>e.kind==='baseline')&&run.events.at(-1).data.cleanup==='independently_verified','CLEANUP_PROOF_REQUIRED')
  assert.equal(run.events.at(-1).data.acceptancePassed,run.status==='verified_clean','ACCEPTANCE_EVIDENCE_REQUIRED')
  if(run.status==='verified_clean')assert.deepEqual(run.events.find(e=>e.kind==='checks')?.data.checks,groupById(run.group).cases,'COMPLETE_CHECKS_REQUIRED')
 }
 noSecrets(run)
 return run
}
export function validateJournal(record){
 assert.deepEqual(Object.keys(record).sort(),['schema','current','history','digest'].sort(),'JOURNAL_SCHEMA_REJECTED')
 assert.equal(record.schema,1);assert.ok(Array.isArray(record.history)&&record.history.length<=64,'JOURNAL_HISTORY_REJECTED')
 for(const run of record.history){validateRun(run);assert.ok(['verified_clean','cleaned_failed'].includes(run.status),'INCOMPLETE_HISTORY_REJECTED')}
 validateRun(record.current)
 const {digest,...body}=record;assert.equal(digest,hash(body),'JOURNAL_DIGEST_REJECTED')
 return record
}
export function createJournal({dir=STATE}={}){
 function directory(){
  const d=canonicalPath(dir);assert.ok(d.isDirectory()&&d.uid===process.getuid()&&(d.mode&0o7777)===0o700,'PRIVATE_STATE_DIRECTORY_REQUIRED')
  assert.ok(!readdirSync(dir).some(n=>n.startsWith(RECORD+'.')&&n.endsWith('.tmp')),'PARTIAL_JOURNAL_WRITE_BLOCKS_RUNS')
 }
 function read(){
  try{directory()}catch(e){if(e.code==='ENOENT')return null;throw e}
  try{assert.ok(lstatSync(join(dir,RECORD)).size<=2*1024*1024,'JOURNAL_SIZE_REJECTED')}catch(e){if(e.code==='ENOENT')return null;throw e}
  return validateJournal(readRecord(RECORD,dir))
 }
 let expected
 function save(record){
  directory();const old=read();if(expected!==undefined)assert.equal(old?.digest,expected,'JOURNAL_CHANGED')
  const {digest:unused,...body}=record;void unused
  const next={...body,digest:hash(body)};validateJournal(next)
  writeRecord(RECORD,next,{dir,exclusive:!old});expected=next.digest
  return freeze(structuredClone(next.current))
 }
 function event(kind,data,previous='0'.repeat(64)){
  noSecrets(data);const body={kind,data:structuredClone(data),previous};return {...body,digest:hash(body)}
 }
 return {
  read,
  start(meta){
   const old=read();assert.ok(!old||['verified_clean','cleaned_failed'].includes(old.current.status),'PENDING_ACCEPTANCE_BLOCKS_RUNS')
   expected=old?.digest
   const history=old?[...old.history,old.current]:[]
   return save({schema:1,history,current:{...meta,status:'started',events:[event('start',{})]}})
  },
  append(status,kind,data={}){
   assert.ok(statuses.includes(status),'JOURNAL_STATUS_REJECTED')
   const old=read();assert.ok(old&&!['verified_clean','cleaned_failed'].includes(old.current.status),'ACTIVE_RUN_REQUIRED')
   assert.ok(old.current.status!=='uncertain'||['uncertain','cleaning'].includes(status),'UNCERTAIN_RUN_BLOCKED')
   const current={...old.current,status,events:[...old.current.events,event(kind,data,old.current.events.at(-1).digest)]}
   return save({...old,current})
  },
  acquire(){
   directory();const unlock=acquire(dir),held=readRecord('operation.lock',dir)
   return {id:held.operation,assertHeld(){assert.deepEqual(readRecord('operation.lock',dir),held,'GLOBAL_LOCK_CHANGED')},release(){assert.deepEqual(readRecord('operation.lock',dir),held,'GLOBAL_LOCK_CHANGED');unlock()}}
  },
  adoptForCleanup(orphaned=assertOrphanedLock){
   directory();orphaned(dir)
   const held=readRecord('operation.lock',dir)
   assert.ok(held,'GLOBAL_LOCK_REQUIRED')
   assert.equal(held.operation,read()?.current.lockId,'ACCEPTANCE_LOCK_IDENTITY_REJECTED')
   writeRecord('recovery.lock',{pid:process.pid,purpose:'linux-e2e-exact-cleanup'},{dir,exclusive:true})
   const recovery=readRecord('recovery.lock',dir)
   const check=()=>{assert.deepEqual(readRecord('operation.lock',dir),held,'GLOBAL_LOCK_CHANGED');assert.deepEqual(readRecord('recovery.lock',dir),recovery,'RECOVERY_LOCK_CHANGED')}
   return {assertHeld:check,release:async()=>{
    check();const {unlinkSync}=await import('node:fs'),{openSync,fsyncSync,closeSync}=await import('node:fs')
    unlinkSync(join(dir,'operation.lock'));unlinkSync(join(dir,'recovery.lock'))
    const fd=openSync(dir,'r');try{fsyncSync(fd)}finally{closeSync(fd)}
   }}
  },
 }
}
