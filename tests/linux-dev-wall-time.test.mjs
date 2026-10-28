// Fake transports and generated SQL only. No Docker, database or private state access.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {developerMain,parseCommand} from '../scripts/linux-dev.mjs'
import {newScenario,createSql,clockSql,finalizeSql,nextSql,cleanupSql} from '../scripts/linux-dev/scenario.mjs'
import {liveRuntime,RECORD,WALL_RECORD} from '../scripts/linux-dev/runtime.mjs'
import {wallCommand,wallGuardSql,validateWallScenario,publicationPreflightChecks} from '../scripts/linux-dev/wall-time.mjs'

const identity={daemonId:'reviewed-daemon',containerId:'a'.repeat(64),policyDigest:'b'.repeat(64),continuityDigest:'c'.repeat(64)}
const historical=()=>({...newScenario(),identity:{...identity,project:'beyuno-linux-fresh',endpoint:'http://127.0.0.1:56321'},status:'finalized'})
const receipts=name=>name==='startup.json'?{...identity,status:'started'}:name==='smoke.json'?{...identity,status:'verified_clean'}:null
function registered(){
 const s=newScenario('all',{wallTime:true})
 return Object.assign(s,{scope:'00000000-0000-4000-8000-000000000001',round:s.root,rounds:[s.root],date:'2026-11-02',status:'ready',
  identity:{...identity,project:'beyuno-linux-fresh',endpoint:'http://127.0.0.1:56321'}})
}
async function harness({initial=null,fail,inspectIdentity=identity,old=historical(),afterLock}={}) {
 let saved=initial?structuredClone(initial):null,locked=false
 const calls=[],writes=[],options=[],oldBytes=JSON.stringify(old)
 const rt=await liveRuntime({wallTime:true,invocation(){},directory(){},checkFrontend(){},stateDirectory(){},readState:receipts,
  inspect:async o=>{options.push(o);return {docker:{identity:inspectIdentity,psqlCommand:()=>({file:'/FAKE/docker',args:['pinned-id']})},
   migrations:Array.from({length:51},(_,i)=>({name:String(i).padStart(14,'0')+'_fake.sql'}))}},
  read:()=>saved?structuredClone(saved):null,historical:()=>old,
  save:s=>{writes.push(structuredClone(s));saved=structuredClone(s)},
  lock:()=>{locked=true;afterLock?.(()=>{saved=registered()});return()=>{locked=false}},
  run:async(command,{input})=>{
   assert.equal(command.file,'/FAKE/docker');calls.push(input)
   if(fail)await fail(input)
   if(input.includes('do $create$'))return JSON.stringify({scope:'00000000-0000-4000-8000-000000000001',round:saved.root,date:'2026-11-02'})
   if(input.includes('select private.operational_publish('))return JSON.stringify({status:'completed',release_id:'00000000-0000-4000-8000-000000000002',pair_count:1})
   return 'true'
  }
 })
 rt.credentials=async s=>{assert.equal(saved.status,'pending');assert.deepEqual(saved.users,s.users)}
 return {rt,calls,writes,options,get saved(){return saved},get locked(){return locked},preserved:()=>assert.equal(JSON.stringify(old),oldBytes)}
}
const execute=(h,command,extra={})=>wallCommand(command,undefined,h.rt,{log(){},solver:async()=>'d'.repeat(64),...extra})

const diagnosticData=()=>({ledger:55,fixture_count:4,fixture_prerequisites_passed:4,
 round_state:'scheduled',operational_state:'new',new_matches:0,new_conversations:0,
 cohort_active_blocks:0,cohort_pair_history:0,production_disabled:true,beta_uninitialized:true,push_disabled:true,window:'open'})
test('absent optional round overrides are valid; required disclosure/eligibility remains enforced',()=>{
 for(const count of [0,1,4])assert.ok(publicationPreflightChecks({...diagnosticData(),recorded_pre_cutoff_consents:count}).every(c=>c.passed))
 const failed=publicationPreflightChecks({...diagnosticData(),fixture_prerequisites_passed:3}).filter(c=>!c.passed)
 assert.deepEqual(failed,[{code:'FIXTURE_PREREQUISITES',passed:false}])
})
test('closed/missing window, ledger, safeguards and aggregate evidence fail with fixed identifiers',()=>{
 for(const window of ['not_open','passed',undefined,'unexpected'])assert.deepEqual(
  publicationPreflightChecks({...diagnosticData(),window}).filter(c=>!c.passed),[{code:'PUBLICATION_WINDOW_OPEN',passed:false}])
 for(const key of Object.keys(diagnosticData())){
  const d=diagnosticData();delete d[key]
  assert.equal(publicationPreflightChecks(d).filter(c=>!c.passed).length,1)
 }
 assert.ok(publicationPreflightChecks(null).every(c=>!c.passed))
})
test('preflight diagnostics do not serialize supplied private values, errors or unknown fields',()=>{
 const secret='DO_NOT_PRINT_PRIVATE_DATA',d={...diagnosticData(),window:secret,private:secret,ledger:secret,
  error:{toJSON(){throw Error('must not serialize')}}}
 const output=JSON.stringify(publicationPreflightChecks(d))
 assert.ok(!output.includes(secret));assert.match(output,/PUBLICATION_WINDOW_OPEN/)
})

test('wall-time has explicit commands; no clock, date, user, cleanup or continuation override',()=>{
 for(const command of ['plan','setup','publish','finalize','show','inspect'])assert.equal(parseCommand(['wall-time',command]).wallTime,true)
 assert.equal(parseCommand(['wall-time','open','mira']).arg,'mira')
 for(const args of [['wall-time'],['wall-time','next'],['wall-time','cleanup'],['wall-time','prepare'],['wall-time','round'],
  ['wall-time','setup','--date=2026-11-02'],['wall-time','publish','--force'],['wall-time','open','../existing']])assert.throws(()=>parseCommand(args))
})
test('wall-time plan never constructs a runtime or reads scenario records',async()=>{
 const logs=[];await developerMain(['wall-time','plan'],{runtime:()=>assert.fail('RUNTIME_FORBIDDEN'),log:s=>logs.push(JSON.parse(s))})
 assert.equal(logs[0].mode,'wall-time');assert.equal(logs[0].people.length,4);assert.equal(logs[0].record,WALL_RECORD)
})
test('CLI passes wall-time selection to the existing runtime and keeps show non-mutating',async()=>{
 const h=await harness({initial:registered()}),logs=[]
 await developerMain(['wall-time','show'],{runtime:async options=>{assert.equal(options.wallTime,true);return h.rt},log:s=>logs.push(s)})
 assert.equal(logs.length,1);assert.equal(h.calls.length,0);assert.equal(h.writes.length,0)
})
test('continued runtime is explicit; missing continuity and mismatched historical receipts fail before SQL/state',async()=>{
 const h=await harness();assert.deepEqual(h.options,[{continuedRuntime:true}]);assert.equal(h.calls.length,0)
 const missing={...identity};delete missing.continuityDigest
 await assert.rejects(harness({inspectIdentity:missing}))
 await assert.rejects(harness({inspectIdentity:{...identity,policyDigest:'f'.repeat(64)}}))
})
test('setup uses a separate record, four fresh identities and preserves historical scenario and receipts',async()=>{
 assert.notEqual(RECORD,WALL_RECORD)
 const old=historical(),h=await harness({old});await execute(h,'setup');h.preserved()
 assert.equal(h.saved.mode,'wall-time');assert.equal(h.saved.status,'ready');assert.equal(h.locked,false)
 assert.ok(h.saved.root!==old.root&&h.saved.users.every(u=>!old.users.some(v=>v.id===u.id)))
 assert.equal(h.writes[0].status,'pending');assert.equal(h.calls.length,2)
 assert.match(h.calls[0],/Migration identity changed/);assert.match(h.calls[0],/not production_enabled/)
 for(const s of h.writes)assert.notEqual(s.id,old.id)
 const runtimeSource=await readFile(new URL('../scripts/linux-dev/runtime.mjs',import.meta.url),'utf8')
 assert.match(runtimeSource,/readScenario\(wallTime\?WALL_RECORD:RECORD\)/)
 assert.match(runtimeSource,/saveScenario\(s,wallTime\?WALL_RECORD:RECORD\)/)
})
test('setup refuses every existing wall record, including finalized or cleaned, without locks or SQL',async()=>{
 for(const status of ['ready','published','finalized','cleaned','pending','uncertain']){
  const s=registered();s.status=status;const h=await harness({initial:s})
  await assert.rejects(execute(h,'setup'),/existing_wall_time_scenario_preserved/)
  assert.equal(h.calls.length,0);assert.equal(h.writes.length,0);assert.equal(h.locked,false)
 }
 const old=historical();old.status='published';const h=await harness({old})
 await assert.rejects(execute(h,'setup'),/historical_finalized_scenario_required/);assert.equal(h.calls.length,0)
})
test('concurrent setup cannot overwrite a record created while acquiring the shared lock',async()=>{
 const h=await harness({afterLock:replace=>replace()})
 await assert.rejects(execute(h,'setup'),/scenario_changed_before_lock/)
 assert.equal(h.calls.length,0);assert.equal(h.writes.length,0);assert.equal(h.locked,false)
})
test('new clocks share actual server-time anchors; future date choice and cutoff are server controlled',()=>{
 const s=registered();s.status='pending';const sql=createSql(s,'d'.repeat(64))
 assert.match(sql,/started timestamptz:=clock_timestamp\(\)/)
 assert.match(sql,/private.matching_next_round\(started\)/);assert.match(sql,/max\(round_date\)\+1/)
 assert.match(sql,/started,'elapsed',started/)
 assert.match(sql,/clock_at=started,elapsed=true,clock_anchor=started where root_round=/)
 assert.match(sql,/clock_timestamp\(\)>=\(d\+time '19:55'\)/)
 assert.equal(sql.match(/raise exception 'Enrollment cutoff passed'/g).length,2)
 assert.doesNotMatch(sql,/current_date\+2|set clock_at=\(d|set clock_at=target|create or replace function/i)
 for(const fn of [clockSql,finalizeSql,nextSql,cleanupSql])assert.throws(()=>fn(s),/wall_time_/)
})
test('every wall-time guard pins scope, provenance, anchors, exact migration state and disabled push/seals',()=>{
 const s=registered()
 for(const action of ['wall-setup','wall-publish','wall-finalize','wall-inspect']){
  const sql=wallGuardSql(s,action)
  for(const pattern of [/synthetic_publication_provenance/,/fixture_users @>/,/fixture_users <@/,/operational_baselines/,
   /development_scenario/,/contract_test/,/c\.clock_at=x\.fixture_started_at/,/c\.clock_anchor=x\.fixture_started_at/,
   /p\.test_now=x\.fixture_started_at/,/p\.clock_anchor=x\.fixture_started_at/,/c\.elapsed/,/clock_mode='elapsed'/,
   /schema_migrations\)<>55/,/notification_config where singleton and not enabled/,/not production_enabled/,/not clean_initialized/])assert.match(sql,pattern)
  assert.doesNotMatch(sql,/update |delete |insert |beta_initialize_clean|create or replace function/i)
 }
 const changed=structuredClone(s);changed.rounds.push('00000000-0000-4000-8000-000000000003')
 assert.throws(()=>validateWallScenario(changed));assert.throws(()=>wallGuardSql(s,'cleanup'))
})
test('publication and finalization use real windows and read-only prechecks before mutation',async()=>{
 assert.match(wallGuardSql(registered(),'wall-publish'),/t<r\.planned_publish_at or t>=r\.stale_at/)
 assert.match(wallGuardSql(registered(),'wall-finalize'),/t<private\.round_deadline\(r\.id,r\.planned_publish_at\) or o\.state<>'completed'/)
 const h=await harness({initial:registered()});let prepared=false
 await execute(h,'publish',{prepare:async(round,{execute})=>{
  prepared=true;assert.equal(round,h.saved.root)
  await execute('select private.operational_claim();')
  await execute('select private.operational_store();')
  return {publish:'select private.operational_publish();'}
 }})
 assert.ok(prepared);assert.match(h.calls[0],/^begin read only;/);assert.equal(h.saved.status,'published')
 assert.equal(h.calls.length,4);h.preserved()
 await execute(h,'finalize');assert.equal(h.saved.status,'finalized');assert.match(h.calls.at(-1),/select private\.operational_finalize\(/)
 for(const sql of h.calls)assert.doesNotMatch(sql,/set clock_at=|set test_now=|operational_test_round|beta_initialize_clean/)
})
test('too-early/late prechecks and ownership rejection do not dispatch a mutating transaction',async()=>{
 for(const reason of ['early','late','foreign scope','shifted clock','revoked consent']){
  const h=await harness({initial:registered(),fail:()=>{throw Error(reason)}})
  await assert.rejects(execute(h,'publish',{prepare:()=>assert.fail('SOLVER_NOT_REACHED')}))
  assert.equal(h.calls.length,1);assert.match(h.calls[0],/^begin read only;/)
  assert.equal(h.saved.status,'ready');assert.equal(h.locked,false);h.preserved()
 }
})
test('uncertain mutating dispatch persists blocker and lock, without retry or historical edits',async()=>{
 const h=await harness({initial:registered(),fail:sql=>{if(!sql.startsWith('begin read only;'))throw Error('timeout')}})
 await assert.rejects(execute(h,'publish',{prepare:async(_, {execute})=>{await execute('select private.operational_claim();')}}))
 assert.equal(h.saved.status,'uncertain');assert.equal(h.locked,true);assert.equal(h.calls.length,2);h.preserved()
 await assert.rejects(execute(h,'publish'),/scenario_requires_owner_review/);assert.equal(h.calls.length,2)
})
test('wrong runtime, legacy scenario and stale operation state are rejected',async()=>{
 const s=registered();s.identity.containerId='f'.repeat(64)
 const h=await harness({initial:s});await assert.rejects(execute(h,'publish'),/scenario_runtime_changed/);assert.equal(h.calls.length,0)
 assert.throws(()=>validateWallScenario(newScenario()))
 const fresh=await harness({initial:registered()})
 await assert.rejects(fresh.rt.operation(fresh.saved,'cleanup',()=>assert.fail()),/wall_time_operation_rejected/)
 await assert.rejects(execute(fresh,'finalize'),/published_wall_time_round_required/);assert.equal(fresh.calls.length,0)
})
test('show returns credential paths only; no passwords, emails or old scenario data',async()=>{
 const h=await harness({initial:registered()}),lines=[]
 await wallCommand('show',undefined,h.rt,{log:x=>lines.push(x),credentialPath:()=>'/FAKE/private'})
 assert.equal(h.calls.length,0);assert.equal(h.writes.length,0)
 for(const user of h.saved.users){assert.ok(!lines[0].includes(user.password));assert.ok(!lines[0].includes(user.id))}
 assert.match(lines[0],/private_login_file/)
})
