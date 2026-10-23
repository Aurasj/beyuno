// Fixed local test operations only. No fixtures, event injection or scheduler.
import assert from 'node:assert/strict'
import {deliverOne} from './worker.mjs'
import {uuid,validateJob} from './delivery.mjs'
import {pushTransaction} from '../push-notifications.mjs'
import {sqlLiteral as q} from '../matching-worker-local-db.mjs'
import {sealSql} from '../linux-dev/scenario.mjs'

export function selection(recipient,subscription,event){
 assert.ok([recipient,subscription,event].every(uuid),'PUSH_TEST_SELECTION_REQUIRED')
 return Object.freeze({recipient,subscription,event})
}
export function parseLocalTest(args){
 const [mode,file,...ids]=args
 assert.ok(typeof file==='string'&&file.startsWith('/'),'PUSH_TEST_PRIVATE_FILE_REQUIRED')
 if(mode==='--enroll-public-key'){
  assert.equal(ids.length,0,'PUSH_TEST_ARGUMENTS_REJECTED')
  return {mode,file}
 }
 assert.ok(mode==='--send-once'&&ids.length===3,'PUSH_TEST_ARGUMENTS_REJECTED')
 return {mode,file,target:selection(...ids)}
}
const tables=['notification_config','notification_preferences','push_subscriptions','notification_view_leases','notification_events','notification_message_windows','notification_deliveries']
// Gate first: normal event creation/worker calls use the same lifecycle gate.
// These locks also exclude subscription/config/event writes not taking the gate.
const exclusion=`${sealSql}do $gate$ begin perform private.lifecycle_gate();end $gate$;
lock table ${tables.map(t=>'private.'+t).join(',')} in share row exclusive mode;`
function configCheck(publicKey,enabled){
 assert.match(publicKey,/^B[A-Za-z0-9_-]{86}$/)
 return `(select count(*) from private.notification_config)=1
 and exists(select 1 from private.notification_config where singleton and enabled=${enabled} and application_origin='http://localhost:5173'
 and ${enabled?`public_key=${q(publicKey)}`:`(public_key is null or public_key=${q(publicKey)})`})`
}
export function enrollSql(migrations,publicKey){
 return pushTransaction(migrations,`${exclusion}
 do $enroll$ begin
 if not(${configCheck(publicKey,false)}) or ${tables.slice(1).map(t=>`exists(select 1 from private.${t})`).join(' or ')}
 then raise exception 'PUSH_TEST_ENROLLMENT_REJECTED';end if;
 update private.notification_config set public_key=${q(publicKey)} where singleton and not enabled;
 if not exists(select 1 from private.notification_config where singleton and not enabled and public_key=${q(publicKey)} and application_origin='http://localhost:5173')
 then raise exception 'PUSH_TEST_ENROLLMENT_REJECTED';end if;
 end $enroll$;
 select '"public_key_enrolled_push_disabled"'::jsonb;`)
}
export function claimSql(migrations,publicKey,target){
 const {recipient,subscription,event}=selection(target.recipient,target.subscription,target.event)
 return pushTransaction(migrations,`${exclusion}
 do $scope$ begin
 if not(${configCheck(publicKey,true)})
 or (select count(*) from private.push_subscriptions)<>1
 or (select count(*) from private.notification_events)<>1
 or exists(select 1 from private.notification_deliveries)
 or exists(select 1 from private.notification_message_windows)
 or not exists(select 1 from private.notification_events e join private.push_subscriptions s on s.user_id=e.user_id
 join private.messages m on m.id::text=e.source_key and m.conversation_id=e.conversation_id and m.sender_id<>e.user_id
 where e.id=${q(event)}::uuid and e.user_id=${q(recipient)}::uuid and e.kind='message' and e.state='pending'
 and s.id=${q(subscription)}::uuid and private.push_allowed(e,s))
 then raise exception 'PUSH_TEST_QUEUE_OR_ELIGIBILITY_REJECTED';end if;
 end $scope$;
 set local role push_delivery_backend;
 do $claim$ begin perform pg_catalog.set_config('beyuno_push_test.job',coalesce(private.push_claim()::text,'null'),true);end $claim$;
 reset role;
 do $claimed$ declare j jsonb:=current_setting('beyuno_push_test.job')::jsonb;begin
 if (select count(*) from private.notification_deliveries)<>1
 or not exists(select 1 from private.notification_deliveries d where d.id=(j->>'id')::uuid and d.lease=(j->>'lease')::uuid
 and d.event_id=${q(event)}::uuid and d.subscription_id=${q(subscription)}::uuid and d.state='leased' and d.attempts=1 and d.leased_until>clock_timestamp())
 or j->>'binding' is distinct from ${q(subscription)} or (j->>'attempts')::int is distinct from 1
 then raise exception 'PUSH_TEST_CLAIM_REJECTED';end if;
 end $claimed$;
 select current_setting('beyuno_push_test.job')::jsonb;`)
}

export async function sendOnce({target,claim,database,send,signal,onStage=()=>{}}){
 selection(target.recipient,target.subscription,target.event)
 assert.ok(!signal?.aborted,'PUSH_TEST_INTERRUPTED')
 let claimed=false,job,calls=0
 const db=async(name,...args)=>{
  if(name==='push_claim'){
   assert.ok(!claimed);claimed=true;onStage('claim')
   job=validateJob(await claim())
   assert.equal(job.binding,target.subscription,'PUSH_TEST_CLAIM_REJECTED')
   assert.equal(job.attempts,1,'PUSH_TEST_PREVIOUS_ATTEMPT_REJECTED')
   return job
  }
  assert.ok(job&&args[0]===job.id&&args[1]===job.lease,'PUSH_TEST_JOB_CHANGED')
  if(name==='push_authorize'){
   assert.equal(args.length,2);onStage('authorize')
  }else{
   assert.ok(name==='push_result'&&args.length===4);onStage('record_result')
   // Normal worker retries remain unchanged. This test records retryable HTTP
   // rejections as terminal failures so a later worker cannot retry this test.
   if(args[2]==='retry')args[2]='failed'
  }
  return database(name,...args)
 }
 const state=await deliverOne(db,async candidate=>{
  assert.ok(candidate===job&&calls===0,'PUSH_TEST_SEND_LIMIT')
  calls++;onStage('sender')
  return send(candidate)
 },{signal})
 return {state:state==='retry'?'failed_retry_suppressed':state,sender_invocations:calls,provider_request_limit:1,automatic_retry:false}
}
