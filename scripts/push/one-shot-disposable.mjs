// Extends the existing nonce/ownership-checked tmpfs SQL callback only.
// No runtime adapter, VAPID file, sender, HTTP transport or scheduler is used.
import assert from 'node:assert/strict'
import {createECDH} from 'node:crypto'
import {enrollSql,claimSql,selection} from './local-test.mjs'
import {uuid} from './delivery.mjs'
import {sqlLiteral as q} from '../matching-worker-local-db.mjs'
import {pushTransaction} from '../push-notifications.mjs'

export const onceCategories=['DISABLED_KEY_ENROLLMENT','EXACT_SCOPE_AND_NO_QUEUE_DRAIN','AUTHORIZATION_AND_REVOCATION','CLAIM_ROLLBACK','COMMITTED_CLAIM_AND_REPLAY_FENCE']
const sidA='56000000-0000-4000-8000-000000000001',sidB='56000000-0000-4000-8000-000000000002'
const binding='56000000-0000-4000-8000-000000000003',other='56000000-0000-4000-8000-000000000004'
const tables=['notification_config','notification_preferences','push_subscriptions','notification_view_leases','notification_events','notification_message_windows','notification_deliveries']
// Deliberately public, deterministic offline fixture point; not local VAPID keys.
const curve=createECDH('prime256v1');curve.setPrivateKey(Buffer.alloc(32,1))
export const fixturePublicKey=curve.getPublicKey().toString('base64url')
const claims=(user,session)=>`select set_config('request.jwt.claims',${q(JSON.stringify({sub:user,role:'authenticated',session_id:session}))},true) is not null;`
export function wrapperBody(sql){
 assert.ok(sql.startsWith('begin;')&&sql.endsWith('commit;'),'PUSH_ONCE_WRAPPER_BOUNDARY_CHANGED')
 return sql.slice('begin;'.length,-'commit;'.length)
}
export function fixtureSql({a,b,cid}){
 assert.ok([a,b,cid].every(uuid))
 return `begin;
 insert into auth.sessions(id,user_id,created_at,updated_at) values
 (${q(sidA)},${q(a)},clock_timestamp(),clock_timestamp()),(${q(sidB)},${q(b)},clock_timestamp(),clock_timestamp());
 update private.notification_config set enabled=true;
 insert into private.notification_preferences(user_id,enabled,enabled_since) values(${q(b)},true,clock_timestamp()-interval '1 hour');
 ${claims(b,sidB)}set local role authenticated;
 select public.register_my_push(${q(binding)},'https://updates.push.services.mozilla.com/wpush/disposable-one-shot',${q(fixturePublicKey)},repeat('A',22)) is not null;
 reset role;${claims(a,sidA)}set local role authenticated;
 select public.send_message(${q(cid)},'Disposable one-shot SQL fixture',gen_random_uuid()) is not null;
 reset role;commit;`
}

export function checksSql(migrations,f){
 assert.ok([f.a,f.b,f.cid,f.event].every(uuid))
 const target=selection(f.b,binding,f.event),claim=wrapperBody(claimSql(migrations,fixturePublicKey,target))
 const enrollment=wrapperBody(enrollSql(migrations,fixturePublicKey))
 const deny=(label,body=claim,expected='PUSH_TEST_QUEUE_OR_ELIGIBILITY_REJECTED')=>
  `select pg_temp.push_once_denied(${q(label)},${q(body)},${q(expected)});`
 const changed=(label,change,expected)=>`savepoint changed;${change}${deny(label,claim,expected)}rollback to changed;`
 return `begin;set local statement_timeout='30s';
 create function pg_temp.push_once_digest() returns text language sql as $digest$
 select encode(sha256(convert_to(jsonb_build_array(${tables.map(t=>`(select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]') from private.${t} t)`).join(',')})::text,'UTF8')),'hex')$digest$;
 create function pg_temp.push_once_ok(label text,ok boolean) returns void language plpgsql as $ok$begin
 if ok is distinct from true then raise exception 'PUSH_ONCE_ASSERT_%',label;end if;end$ok$;
 create function pg_temp.push_once_denied(label text,statement text,expected text) returns void language plpgsql as $denied$
 declare code text;message text;before text:=pg_temp.push_once_digest();begin
 begin execute statement;exception when others then get stacked diagnostics code=returned_sqlstate,message=message_text;end;
 if code is distinct from 'P0001' or message is distinct from expected then raise exception 'PUSH_ONCE_ASSERT_%',label;end if;
 perform pg_temp.push_once_ok(label||'_ATOMIC',before=pg_temp.push_once_digest() and current_user='postgres' and current_setting('role')='none');end$denied$;
 select 'PUSH_ONCE_STEP_SCOPE';
 ${deny('WRONG_RECIPIENT',wrapperBody(claimSql(migrations,fixturePublicKey,{...target,recipient:f.a})))}
 ${deny('WRONG_SUBSCRIPTION',wrapperBody(claimSql(migrations,fixturePublicKey,{...target,subscription:other})))}
 ${deny('WRONG_EVENT',wrapperBody(claimSql(migrations,fixturePublicKey,{...target,event:other})))}
 ${deny('WRONG_KEY',wrapperBody(claimSql(migrations,'B'+'C'.repeat(86),target)))}
 ${deny('ENROLLMENT_CANNOT_RECONFIGURE',enrollment,'PUSH_TEST_ENROLLMENT_REJECTED')}
 ${changed('EXTRA_EVENT',`insert into private.notification_events(user_id,conversation_id,kind,source_key,occurred_at,expires_at)
 select user_id,conversation_id,kind,source_key||':extra',occurred_at,expires_at from private.notification_events where id=${q(f.event)};`)}
 ${changed('EXTRA_SUBSCRIPTION',`${claims(f.b,sidB)}set local role authenticated;
 select public.register_my_push(${q(other)},'https://updates.push.services.mozilla.com/wpush/disposable-extra',${q(fixturePublicKey)},repeat('A',22)) is not null;
 reset role;select set_config('request.jwt.claims','{}',true) is not null;`)}
 ${changed('PRIOR_DELIVERY',`insert into private.notification_deliveries(event_id,subscription_id) values(${q(f.event)},${q(binding)});`)}
 ${changed('PRIOR_COOLDOWN',`insert into private.notification_message_windows(user_id,conversation_id,event_id,until_at)
 values(${q(f.b)},${q(f.cid)},${q(f.event)},clock_timestamp()+interval '5 minutes');`)}
 ${changed('WRONG_LEDGER',"insert into supabase_migrations.schema_migrations values('20990101000000',array['disposable only'],'unexpected');",'PUSH_LOCAL_SCHEMA_REQUIRED')}
 select 'PUSH_ONCE_PASS_EXACT_SCOPE_AND_NO_QUEUE_DRAIN';
 select 'PUSH_ONCE_STEP_REVOCATION';
 ${changed('DISABLED',"update private.notification_config set enabled=false;")}
 ${changed('OPTED_OUT',`update private.notification_preferences set enabled=false where user_id=${q(f.b)};`)}
 ${changed('INACTIVE_SUBSCRIPTION',`update private.push_subscriptions set active=false where id=${q(binding)};`)}
 ${changed('EXPIRED_SESSION',`update auth.sessions set not_after=clock_timestamp()-interval '1 second' where id=${q(sidB)};`)}
 ${changed('REVOKED_SESSION',`delete from auth.sessions where id=${q(sidB)};`)}
 ${changed('VIEWING',`insert into private.notification_view_leases values(${q(f.b)},${q(sidB)},${q(other)},${q(f.cid)},clock_timestamp()+interval '45 seconds');`)}
 ${changed('BLOCK',`insert into private.user_blocks(blocker_id,blocked_id) values(${q(f.a)},${q(f.b)});`)}
 ${changed('END',`update private.conversations set state='closed',closed_at=clock_timestamp() where id=${q(f.cid)};`)}
 ${changed('SUSPENSION',`update private.matching_account_state set suspended_at=clock_timestamp() where user_id=${q(f.b)};`)}
 ${changed('DELETION',`insert into private.account_deletions(user_id,receipt_hash) values(${q(f.b)},repeat('6',64));`)}
 ${changed('EXPIRY',`update private.operational_test_scopes set clock_at=(select expires_at from private.daily_matches where conversation_id=${q(f.cid)}),elapsed=false
 where id=(select o.scope_id from private.operational_rounds o join private.daily_matches m on m.round_id=o.round_id where m.conversation_id=${q(f.cid)});`)}
 select 'PUSH_ONCE_PASS_AUTHORIZATION_AND_REVOCATION';
 select 'PUSH_ONCE_STEP_ROLLBACK';
 create temp table once_before as select pg_temp.push_once_digest() digest;
 savepoint claimed;
 ${claim}
 select pg_temp.push_once_ok('CLAIM_EXACT',(select count(*)=1 and bool_and(event_id=${q(f.event)}::uuid and subscription_id=${q(binding)}::uuid and state='leased' and attempts=1) from private.notification_deliveries));
 ${deny('CLAIM_CANNOT_REPLAY')}
 -- Revoke after the claim: last-moment authorize must cancel without a sender.
 insert into private.user_blocks(blocker_id,blocked_id) values(${q(f.a)},${q(f.b)});
 set local role push_delivery_backend;
 do $authorize$ begin perform set_config('push_once_test.suppressed',(not private.push_authorize((current_setting('beyuno_push_test.job')::jsonb->>'id')::uuid,
 (current_setting('beyuno_push_test.job')::jsonb->>'lease')::uuid))::text,true);end $authorize$;
 reset role;
 select pg_temp.push_once_ok('REVOKED_AFTER_CLAIM',current_setting('push_once_test.suppressed')::boolean);
 rollback to claimed;
 select pg_temp.push_once_ok('CLAIM_ROLLED_BACK',(select digest from once_before)=pg_temp.push_once_digest());
 select 'PUSH_ONCE_PASS_CLAIM_ROLLBACK';
 rollback;
 select 'PUSH_ONCE_CHECKS_PASSED';`
}

export function onceDiagnostics(error,source=''){
 const labels=[...source.matchAll(/pg_temp\.push_once_(?:ok|denied)\('([A-Z_]+)'/g)].map(m=>m[1])
 const allowed=new Set(labels.flatMap(s=>['PUSH_ONCE_ASSERT_'+s,'PUSH_ONCE_ASSERT_'+s+'_ATOMIC']))
 for(const name of ['PUSH_TEST_ENROLLMENT_REJECTED','PUSH_TEST_QUEUE_OR_ELIGIBILITY_REJECTED','PUSH_TEST_CLAIM_REJECTED','PUSH_LOCAL_SCHEMA_REQUIRED','PUSH_ONCE_RESULT_REJECTED'])allowed.add(name)
 const header=String(error?.stderr??'').match(/^(?:psql:<stdin>:\d+:[ \t]*)?ERROR:[ \t]+([A-Z0-9]{5}):[ \t]+([^\r\n]*)\r?$/m)
 const operation=String(error?.stdout??'').split(/\r?\n/).filter(s=>['PUSH_ONCE_STEP_SCOPE','PUSH_ONCE_STEP_REVOCATION','PUSH_ONCE_STEP_ROLLBACK'].includes(s)).at(-1)??'not_reached'
 return {operation,assertion:header?.[1]==='P0001'&&allowed.has(header[2])?header[2]:'PUSH_ONCE_SQL_FAILURE_UNIDENTIFIED'}
}
export async function validatePushOnce({sql:execute,migrations,stage}){
 const sql=body=>{
  try{return execute(body)}catch(error){error.pushOnceDiagnostic=onceDiagnostics(error,body);throw error}
 }
 const tests=[]
 stage('push-once-disabled-enrollment')
 for(let i=0;i<2;i++)assert.equal(JSON.parse(sql(enrollSql(migrations,fixturePublicKey))),'public_key_enrolled_push_disabled','PUSH_ONCE_ENROLLMENT_ACK')
 assert.equal(sql("select (not enabled and application_origin='http://localhost:5173')::text from private.notification_config;"),'true','PUSH_ONCE_DISABLED_CONFIG')
 tests.push('PUSH_ONCE_PASS_DISABLED_KEY_ENROLLMENT')
 stage('push-once-disposable-message-fixture')
 const f=JSON.parse(sql(`select jsonb_build_object('cid',m.conversation_id,'a',m.user_low,'b',m.user_high) from private.daily_matches m
 join private.operational_rounds o on o.round_id=m.round_id where m.state='open' and o.mode='contract_test' order by m.published_at desc limit 1;`))
 assert.ok(f&&[f.a,f.b,f.cid].every(uuid),'PUSH_ONCE_FIXTURE_PAIR')
 sql(fixtureSql(f))
 f.event=sql('select id from private.notification_events;');assert.ok(uuid(f.event),'PUSH_ONCE_EXACT_EVENT')
 stage('push-once-isolation-authorization-rollback')
 const output=sql(checksSql(migrations,f))
 assert.ok(output.endsWith('PUSH_ONCE_CHECKS_PASSED'),'PUSH_ONCE_CHECKS_ACK')
 assert.deepEqual(output.split('\n').filter(v=>/^PUSH_ONCE_PASS_[A-Z_]+$/.test(v)),onceCategories.slice(1,4).map(s=>'PUSH_ONCE_PASS_'+s),'PUSH_ONCE_CATEGORY_MISSING')
 tests.push(...onceCategories.slice(1,4).map(s=>'PUSH_ONCE_PASS_'+s))
 stage('push-once-committed-claim')
 const target=selection(f.b,binding,f.event),job=JSON.parse(sql(claimSql(migrations,fixturePublicKey,target)))
 assert.ok(uuid(job.id)&&uuid(job.lease)&&job.binding===binding&&job.attempts===1,'PUSH_ONCE_COMMITTED_JOB')
 // No sender: record an uncertain simulated outcome using the existing role.
 const result=sql(pushTransaction(migrations,`set local role push_delivery_backend;
 do $$begin if not private.push_authorize(${q(job.id)},${q(job.lease)}) or not private.push_result(${q(job.id)},${q(job.lease)},'uncertain',30)
 then raise exception 'PUSH_ONCE_RESULT_REJECTED';end if;end$$;select true;`))
 assert.equal(result,'t','PUSH_ONCE_RESULT_ACK')
 assert.equal(sql(`select (state='uncertain' and attempts=1)::text from private.notification_deliveries where id=${q(job.id)};`),'true','PUSH_ONCE_UNCERTAINTY_RECORDED')
 let rejected=false
 try{sql(claimSql(migrations,fixturePublicKey,target))}catch(error){
  rejected=/ERROR:\s+P0001:\s+PUSH_TEST_QUEUE_OR_ELIGIBILITY_REJECTED(?:\r?\n|$)/.test(String(error.stderr??''))
  if(!rejected)throw error
 }
 assert.ok(rejected,'PUSH_ONCE_COMMITTED_REPLAY_REJECTED')
 tests.push('PUSH_ONCE_PASS_COMMITTED_CLAIM_AND_REPLAY_FENCE')
 return {tests,provider_requests:0,scheduler:'not_started',liveProject:'not_accessed'}
}
