import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFile,writeFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import {start,stop,restart,sql,q,until,existingReadOnly,guardResources} from './io.mjs'
const waitPast=r=>until(async()=>await sql(`select clock_timestamp()>=a from lab245.rounds where id=${q(r)};`)==='t',45000)
const count=r=>sql(`select lab245.authorize(${q(r)});`).then(Number)
const syncNames=v=>sql(`alter system set synchronous_standby_names=${q(v)};select pg_reload_conf();`)
async function commitHold(text) {
 let emit;const ready=new Promise(r=>{emit=r})
 const done=sql(`begin;set local synchronous_commit='remote_apply';${text}select 'holding:'||pg_backend_pid()||':'||pg_current_xact_id();commit;`,{raw:true,onOutput:s=>{const m=/holding:(\d+):(\d+)/.exec(s);if(m)emit({pid:Number(m[1]),xid:m[2]})}})
 const h=await Promise.race([ready,done.then(r=>{throw Error('writer_ended_'+r.code)})])
 await until(async()=>await sql(`select exists(select 1 from pg_stat_activity where pid=${h.pid} and wait_event='SyncRep');`)==='t')
 return {...h,done,release:async()=>{await sql(`select pg_cancel_backend(${h.pid});`);assert.equal((await done).code,0)}}
}
export async function runMvpLab() {
 const before=JSON.parse(JSON.stringify(await existingReadOnly())),results=[];let lab,stopped,sync
 const check=async(name,work)=>{const start=performance.now();try{results.push({name,status:'passed',...await work(),duration_ms:performance.now()-start})}catch(e){results.push({name,status:'failed',error:e.message});throw e}}
 try {
  lab=await start();assert.notEqual(lab.system_id,before.database.system_id)
  sync=await sql("select current_setting('synchronous_standby_names');");await syncNames('')
  await sql(await readFile(new URL('./mvp-245.sql',import.meta.url),'utf8'))
  await check('actual SyncRep scheduling COMMIT crosses A: no rows early, shared nominal E unchanged',async()=>{
   const r=randomUUID(),receipt=randomUUID();await syncNames('FIRST 1 (d2_missing_standby)')
   try {
    const h=await commitHold(`select lab245.schedule(${q(r)},${q(receipt)},6,60);`)
    assert.equal(await sql(`select count(*) from lab245.pairs where round_id=${q(r)};`),'0')
    // A is in an uncommitted row: read native commit stamp only as test timing, never readiness.
    await until(async()=>await sql(`select clock_timestamp()>pg_xact_commit_timestamp(${q(h.xid)}::xid)+interval '7 seconds';`)==='t',14000)
    await h.release();await syncNames('');assert.equal(await count(r),2)
    assert.equal(await sql(`select extract(epoch from e-a)=86400 from lab245.rounds where id=${q(r)};`),'t')
    return {actual_commit_stage:'SyncRep',local_flush_stalled:false,availability_delay_accepted:true,nominal_seconds:86400,analogue_only:true}
   }finally{await syncNames('')}
  })
  await check('actual SyncRep scheduling COMMIT crosses stale boundary: fresh late admission fails closed',async()=>{
   const r=randomUUID(),receipt=randomUUID();await syncNames('FIRST 1 (d2_missing_standby)')
   try {
    const h=await commitHold(`select lab245.schedule(${q(r)},${q(receipt)},3,6);`)
    await until(async()=>await sql(`select clock_timestamp()>pg_xact_commit_timestamp(${q(h.xid)}::xid)+interval '7 seconds';`)==='t',14000)
    await h.release();await syncNames('');assert.equal(await count(r),0);assert.equal(await sql(`select state from lab245.rounds where id=${q(r)};`),'failed')
    return {actual_commit_stage:'SyncRep',late_pairs:0,stale_boundary_seconds_surrogate:true,analogue_only:true}
   }finally{await syncNames('')}
  })
  await check('actual restart before A retains one receipt; absent worker, normal activation',async()=>{
   const r=randomUUID(),receipt=randomUUID();await sql(`select lab245.schedule(${q(r)},${q(receipt)},25,60);`)
   const ms=await restart();assert.equal(await count(r),0);await waitPast(r);assert.equal(await count(r),2)
   return {restart_ms:ms,receipt_count:1,analogue_only:true}
  })
  await check('actual restart crosses A: accepted availability delay uses original A/E, no second epoch',async()=>{
   const r=randomUUID(),receipt=randomUUID();await sql(`select lab245.schedule(${q(r)},${q(receipt)},3,60);`)
   stop();await new Promise(resolve=>setTimeout(resolve,3500));await start()
   assert.equal(await count(r),2);assert.equal(await sql(`select lab245.schedule(${q(r)},${q(receipt)},3,60);`),receipt)
   return {crossing_a:true,old_epoch_reused:true,analogue_only:true,strict_d2_proven:false}
  })
  await check('actual restart after admitted activation and after stale preserves same epoch until E',async()=>{
   const r=randomUUID(),receipt=randomUUID();await sql(`select lab245.schedule(${q(r)},${q(receipt)},1,4);`);await waitPast(r);assert.equal(await count(r),2)
   await restart();assert.equal(await count(r),2)
   assert.equal(await sql(`select lab245.schedule(${q(r)},${q(receipt)},1,4);`),receipt)
   return {previously_admitted:true,receipt_count:1,analogue_only:true,physical_failover_tested:false}
  })
 }finally{
  if(guardResources({stopped:true}).running&&sync!==undefined)await syncNames(sync)
  stopped=stop();const after=JSON.parse(JSON.stringify(await existingReadOnly()));assert.deepEqual(after,before)
  const file='results-245-'+new Date().toISOString().replaceAll(':','-')+'-'+randomUUID()+'.json'
  await writeFile(new URL(file,import.meta.url),JSON.stringify({lab,results,stopped,before,after,existing_environment_unchanged:true,production_release_enabled:false,strict_d2_proven:false,scope:'isolated_protocol_analogue_not_application_restart'},null,2)+'\n',{flag:'wx'})
  console.log(JSON.stringify({file,passed:results.filter(r=>r.status==='passed').length,failed:results.filter(r=>r.status==='failed').length,lab_status:'stopped_volume_retained',existing_environment_unchanged:true,production_release_enabled:false}))
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(process.argv.slice(2).join(' ')!=='--isolated-synthetic-mvp')throw Error('explicit_isolated_mvp_required')
 await runMvpLab()
}
