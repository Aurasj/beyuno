// Narrow stale-admission experiment against the existing isolated 245 analogue.
// No application migration, production endpoint, host-clock change or failover.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFile,writeFile} from 'node:fs/promises'
import {start,stop,sql,q,until,existingReadOnly,guardResources} from './io.mjs'
const syncNames=v=>sql(`alter system set synchronous_standby_names=${q(v)};select pg_reload_conf();`)
async function holdAdmission(rid) {
 let signal;const ready=new Promise(resolve=>{signal=resolve})
 const done=sql(`begin;set local synchronous_commit='remote_apply';select lab245.authorize(${q(rid)});select 'admission:'||pg_backend_pid();commit;`,
 {raw:true,onOutput:s=>{const m=/admission:(\d+)/.exec(s);if(m)signal(Number(m[1]))}})
 const pid=await Promise.race([ready,done.then(r=>{throw Error('admission_ended_'+r.code)})])
 await until(async()=>await sql(`select exists(select 1 from pg_stat_activity where pid=${pid} and wait_event='SyncRep');`)==='t')
 return {pid,done,release:async()=>{await sql(`select pg_cancel_backend(${pid});`);assert.equal((await done).code,0)}}
}
export async function admissionLab() {
 const before=JSON.parse(JSON.stringify(await existingReadOnly())),results=[];let lab,originalSync
 try {
  lab=await start();assert.notEqual(lab.system_id,before.database.system_id)
  originalSync=await sql("select current_setting('synchronous_standby_names');")
  await syncNames('');await sql(await readFile(new URL('./mvp-245.sql',import.meta.url),'utf8'))
  for(const crossStale of [false,true]) {
   const rid=randomUUID(),receipt=randomUUID(),started=performance.now()
   // The 16-second stale surrogate makes setup robust; it is not a product grace.
   await sql(`select lab245.schedule(${q(rid)},${q(receipt)},1,16);`)
   await until(async()=>await sql(`select clock_timestamp()>=a from lab245.rounds where id=${q(rid)};`)==='t')
   await syncNames('FIRST 1 (d2_missing_standby)')
   const h=await holdAdmission(rid)
   assert.equal(await sql(`select state from lab245.rounds where id=${q(rid)};`),'scheduled')
   if(crossStale)await until(async()=>await sql(`select clock_timestamp()>stale from lab245.rounds where id=${q(rid)};`)==='t',18000)
   await h.release();await syncNames('')
   assert.equal(await sql(`select lab245.authorize(${q(rid)});`),'2')
   const facts=JSON.parse(await sql(`select jsonb_build_object('observed_before_stale',observed_at<=stale,'fresh_observation_after_stale',clock_timestamp()>stale,'interval_seconds',extract(epoch from e-a),'receipt_unchanged',receipt=${q(receipt)}::uuid) from lab245.rounds where id=${q(rid)};`))
   assert.equal(facts.observed_before_stale,true);assert.equal(facts.interval_seconds,86400);assert.equal(facts.receipt_unchanged,true)
   if(crossStale)assert.equal(facts.fresh_observation_after_stale,true)
   results.push({name:crossStale?'admission COMMIT crosses stale: fresh snapshot accepts pre-stale admission stamp':'delayed admission COMMIT before stale retains whole-round identity',status:'passed',...facts,actual_commit_stage:'SyncRep',local_flush_stalled:false,analogue_only:true,hard_stale_visibility_proven:false,duration_ms:performance.now()-started})
  }
  // Contrast: no pre-stale admission transaction at all must fail closed.
  const rid=randomUUID();await sql(`select lab245.schedule(${q(rid)},${q(randomUUID())},1,3);`)
  await until(async()=>await sql(`select clock_timestamp()>stale from lab245.rounds where id=${q(rid)};`)==='t')
  assert.equal(await sql(`select lab245.authorize(${q(rid)});`),'0')
  assert.equal(await sql(`select state from lab245.rounds where id=${q(rid)};`),'failed')
  results.push({name:'first admission after stale with no prior admission fails closed',status:'passed',analogue_only:true})
 }finally {
  if(guardResources({stopped:true}).running&&originalSync!==undefined)await syncNames(originalSync)
  const stopped=stop(),after=JSON.parse(JSON.stringify(await existingReadOnly()));assert.deepEqual(after,before)
  const file='results-246-'+new Date().toISOString().replaceAll(':','-')+'-'+randomUUID()+'.json'
  await writeFile(new URL(file,import.meta.url),JSON.stringify({lab,results,stopped,existing_environment_unchanged:true,production_release_enabled:false,strict_d2_proven:false,hard_stale_visibility_proven:false,scope:'isolated_245_protocol_analogue'},null,2)+'\n',{flag:'wx'})
  console.log(JSON.stringify({file,passed:results.filter(r=>r.status==='passed').length,production_release_enabled:false,hard_stale_visibility_proven:false,lab_stopped:true}))
 }
}
if(process.argv.slice(2).join(' ')!=='--isolated-admission-boundary')throw Error('explicit_isolated_lab_required')
await admissionLab()
