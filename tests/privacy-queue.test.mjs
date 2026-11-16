import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {processPrivacyQueueTick} from '../scripts/account-privacy/queue.mjs'
import {parseCloudPrivacy} from '../scripts/hosted-privacy.mjs'

const claim={request:'11111111-1111-4111-8111-111111111111',claim:'22222222-2222-4222-8222-222222222222',fence:4,attempt:1}

test('queue tick claims at most one item and records retention review, never erasure completion',async()=>{
 const events=[]
 const result=await processPrivacyQueueTick({claimNext:async()=>claim,renew:async()=>true,
  process:async(id,ctx)=>{assert.equal(id,claim.request);assert.equal(await ctx.renew(),true);ctx.onStage('finish_operational');return {state:'retention_review',erasure_complete:false}},
  complete:async()=>events.push('complete'),fail:async()=>assert.fail('unexpected failure')})
 assert.deepEqual(result,{state:'retention_review',queue_disposition:'awaiting_retention_review',erasure_complete:false,processed:1})
 assert.deepEqual(events,['complete'])
})

test('worker failure uses fixed stage and failure codes and durable retry acknowledgement',async()=>{
 let captured
 const result=await processPrivacyQueueTick({claimNext:async()=>claim,renew:async()=>true,
  process:async(_id,ctx)=>{ctx.onStage('storage_remove');throw new Error('private provider detail')},
  complete:async()=>assert.fail('unexpected completion'),fail:async(_claim,info)=>{captured=info;return {state:'retry'}}})
 assert.deepEqual(captured,{stage:'storage_remove',failure:'operation_unconfirmed'})
 assert.deepEqual(result,{state:'retry',queue_disposition:'retry_scheduled',processed:1})
 assert.equal(JSON.stringify(result).includes('private provider detail'),false)
})

test('lost lease cannot be treated as success and uncertain failure acknowledgement is explicit',async()=>{
 const result=await processPrivacyQueueTick({claimNext:async()=>claim,renew:async()=>false,
  process:async()=>({state:'retention_review',erasure_complete:false}),complete:async()=>assert.fail('lease was lost'),
  fail:async()=>{throw new Error('ack unknown')}})
 assert.deepEqual(result,{state:'unconfirmed',queue_disposition:'lease_expiry_recovery_required',processed:1})
})

test('empty poll and queue command are bounded',async()=>{
 assert.deepEqual(await processPrivacyQueueTick({claimNext:async()=>null}),{state:'idle',processed:0})
 assert.deepEqual(parseCloudPrivacy(['--process-queue']),{mode:'--process-queue'})
 assert.throws(()=>parseCloudPrivacy(['--process-queue','11111111-1111-4111-8111-111111111111']))
})

test('migration defines fencing, bounded backoff, explicit review dispositions and restricted RPCs',async()=>{
 const sql=await readFile('supabase/pending-migrations/20261116190000_privacy_deletion_queue.sql','utf8')
 for(const fragment of ['for update skip locked','lease_until','fence=fence+1','interval \'90 seconds\'','attempts>=8',
  "'retention_review'","'needs_review'","revoke all on function private.privacy_job(uuid)",
  'private.privacy_queue_assert(p_request uuid,p_claim uuid,p_fence bigint)',
  "'queue_disposition','awaiting_retention_review'", "'erasure_complete',false"]){assert.ok(sql.includes(fragment),fragment)}
 assert.equal(/erasure_complete',true/.test(sql),false)
})
