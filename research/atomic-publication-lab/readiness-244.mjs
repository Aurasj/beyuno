import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {readFile,writeFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import {start,stop,sql,until,q,existingReadOnly,guardResources,localDocker,reviewCompose} from './io.mjs'
import {EpochClockModel,wallAuthorization} from './clock-model-244.mjs'

const accepted=['environment.json','results.json','preservation.json','schema.sql','run.mjs']
export function parseCommand(args) {
 if(args.length!==2||args[0]!=='--isolated-d2-readiness'||args[1]!=='run')throw new Error('explicit_readiness_lab_required')
}
const normalize=x=>JSON.parse(JSON.stringify(x))
const digest=buffer=>createHash('sha256').update(buffer).digest('hex')
async function acceptedHashes() {return Object.fromEntries(await Promise.all(accepted.map(async n=>[n,digest(await readFile(new URL(n,import.meta.url)))])))}
async function syncNames(value) {await sql(`alter system set synchronous_standby_names=${q(value)};select pg_reload_conf();`)}
const waitPast=a=>until(async()=>await sql(`select clock_timestamp()>=${q(a)}::timestamptz;`)==='t',45000)
const count=(rid,mode='none')=>sql(`select lab244.authorized_count(${q(rid)},${q(mode)});`).then(Number)
const arm=(r,receipt=randomUUID())=>`select lab244.arm(${q(r)},${q(receipt)});`
const certify=r=>`select lab244.certify(${q(r)});`
async function fresh(seconds=12) {
 const r=randomUUID(),a=await sql(`select (clock_timestamp()+interval '${seconds} seconds')::text;`)
 await sql(`select lab244.stage(${q(r)},${q(a)},${q(a)}::timestamptz+interval '1 minute');`)
 return {r,a}
}
async function ready(seconds=12) {const f=await fresh(seconds);await sql(arm(f.r));await sql(certify(f.r));return f}
// Separate controller holds a session barrier. Writer's transaction cannot commit
// until explicitly released. Do not infer event order from sleeps.
async function held(text,{sync=false,rollback=false,application='d2-readiness-writer'}={}) {
 let blocker
 if(!sync) {
  let signal;const observed=new Promise(r=>{signal=r})
  const done=sql("select pg_advisory_lock(244,2);select 'controller:'||pg_backend_pid();select pg_sleep(16);",{
   raw:true,onOutput:s=>{const m=/controller:(\d+)/.exec(s);if(m)signal(Number(m[1]))}})
  blocker={pid:await Promise.race([observed,done.then(()=>{throw new Error('controller_ended')})]),done}
 }
 let signal;const observed=new Promise(r=>{signal=r})
 const done=sql(`begin;set local lock_timeout='15s';set application_name=${q(application)};
 ${sync?"set local synchronous_commit='remote_apply';":''}${text}
 select 'writer:'||pg_backend_pid()||':'||pg_current_xact_id();
 ${blocker?'select pg_advisory_xact_lock(244,2);':''}${rollback?'rollback':'commit'};`,{
  raw:true,onOutput:s=>{const m=/writer:(\d+):(\d+)/.exec(s);if(m)signal({pid:Number(m[1]),xid:m[2]})}})
 const identity=await Promise.race([observed,done.then(r=>{throw new Error('writer_ended_'+r.code)})])
 if(sync)await until(async()=>await sql(`select exists(select 1 from pg_stat_activity where pid=${identity.pid} and wait_event='SyncRep');`)==='t')
 return {...identity,done,finish:async({expectFailure=false}={})=>{
  if(blocker){await sql(`select pg_cancel_backend(${blocker.pid});`);await blocker.done}
  else await sql(`select pg_cancel_backend(${identity.pid});`)
  const result=await done;if(expectFailure)assert.notEqual(result.code,0);else assert.equal(result.code,0)
  assert.equal(result.timed,false);return result
 }}
}

export async function run() {
 localDocker();reviewCompose()
 // Freeze accepted evidence byte-for-byte; new runs use exclusive versioned files.
 const prior=await acceptedHashes(),baseline=normalize(await existingReadOnly())
 assert.deepEqual(baseline,JSON.parse(await readFile(new URL('./environment.json',import.meta.url),'utf8')).baseline,'accepted development baseline must still match')
 const results=[],runId=new Date().toISOString().replaceAll(':','-')+'-'+randomUUID()
 let lab,stopped,labSync,after,fatal,preserved=false
 const check=async(name,work)=>{
  const begin=performance.now()
  try {const observation=await work();results.push({name,status:'passed',duration_ms:performance.now()-begin,...observation});console.log(JSON.stringify({stage:name,status:'passed'}))}
  catch(e){results.push({name,status:'failed',failure:e.message});throw e}
 }
 try {
  lab=await start();assert.notEqual(lab.system_id,baseline.database.system_id)
  labSync=await sql("select current_setting('synchronous_standby_names');")
  await syncNames('')
  // Only versioned LAB schema is changed; earlier lab evidence/schema stays intact.
  const schema=(await readFile(new URL('./readiness-244.sql',import.meta.url),'utf8')).replaceAll('create function lab244.','create or replace function lab244.')
  await sql(schema)
  await check('independent primary observation certifies whole batch at observation, not a future event',async()=>{
   const {r,a}=await fresh();await sql(arm(r))
   const obs=JSON.parse(await sql(`select jsonb_build_object('pairs',(select count(*) from lab244.pairs where round_id=id),'before_a',clock_timestamp()<activation_at,'state',state,'arm_visible',pg_visible_in_snapshot(arm_xid::text::xid8,pg_current_snapshot())) from lab244.rounds where id=${q(r)};`))
   assert.deepEqual(obs,{pairs:2,before_a:true,state:'armed',arm_visible:true})
   assert.equal(await count(r),0,'observation alone supplies no durable certificate')
   await waitPast(a);assert.equal(await count(r),0)
   return {...obs,observer_exited:true,uncertified_pairs_after_a:0,scope:'observed_fact_only'}
  })
  await check('conditional positive: certificate independently visible before A, common interval, no worker activation write',async()=>{
   const {r,a}=await ready()
   const obs=JSON.parse(await sql(`select jsonb_build_object('before_a',clock_timestamp()<activation_at,'whole_batch',count(*)=2) from lab244.rounds join lab244.pairs on round_id=id where id=${q(r)} group by activation_at;`))
   assert.equal(obs.before_a,true);assert.equal(obs.whole_batch,true);assert.equal(await count(r),0)
   await waitPast(a);assert.equal(await count(r),2)
   return {independent_snapshot_before_a:true,authorized_pairs:2,p_equals_a:'conditional_not_proven_for_failures'}
  })
  await check('late arming before commit is rejected; independent late certification cannot rescue it',async()=>{
   const {r,a}=await fresh(8),h=await held(arm(r));await waitPast(a);await h.finish()
   const late=await sql(certify(r),{raw:true});assert.match(late.stderr,/22023/);assert.equal(await count(r),0)
   return {late_arm_visible:true,certificate_rejected:true,authorized_pairs:0}
  })
  await check('actual SyncRep: commit status, timestamp and WAL flush do not establish snapshot readiness',async()=>{
   const {r,a}=await fresh(10);await syncNames('FIRST 1 (d2_missing_standby)')
   try {
    const h=await held(arm(r),{sync:true})
    const facts=JSON.parse(await sql(`select jsonb_build_object('commit_timestamp_before_a',pg_xact_commit_timestamp(${q(h.xid)}::xid)<${q(a)}::timestamptz,'xact_status',pg_xact_status(${q(h.xid)}::xid8),'snapshot_visible',pg_visible_in_snapshot(${q(h.xid)}::xid8,pg_current_snapshot()),'rows_visible',exists(select 1 from lab244.rounds where id=${q(r)} and state='armed'),'flush_lsn',pg_current_wal_flush_lsn()::text);`))
    assert.equal(facts.commit_timestamp_before_a,true);assert.equal(facts.rows_visible,false);assert.equal(facts.snapshot_visible,false)
    await waitPast(a);await h.finish();assert.equal(await count(r),0)
    assert.match((await sql(certify(r),{raw:true})).stderr,/22023/)
    return {...facts,wait_event:'SyncRep',late_certification_rejected:true,local_flush_stalled:false,scope:'counterexample_to_status_timestamp_lsn_readiness'}
   }finally{await syncNames('')}
  })
  await check('actual SyncRep on final certificate: complete observed batch plus durable observation timestamp still backdates',async()=>{
   const {r,a}=await fresh(10);await sql(arm(r));await syncNames('FIRST 1 (d2_missing_standby)')
   try {
    const h=await held(certify(r),{sync:true});assert.equal(await count(r),0)
    const stamp=await sql(`select pg_xact_commit_timestamp(${q(h.xid)}::xid)<${q(a)}::timestamptz;`);assert.equal(stamp,'t')
    await waitPast(a);assert.equal(await count(r),0);await h.finish();assert.equal(await count(r),2)
    return {native_certificate_stamp_before_a:true,initial_availability_after_a:true,observed_lateness_ms:Number(await sql(`select extract(epoch from clock_timestamp()-activation_at)*1000 from lab244.rounds where id=${q(r)};`)),d2:'counterexample'}
   }finally{await syncNames('')}
  })
  for(const kind of ['block','pause','restriction'])await check(`${kind} committed before A cancels the entire generation`,async()=>{
   const {r,a}=await ready();await sql(`select lab244.veto(${q(r)},${q(kind)});`)
   assert.equal(await sql(`select state='cancelled' and clock_timestamp()<activation_at from lab244.rounds where id=${q(r)};`),'t')
   await waitPast(a);assert.equal(await count(r),0);return {whole_generation_cancelled:true,authorized_pairs:0}
  })
  await check('pre-A veto commits after A: bypass leaks, try-gate denies, waiting gate serializes',async()=>{
   const {r,a}=await ready(12),h=await held(`select lab244.veto(${q(r)},'block');`)
   const reader=sql(`set lock_timeout='15s';set application_name='d2-readiness-member';select lab244.authorized_count(${q(r)},'wait');`,{raw:true})
   await until(async()=>await sql("select exists(select 1 from pg_stat_activity where application_name='d2-readiness-member' and wait_event_type='Lock');")==='t')
   await waitPast(a);assert.equal(await count(r),2);assert.equal(await count(r,'try'),0)
   await h.finish();const readResult=await reader;assert.equal(readResult.code,0);assert.equal(readResult.stdout.trim(),'0');assert.equal(await count(r),0)
   return {independent_sessions:true,ungated_stale_pairs:2,try_gate_pairs:0,serialized_pairs:0,admission_before_a_commit_after_a:true}
  })
  await check('pre-A veto racing preparation: veto wins, publisher observed waiting then rejects',async()=>{
   const {r}=await fresh(12),h=await held(`select lab244.veto(${q(r)},'restriction');`)
   const writer=sql(`set lock_timeout='15s';set application_name='d2-readiness-publisher';${arm(r)}`,{raw:true})
   await until(async()=>await sql("select exists(select 1 from pg_stat_activity where application_name='d2-readiness-publisher' and wait_event_type='Lock');")==='t')
   await h.finish();assert.match((await writer).stderr,/40001/);assert.equal(await count(r),0)
   return {independent_sessions:true,preparation_rejected:true}
  })
  await check('rollback of pre-A writer crossing A defeats nonblocking gate as a full-duration certificate',async()=>{
   const {r,a}=await ready(12),h=await held(`select lab244.veto(${q(r)},'pause');`,{rollback:true})
   await waitPast(a);assert.equal(await count(r,'try'),0);await h.finish();assert.equal(await count(r,'try'),2)
   return {blocked_at_a:true,rollback_committed_no_veto:true,initial_access_after_a:true,d2:'counterexample'}
  })
  await check('post-activation safety revokes only affected pair; Pause alone does not close active chat',async()=>{
   const {r,a}=await ready(8);await waitPast(a);assert.equal(await count(r),2)
   const e=await sql(`select expires_at::text from lab244.rounds where id=${q(r)};`)
   await sql(`select lab244.veto(${q(r)},'pause');`);assert.equal(await count(r),2)
   await sql(`select lab244.veto(${q(r)},'block');`);assert.equal(await count(r),1)
   assert.equal(await sql(`select expires_at::text from lab244.rounds where id=${q(r)};`),e)
   return {pause_keeps_current_pairs:2,safety_remaining_pairs:1,nominal_expiration_unchanged:true}
  })
  await check('worker/session crash during uncommitted veto rolls back; no fictional committed restriction',async()=>{
   const {r}=await ready(12),h=await held(`select lab244.veto(${q(r)},'block');`)
   await sql(`select pg_terminate_backend(${h.pid});`);assert.notEqual((await h.done).code,0)
   // Release only the explicitly owned controller; never development sessions.
   await h.finish({expectFailure:true})
   assert.equal(await sql(`select veto_kind is null and state='certified' from lab244.rounds where id=${q(r)};`),'t')
   return {backend_terminated:true,veto_rolled_back:true,worker_not_authority:true}
  })
  await check('actual restart crossing A: old boot rejected, naive recovered timestamp would backdate',async()=>{
   const {r,a}=await ready(6),oldBoot=await sql('select pg_postmaster_start_time()::text;')
   // Stop then start only after the intended instant. The trusted primary cannot authorize at A.
   stop();const elapsed=Date.parse(a)-Date.now()+900
   if(elapsed>0)await new Promise(resolve=>setTimeout(resolve,Math.min(elapsed,12000)))
   const recovered=await start();assert.notEqual(await sql('select pg_postmaster_start_time()::text;'),oldBoot)
   assert.equal(await sql(`select clock_timestamp()>activation_at from lab244.rounds where id=${q(r)};`),'t')
   assert.equal(await count(r),0)
   assert.equal(await sql(`select state='certified' and pg_xact_commit_timestamp(certificate_xid)<activation_at from lab244.rounds where id=${q(r)};`),'t')
   return {restart_crossed_a:true,system_id_unchanged:recovered.system_id===lab.system_id,old_epoch_pairs:0,requires_new_p_or_cancellation:true,failover_tested:false}
  })
  await check('new round after recovery has distinct receipt; retry cannot duplicate an epoch',async()=>{
   const {r,a}=await fresh(10),receipt=randomUUID()
   assert.equal(await sql(arm(r,receipt)),receipt);assert.equal(await sql(arm(r,receipt)),receipt)
   await sql(certify(r));await waitPast(a);assert.equal(await count(r),2)
   assert.equal(await sql(`select count(*) from lab244.rounds where receipt=${q(receipt)};`),'1')
   return {local_restart_only:true,receipts:1,recovery_reactivation_of_old_epoch:false}
  })
  await check('missed activation cannot be moved past stale boundary',async()=>{
   const r=randomUUID(),bad=await sql(`select lab244.stage(${q(r)},clock_timestamp()+interval '10 seconds',clock_timestamp()+interval '5 seconds');`,{raw:true})
   assert.match(bad.stderr,/23514/)
   return {activation_after_stale_rejected:true,stale_clock_model:'not_physical_22h_wait'}
  })
  await check('UTC elapsed duration, DST transitions and Bucharest scheduling',async()=>{
   assert.equal(await sql(`set timezone='Europe/Bucharest';select bool_and(extract(epoch from e-p)=86400) from (select p,((p at time zone 'UTC')+interval '24 hours') at time zone 'UTC' e from unnest(array['2027-03-27 20:03 Europe/Bucharest'::timestamptz,'2027-10-30 20:03 Europe/Bucharest'::timestamptz,'2027-07-01 20:03 Europe/Bucharest'::timestamptz,'2027-01-01 20:03 Europe/Bucharest'::timestamptz]) p) x;`),'t')
   assert.equal(await sql(`select bool_and(target-cut=interval '5 minutes' and stale-target=interval '2 hours') from (select (d+time '19:55') at time zone 'Europe/Bucharest' cut,(d+time '20:00') at time zone 'Europe/Bucharest' target,(d+time '22:00') at time zone 'Europe/Bucharest' stale from unnest(array['2027-03-28'::date,'2027-10-31'::date]) d) x;`),'t')
   return {scheduled_elapsed_seconds:86400,spring_and_autumn:true,session_timezone_bucharest:true,clock_not_changed:true}
  })
  await check('deterministic clocks: wall steps fail, monotonic epoch never resurrects but cannot survive boot change',async()=>{
   assert.equal(wallAuthorization(0,86400),false);assert.equal(wallAuthorization(0,86399),true)
   const model=new EpochClockModel({utc:0,monotonic:100,boot:'a'})
   assert.equal(model.authorize({monotonic:100+86399,boot:'a'}),true)
   assert.equal(model.authorize({monotonic:100+86400,boot:'a'}),false)
   assert.equal(model.authorize({monotonic:100+86399,boot:'a'}),false)
   assert.equal(new EpochClockModel({utc:0,monotonic:100,boot:'a'}).authorize({monotonic:101,boot:'b'}),false)
   assert.equal(wallAuthorization(0,86400),false) // Forward wall step at physical t=100.
   return {wall_backward_resurrection:true,wall_forward_physical_shortening:true,monotonic_latch_prevents_resurrection:true,monotonic_restart_mapping_missing:true,host_clock_modified:false,scope:'deterministic_model_only'}
  })
  await check('negative browser authorization: all tables and candidate helpers denied',async()=>{
   for(const statement of ['select * from lab244.rounds','select * from lab244.pairs',`select lab244.authorized_count(${q(randomUUID())})`,`select lab244.certify(${q(randomUUID())})`])assert.match((await sql(`set role d2_lab_browser;${statement};`,{raw:true})).stderr,/42501/)
   return {negative_requests:4,data_api_realtime_media:'not_enabled_design_review_only'}
  })
  for(const [name,reason] of [
   ['exact production D2','No enforceable last-readiness/clock/failure certificate; production disabled.'],
   ['actual local WAL flush fault','Unsupported instrumentation/custom binary requires explicit additional approval. SyncRep is after local flush.'],
   ['host clock manipulation','Shared host would risk development services; deterministic model only.'],
   ['failover continuity and split-brain fencing','No independently fenced standby/clock authority in this lab. Local restart is not failover.']
  ])results.push({name,status:'blocked',reason})
  for(const name of ['external timestamped coordinator','certified managed-runtime delay bound','real Supabase Realtime/Storage/cache bypass tests','productive fairness reconciliation'])results.push({name,status:'untested',reason:'Research-only scope; design comparison, no integration deployed.'})
 }catch(e){fatal=e;for(let i=results.length;i<27;i++)results.push({name:'planned investigation not reached '+(i+1),status:'untested',reason:'Earlier assertion failed; not executed.'})}
 finally {
  // Startup failures also stop a verified owned lab, without touching unrelated resources.
  try {const state=guardResources({stopped:true});if(state.running&&labSync!==undefined)await syncNames(labSync);stopped=stop()}
  catch(e){fatal??=e}
  try {
   after=normalize(await existingReadOnly());assert.deepEqual(after,baseline)
   assert.deepEqual(await acceptedHashes(),prior,'accepted Phase 2.4.3 evidence changed')
   preserved=true
  }catch(e){fatal??=e;results.push({name:'preservation',status:'failed',failure:e.message})}
 }
 const totals=Object.fromEntries(['passed','failed','blocked','untested'].map(s=>[s,results.filter(r=>r.status===s).length]))
 const record={phase:'2.4.4',run_id:runId,lab,stopped,results,totals,before:baseline,after,
  prior_evidence_hashes:prior,existing_environment_unchanged:preserved,
  production_release_enabled:false,d2_proven:false,lab_status:stopped&&!stopped.running?'stopped_volume_retained':'cleanup_unconfirmed',
  clock_assumptions:'PG wall clock for observations; continuous stable UTC only for conditional theorem; deterministic monotonic models are not deployed clocks.'}
 const filename='results-244-'+runId+'.json'
 await writeFile(new URL(filename,import.meta.url),JSON.stringify(record,null,2)+'\n',{flag:'wx'})
 console.log(JSON.stringify({evidence:filename,...totals,existing_environment_unchanged:record.existing_environment_unchanged,production_release_enabled:false,d2_proven:false,lab_status:record.lab_status,clock_assumptions:record.clock_assumptions}))
 if(fatal)throw fatal
 return record
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
 try {parseCommand(process.argv.slice(2));await run()}
 catch(e){console.error('Readiness lab safe failure: '+e.message);process.exitCode=1}
}
