import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {start,stop,cleanup,sql,setup,until,restart,q,evidence,existingReadOnly,guardResources,docker} from './io.mjs'

const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const unavailable=message=>{const error=new Error(message);error.labBlocked=true;throw error}
async function holder(text,{sync=false}={}) {
 let blocker
 if(!sync) {
  let unlocked;const lockReady=new Promise(resolve=>{unlocked=resolve})
  const done=sql("select pg_advisory_lock(243,2);select 'control_ready:'||pg_backend_pid();select pg_sleep(14);",{raw:true,onOutput:s=>{const m=/control_ready:(\d+)/.exec(s);if(m)unlocked(Number(m[1]))}})
  const pid=await Promise.race([lockReady,done.then(()=>{throw new Error('control_ended')})]);blocker={pid,done}
 }
 let ready;const signal=new Promise(resolve=>{ready=resolve})
 const done=sql(`begin;set local lock_timeout='12s';${sync?"set local synchronous_commit='remote_apply';":''}${text.replace(/select pg_sleep\([0-9.]+\);/g,'')}select 'lab_ready:'||pg_backend_pid()||':'||pg_current_xact_id();${blocker?'select pg_advisory_xact_lock(243,2);':''}commit;`,{
  raw:true,onOutput:out=>{const m=/lab_ready:(\d+):(\d+)/.exec(out);if(m)ready({pid:Number(m[1]),xid:m[2]})}})
 const identity=await Promise.race([signal,done.then(r=>{throw new Error('holder_ended_'+r.code)})])
 return {...identity,done,finish:async()=>{if(blocker){await sql(`select pg_cancel_backend(${blocker.pid});`);await blocker.done}const outcome=await done;assert.equal(outcome.code,0,'held transaction must actually commit');assert.equal(outcome.timed,false);return outcome}}
}
const fresh=async()=>{const rid=randomUUID();await sql(`select lab.stage(${q(rid)});`);return rid}
const count=rid=>sql(`select lab.authorized_count(${q(rid)});`).then(Number)
const mark=(rid,mode='committed',a=null,receipt=randomUUID(),gen=1,fence=1)=>`select lab.mark(${q(rid)},${q(mode)},${gen},${fence},${q(receipt)},${a?q(a)+'::timestamptz':'null'});`
const future=async seconds=>sql(`select (clock_timestamp()+interval '${seconds} seconds')::text;`)
const waitPast=async t=>{await until(async()=>await sql(`select clock_timestamp()>=${q(t)}::timestamptz;`)==='t',45000)}
async function syncNames(enabled) {await sql(`alter system set synchronous_standby_names=${q(enabled?'FIRST 1 (d2_missing_standby)':'')};select pg_reload_conf();`)}
const syncWaiting=pid=>until(async()=>await sql(`select exists(select 1 from pg_stat_activity where pid=${pid} and wait_event='SyncRep');`)==='t')
const releaseWait=async h=>{await sql(`select pg_cancel_backend(${h.pid});`);const r=await h.done;assert.equal(r.timed,false);return r}

export async function run() {
 const baseline=await existingReadOnly(),results=[]
 let lab,stopped
 const check=async(name,work)=>{
  const started=performance.now()
  try {const observation=await work();results.push({name,status:'passed',duration_ms:performance.now()-started,...observation})}
  catch(error){results.push({name,status:error.labBlocked?'blocked':'failed',failure:error.message,duration_ms:performance.now()-started});if(!error.labBlocked)throw error}
 }
 try {
  lab=await start();assert.notEqual(lab.system_id,baseline.database.system_id)
  await syncNames(false);await setup()
  // A rerun keeps previous evidence rows but clears only the lab model's transient veto.
  await sql('update lab.safety set revoked=false;')
  // Keep previous lab evidence, choose a new disjoint time region on every rerun.
  const intervalDate=await sql("select greatest('2042-01-01'::date,coalesce(max(upper(during))::date+3,'2042-01-01'::date)) from lab.intervals;")
  await evidence('environment.json',{baseline,lab})
  await check('whole batch MVCC: zero before COMMIT, two after; no partial publication',async()=>{
   const rid=randomUUID(),h=await holder(`select lab.stage(${q(rid)});${mark(rid)}select pg_sleep(1);`,{commit:true})
   assert.equal(await count(rid),0);await h.finish();assert.equal(await count(rid),2)
   return {before:0,after:2,independent_sessions:true}
  })
  await check('A: sampled timestamp loses scheduled time during pre-COMMIT hold',async()=>{
   const rid=await fresh(),h=await holder(mark(rid)+'select pg_sleep(1);')
   assert.equal(await count(rid),0);await wait(1000);await h.finish()
   const gap=Number(await sql(`select extract(epoch from clock_timestamp()-sampled_at)*1000 from lab.rounds where id=${q(rid)};`));assert.ok(gap>=900)
   return {gap_observation_ms:gap,native_commit_timestamp_available:await sql(`select pg_xact_commit_timestamp(arm_xid) is not null from lab.rounds where id=${q(rid)};`)==='t',d2:'counterexample'}
  })
  await check('C: confirmation transaction repeats the timestamp/visibility gap',async()=>{
   const rid=await fresh();await sql(mark(rid));const h=await holder(`select lab.confirm(${q(rid)});select pg_sleep(1);`)
   await wait(1000);await h.finish();const gap=Number(await sql(`select extract(epoch from clock_timestamp()-confirmed_at)*1000 from lab.rounds where id=${q(rid)};`));assert.ok(gap>=900)
   return {gap_observation_ms:gap,d2:'counterexample'}
  })
  await check('C: member authorization waiting for the gate starts after the stored stamp',async()=>{
   const rid=await fresh();let ready
   const signal=new Promise(r=>{ready=r})
   const writer=sql(`begin;${mark(rid)}select 'ready';select pg_sleep(1);commit;`,{onOutput:s=>{if(s.includes('ready'))ready()}})
   await signal;const observed=sql(`select lab.authorized_count(${q(rid)},clock_timestamp(),true);`)
   await writer;assert.equal(Number(await observed),2)
   const gap=Number(await sql(`select extract(epoch from clock_timestamp()-sampled_at)*1000 from lab.rounds where id=${q(rid)};`));assert.ok(gap>=900)
   return {gate_gap_observation_ms:gap,independent_sessions:true,d2:'counterexample'}
  })
  await check('real commit-stage SyncRep wait: W is available but batch is not MVCC-visible',async()=>{
   const rid=await fresh();await syncNames(true)
   try {
    const h=await holder(mark(rid),{sync:true});await syncWaiting(h.pid)
    const stamp=await sql(`select pg_xact_commit_timestamp(${q(h.xid)}::xid) is not null;`)
    assert.equal(stamp,'t');assert.equal(await count(rid),0)
    await wait(700);await releaseWait(h);assert.equal(await count(rid),2)
    const gap=Number(await sql(`select extract(epoch from clock_timestamp()-pg_xact_commit_timestamp(arm_xid))*1000 from lab.rounds where id=${q(rid)};`));assert.ok(gap>=650)
    return {wait_event:'SyncRep',commit_timestamp_before_visibility:true,gap_observation_ms:gap,local_wal_flush_stalled:false,d2:'counterexample'}
   }finally{await syncNames(false)}
  })
  await check('B positive conditional case: complete durable batch observed before A; one common scheduled interval',async()=>{
   const rid=await fresh(),a=await future(6);await sql(mark(rid,'future',a))
   const proof=JSON.parse(await sql(`with actual_clock as materialized(select clock_timestamp() t) select jsonb_build_object('observed_before_a',t<activation_at,'commit_before_a',pg_xact_commit_timestamp(arm_xid)<activation_at,'authorized_before_a',lab.authorized_count(id,t)) from lab.rounds cross join actual_clock where id=${q(rid)};`))
   assert.equal(proof.observed_before_a,true);assert.equal(proof.authorized_before_a,0)
   await waitPast(a);assert.equal(await count(rid),2)
   assert.equal(await sql(`select extract(epoch from (((activation_at at time zone 'UTC')+interval '24 hours') at time zone 'UTC')-activation_at)=86400 from lab.rounds where id=${q(rid)};`),'t')
   return {...proof,authorized_pairs:2,window_seconds:86400,worker_absent_at_activation:true,p_equals_a:'conditional_on_preconditions_not_measured_exactly'}
  })
  await check('B: slow pre-COMMIT arming after A is rejected by native W<A predicate',async()=>{
   const rid=await fresh(),a=await future(6),h=await holder(mark(rid,'future',a))
   await waitPast(a);await h.finish();assert.equal(await count(rid),0)
   assert.equal(await sql(`select state='future' and pg_xact_commit_timestamp(arm_xid)>=activation_at from lab.rounds where id=${q(rid)};`),'t')
   return {authorized_pairs:0,reason:'commit_stamp_after_a'}
  })
  await check('B counterexample: real commit-stage hold crosses A despite W<A',async()=>{
   const rid=await fresh(),a=await future(6);await syncNames(true)
   try {
    const h=await holder(mark(rid,'future',a),{sync:true});await syncWaiting(h.pid)
    assert.equal(await count(rid),0);await waitPast(a);assert.equal(await count(rid),0)
    await releaseWait(h);assert.equal(await count(rid),2)
    const late=Number(await sql(`select extract(epoch from clock_timestamp()-activation_at)*1000 from lab.rounds where id=${q(rid)};`));assert.ok(late>0)
    return {commit_stamp_before_a:true,authorized_only_after_a:true,late_observation_ms:late,d2:'counterexample'}
   }finally{await syncNames(false)}
  })
  await check('B: committed safety veto before A cancels the whole generation',async()=>{
   const rid=await fresh(),a=await future(6);await sql(mark(rid,'future',a));await sql('select lab.veto(1);')
   assert.equal(await sql(`select clock_timestamp()<activation_at and state='cancelled' from lab.rounds where id=${q(rid)};`),'t','veto must be independently visible before A')
   await waitPast(a);assert.equal(await count(rid),0);await sql('update lab.safety set revoked=false;')
   return {authorized_pairs:0,whole_generation_cancelled:true}
  })
  await check('B: safety admission wins the gate race; publisher waiting past A fails closed',async()=>{
   const rid=await fresh(),a=await future(6),h=await holder('select lab.veto(1);')
   const publisher=sql("begin;set local lock_timeout='12s';set application_name='d2-veto-publisher';"+mark(rid,'future',a)+'commit;',{raw:true})
   await until(async()=>await sql("select exists(select 1 from pg_stat_activity where application_name='d2-veto-publisher' and wait_event_type='Lock');")==='t')
   await waitPast(a);await h.finish()
   const r=await publisher;assert.notEqual(r.code,0);assert.match(r.stderr,/40001|22023|42501/);assert.equal(await count(rid),0)
   await sql('update lab.safety set revoked=false;')
   return {independent_sessions:true,authorization:0,veto_wins:true}
  })
  await check('post-activation safety revocation removes only the affected interaction; nominal E unchanged',async()=>{
   const rid=await fresh();await sql(mark(rid));const stamp=await sql(`select sampled_at::text from lab.rounds where id=${q(rid)};`)
   await sql('select lab.veto(1);');assert.equal(await count(rid),1);assert.equal(await sql(`select sampled_at::text from lab.rounds where id=${q(rid)};`),stamp)
   await sql('update lab.safety set revoked=false;')
   assert.equal(await count(rid),1,'clearing restriction must not reopen revoked model pairs')
   return {remaining_pairs:1,safety_qualified:true,clearance_does_not_resurrect:true}
  })
  await check('restart before A; durable staged activation does not require the lost worker',async()=>{
   const rid=await fresh(),a=await future(45);await sql(mark(rid,'future',a));const recovery=await restart()
   const before=JSON.parse(await sql(`with actual_clock as materialized(select clock_timestamp() t) select jsonb_build_object('before_a',t<activation_at,'authorized',lab.authorized_count(id,t)) from lab.rounds cross join actual_clock where id=${q(rid)};`))
   if(!before.before_a)unavailable('Positive restart-before-A precondition not met; restart crossed A. No safe P=A conclusion.')
   assert.equal(before.authorized,0)
   await waitPast(a);assert.equal(await count(rid),2)
   return {restart_exercised:true,recovery_ms:recovery,authorized_pairs:2,worker_absent:true}
  })
  await check('two publishers in independent sessions: one whole-round receipt',async()=>{
   const rid=await fresh(),receipt=randomUUID(),h=await holder(mark(rid,'committed',null,receipt)+'select pg_sleep(0.8);')
   const b=sql("set application_name='d2-publisher-b';"+mark(rid,'committed',null,randomUUID()),{raw:true})
   await until(async()=>await sql("select exists(select 1 from pg_stat_activity where application_name='d2-publisher-b' and wait_event_type='Lock');")==='t')
   await h.finish();const r=await b;assert.match(r.stderr,/40001/)
   assert.equal(await count(rid),2);assert.equal(await sql(`select receipt::text from lab.rounds where id=${q(rid)};`),receipt)
   return {independent_sessions:true,receipts:1,authorized_pairs:2}
  })
  await check('expired fence / stale proposal / lease: no marker accepted',async()=>{
   const rid=await fresh();await sql(`update lab.rounds set generation=2,fence=2 where id=${q(rid)};`)
   const r=await sql(mark(rid),{raw:true});assert.match(r.stderr,/40001/)
   await sql(`update lab.rounds set lease_until=clock_timestamp()-interval '1 second' where id=${q(rid)};`)
   const s=await sql(mark(rid,'committed',null,randomUUID(),2,2),{raw:true});assert.match(s.stderr,/40001/)
   assert.equal(await count(rid),0);return {authorized_pairs:0}
  })
  await check('lost acknowledgment / worker absence / idempotent retry preserve one receipt',async()=>{
   const rid=await fresh(),receipt=randomUUID(),statement=mark(rid,'committed',null,receipt)
   await sql(statement) // Deliberately discard acknowledgment, not a network proxy.
   assert.equal(await sql(statement),receipt);assert.equal(await count(rid),2)
   return {receipts:1,ack_discarded_at_application_boundary:true}
  })
  await check('ROLLBACK creates no authorized marker',async()=>{
   const rid=await fresh();await sql(`begin;${mark(rid)}rollback;`);assert.equal(await count(rid),0);return {authorized_pairs:0}
  })
  await check('crash during SyncRep COMMIT wait: durable unacknowledged marker recovers; retry stable',async()=>{
   const rid=await fresh(),receipt=randomUUID();await syncNames(true)
   const h=await holder(mark(rid,'committed',null,receipt),{sync:true});await syncWaiting(h.pid);assert.equal(await count(rid),0)
   const recovery=await restart({crash:true}),lost=await h.done;assert.notEqual(lost.code,0)
   await syncNames(false);assert.equal(await count(rid),2);assert.equal(await sql(mark(rid,'committed',null,receipt)),receipt)
   return {sigkill_exercised:true,commit_stage:'SyncRep_after_local_flush',acknowledgment_received:false,local_recovery_ms:recovery,receipts:1,failover_tested:false}
  })
  await check('stale round and activation past stale boundary are rejected',async()=>{
   const rid=await fresh();await sql(`update lab.rounds set stale_at=clock_timestamp()-interval '1 second' where id=${q(rid)};`)
   const r=await sql(mark(rid),{raw:true});assert.match(r.stderr,/22023/);assert.equal(await count(rid),0)
   const second=await fresh(),a=await future(5);await sql(`update lab.rounds set stale_at=clock_timestamp()+interval '3 seconds' where id=${q(second)};`)
   assert.match((await sql(mark(second,'future',a),{raw:true})).stderr,/22023/)
   return {authorized_pairs:0,future_a_past_stale_rejected:true}
  })
  await check('commit-stage stall crosses stale boundary: precommit stale check is not a visibility proof',async()=>{
   const rid=await fresh(),deadline=await future(4);await sql(`update lab.rounds set stale_at=${q(deadline)} where id=${q(rid)};`);await syncNames(true)
   try {
    const h=await holder(mark(rid),{sync:true});await syncWaiting(h.pid);assert.equal(await count(rid),0);await waitPast(deadline)
    await releaseWait(h);assert.equal(await count(rid),2)
    return {marker_accepted_before_stale:true,visible_only_after_stale:true,d2:'counterexample',production_release_enabled:false}
   }finally{await syncNames(false)}
  })
  await check('independent concurrent overlapping interval reservations: exclusion rejects second',async()=>{
   const rid=randomUUID(),other=randomUUID(),h=await holder(`insert into lab.intervals(round_id,user_id,during) values(${q(rid)},8,tstzrange(${q(intervalDate)}::date at time zone 'UTC',(${q(intervalDate)}::date+1) at time zone 'UTC','[)'));`)
   const b=sql(`insert into lab.intervals(round_id,user_id,during) values(${q(other)},8,tstzrange((${q(intervalDate)}::date+time '12:00') at time zone 'UTC',(${q(intervalDate)}::date+1+time '12:00') at time zone 'UTC','[)'));`,{raw:true})
   await until(async()=>await sql("select exists(select 1 from pg_stat_activity where query like 'insert into lab.intervals%' and wait_event_type='Lock');")==='t')
   await h.finish();assert.match((await b).stderr,/23P01/);return {independent_sessions:true,overlap_rejected:true}
  })
  await check('exact 20:00 expiry permits adjacent interval; 20:03 expiry excludes even at 20:04',async()=>{
   const r=randomUUID()
   await sql(`insert into lab.intervals(round_id,user_id,during) values(${q(r)},5,tstzrange((${q(intervalDate)}::date+time '20:00') at time zone 'Europe/Bucharest',(${q(intervalDate)}::date+1+time '20:00') at time zone 'Europe/Bucharest','[)')),
   (${q(r)},6,tstzrange((${q(intervalDate)}::date+time '20:03') at time zone 'Europe/Bucharest',(${q(intervalDate)}::date+1+time '20:03') at time zone 'Europe/Bucharest','[)'));`)
   assert.equal(await sql(`select lab.cutoff_eligible(5,${q(intervalDate)}::date+1) and not lab.cutoff_eligible(6,${q(intervalDate)}::date+1);`),'t')
   await sql(`insert into lab.intervals(round_id,user_id,during) values(gen_random_uuid(),5,tstzrange((${q(intervalDate)}::date+1+time '20:00') at time zone 'Europe/Bucharest',(${q(intervalDate)}::date+2+time '20:00') at time zone 'Europe/Bucharest','[)'));`)
   return {adjacency_allowed:true,late_cutoff_exclusion_frozen:true,old_vote_finalization:'not_implemented_in_lab'}
  })
  await check('UTC 86400 seconds across summer/winter and both DST transitions; local boundaries distinct',async()=>{
   assert.equal(await sql(`select bool_and(extract(epoch from e-p)=86400) from (select p,((p at time zone 'UTC')+interval '24 hours') at time zone 'UTC' e from unnest(array['2027-03-27 20:03 Europe/Bucharest'::timestamptz,'2027-10-30 20:03 Europe/Bucharest'::timestamptz,'2027-07-01 20:03 Europe/Bucharest'::timestamptz,'2027-01-01 20:03 Europe/Bucharest'::timestamptz]) p) t;`),'t')
   assert.equal(await sql(`select bool_and(target-cut=interval '5 minutes' and stale-target=interval '2 hours') from (select (d+time '19:55') at time zone 'Europe/Bucharest' cut,(d+time '20:00') at time zone 'Europe/Bucharest' target,(d+time '22:00') at time zone 'Europe/Bucharest' stale from unnest(array['2027-03-27'::date,'2027-03-28'::date,'2027-10-30'::date,'2027-10-31'::date]) d) t;`),'t')
   return {elapsed_seconds:86400,dst_arithmetic:true,host_clock_changed:false}
  })
  await check('deterministic clock-movement model: wall-clock steps break physical elapsed or can reopen naive predicate',async()=>{
   const rid=await fresh();await sql(mark(rid));const p=await sql(`select sampled_at::text from lab.rounds where id=${q(rid)};`)
   assert.equal(await sql(`select lab.authorized_count(${q(rid)},${q(p)}::timestamptz+interval '24 hours');`),'0')
   assert.equal(await sql(`select lab.authorized_count(${q(rid)},${q(p)}::timestamptz+interval '23 hours');`),'2')
   return {clock_model_only:true,backward_step_resurrection_counterexample:true,os_clock_changed:false,d2:'clock_assumption_required'}
  })
  await check('browser cannot bypass lab API privacy through direct tables or helpers',async()=>{
   const r=await sql('set role d2_lab_browser;select * from lab.pairs;',{raw:true});assert.match(r.stderr,/42501/)
   return {direct_access_denied:true,supabase_realtime_storage:'design_only'}
  })
  await check('finite two-pair latency/load samples: staging, arming, authorization, server execution',async()=>{
   const stages=[],arms=[],authorization=[]
   for(let i=0;i<3;i++) {
    let started=performance.now();const rid=await fresh();stages.push(performance.now()-started)
    started=performance.now();await sql(mark(rid));arms.push(performance.now()-started)
    started=performance.now();assert.equal(await count(rid),2);authorization.push(performance.now()-started)
   }
   const rid=await fresh();await sql(mark(rid))
   const plan=JSON.parse(await sql(`explain (analyze,format json) select lab.authorized_count(${q(rid)});`))[0]
   const load=JSON.parse(await sql(`select jsonb_build_object('database_bytes',pg_database_size(current_database()),'connections',(select count(*) from pg_stat_activity where datname=current_database()),'commits',xact_commit,'rollbacks',xact_rollback,'inserted_rows',tup_inserted) from pg_stat_database where datname=current_database();`))
   const resources=JSON.parse(docker(['stats','--no-stream','--format','{{json .}}','d2_atomic_lab_243_db']))
   return {staging_call_ms:stages,arming_call_ms:arms,authorization_call_ms:authorization,postgres_authorization_execution_ms:plan['Execution Time'],load,
    instantaneous_cpu:resources.CPUPerc,instantaneous_memory:resources.MemUsage,includes_docker_guard_transport:true,verified_production_capacity:false}
  })
  for(const [name,reason] of [
   ['actual local XLogFlush stall / pre-durability kill','No supported hook established; custom instrumentation needs separate approval. SyncRep is after local WAL flush.'],
   ['physical standby visibility and failover','No standby provisioned; local crash recovery is not failover.'],
   ['real host clock jumps','Docker shares the host clock; unsafe for account-bearing environment. SQL model only.'],
   ['external timestamped coordinator','Design comparison only; no external service or prototype deployed.'],
   ['exact production P / productive fairness','Not proven; all production release entry points remain disabled.']
  ])results.push({name,status:'blocked',reason})
 }finally{
  if(lab)stopped=stop()
  const after=await existingReadOnly();assert.deepEqual(after,baseline,'existing Supabase must be untouched')
  const totals=Object.fromEntries(['passed','failed','blocked'].map(s=>[s,results.filter(r=>r.status===s).length]))
  await evidence('results.json',{lab,results,totals,stopped,existing_environment_unchanged:true,production_release_enabled:false})
 }
 return {totals:Object.fromEntries(['passed','failed','blocked'].map(s=>[s,results.filter(r=>r.status===s).length])),results,lab_status:'stopped_volume_retained',existing_environment_unchanged:true,production_release_enabled:false}
}
async function main() {
 const [mode,command,...rest]=process.argv.slice(2)
 if(mode!=='--isolated-d2-lab'||rest.length||!['run','cleanup','inspect'].includes(command))throw new Error('explicit_isolated_lab_required')
 if(command==='run')console.log(JSON.stringify(await run()))
 else if(command==='cleanup'){cleanup();console.log('Only verified D2 lab resources removed; repository evidence retained.')}
 else console.log(JSON.stringify(guardResources({stopped:true})))
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(error=>{console.error('D2 lab stopped with a safe failure: '+error.message);process.exitCode=1})
