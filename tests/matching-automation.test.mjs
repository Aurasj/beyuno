import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createMatchingBackend} from '../scripts/matching-backend-adapter.mjs'
import {runDailyIteration} from '../scripts/matching-daily-runner.mjs'
test('cloud-compatible adapter uses bound arguments and restricted transactional role/timeouts',async()=>{
 const calls=[],backend=createMatchingBackend({transaction:async work=>work({async query(sql,args){calls.push({sql,args});return {rows:[{value:{status:'disabled'}}]}}})})
 assert.deepEqual(await backend.tick(),{status:'disabled'})
 assert.match(calls[0].sql,/set local role matching_contract_worker/);assert.match(calls[0].sql,/lock_timeout='5s'/)
 assert.equal(calls[1].sql,'select private.matching_automation_tick($1::uuid) as value');assert.deepEqual(calls[1].args,[null])
 await assert.rejects(backend.claim('bad',randomUUID(),'a'.repeat(64)));assert.equal(calls.length,2)
})
test('backend failure messages never forward SQL, identifiers or credentials',async()=>{
 const backend=createMatchingBackend({transaction:async()=>{throw Object.assign(Error('SECRET sql'),{code:'42501'})}})
 await assert.rejects(backend.tick(),e=>e.message==='database_42501')
})
test('duplicate/disabled/busy/terminal scheduler iterations do not solve or publish',async()=>{
 for(const status of ['disabled','waiting','busy','completed','failed','recovery_pending','history_blocked']){
  let calls=0;const result=await runDailyIteration({backend:{async tick(){return {status}},async publish(){calls++}},solve:()=>{calls++}})
  assert.equal(result.status,status);assert.equal(calls,0)
 }
 await assert.rejects(runDailyIteration({backend:{async tick(){return {status:'SECRET'}}}}),/backend_protocol/)
})
test('ready recovery replays DB ownership only with explicit release and authoritative admission hint',async()=>{
 const ready={status:'ready',round_id:randomUUID(),worker:randomUUID(),generation:2,fence:3,request_id:randomUUID(),admission_open:true},calls=[]
 const backend={async tick(){return ready},async publish(...args){calls.push(args);return {status:'completed',pair_count:0}}}
 assert.equal((await runDailyIteration({backend})).status,'prepared');assert.equal(calls.length,0)
 ready.admission_open=false;assert.equal((await runDailyIteration({backend,release:true})).status,'prepared')
 ready.admission_open=true;assert.equal((await runDailyIteration({backend,release:true})).status,'completed')
 assert.deepEqual(calls[0],[ready.round_id,ready.worker,2,3,ready.request_id])
})
