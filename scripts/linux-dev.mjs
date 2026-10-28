// Local terminal tool only. No server, production import, scheduler, arbitrary SQL or users.
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {sqlLiteral as q} from './matching-worker-local-db.mjs'
import {solverDigest} from './matching-shadow-precomputation.mjs'
import {prepareOperational} from './matching-operational.mjs'
import {newScenario,people,createSql,clockSql,finalizeSql,nextSql,inspectSql,cleanupBlockersSql,cleanupSql} from './linux-dev/scenario.mjs'
import {liveRuntime,credentialDirectory} from './linux-dev/runtime.mjs'
import {createDiagnostics,formatFailure} from './linux-fresh/diagnostics.mjs'
import {wallCommand} from './linux-dev/wall-time.mjs'

export function parseCommand(args) {
 if(args[0]==='wall-time') {
  const [,command,arg,...extra]=args
  assert.ok(!extra.length&&['plan','setup','show','open','inspect','publish','finalize'].includes(command),'explicit_wall_time_command_required')
  if(command==='open')assert.ok(people.some(p=>p.slot===arg),'fixed_person_required')
  else assert.equal(arg,undefined,'unexpected_wall_time_argument')
  return {command,arg,wallTime:true}
 }
 const [command,arg,...extra]=args
 assert.ok(!extra.length&&['plan','create','show','open','prepare','round','inspect','finalize','next','cleanup'].includes(command),'explicit_developer_command_required')
 if(command==='create')assert.ok(arg===undefined||['--disclosure=all','--disclosure=pair','--disclosure=none'].includes(arg),'fixed_disclosure_option_required')
 else if(command==='open')assert.ok(people.some(p=>p.slot===arg),'fixed_person_required')
 else assert.equal(arg,undefined,'unexpected_argument')
 return {command,arg}
}
export function pairReasons(a,b) {
 const reasons=[]
 if(!a.preferred_genders.includes(b.gender)||!b.preferred_genders.includes(a.gender))reasons.push('gender_preferences')
 if(a.age<b.min_age||a.age>b.max_age||b.age<a.min_age||b.age>a.max_age)reasons.push('age_preferences')
 if(a.intention!==b.intention&&a.intention!=='figuring_out'&&b.intention!=='figuring_out'&&!(a.flex&&b.flex))reasons.push('relationship_intention')
 if(a.excluded_ids.includes(b.id)||b.excluded_ids.includes(a.id))reasons.push('block_connection_or_previous_match')
 return reasons
}
export function explain(s,report) {
 const slot=id=>s.users.find(u=>u.id===id)?.slot??'outside_scenario'
 const candidates=report.payload?.candidates??[],decisions=[]
 for(let i=0;i<candidates.length;i++)for(let j=i+1;j<candidates.length;j++)decisions.push({users:[slot(candidates[i].id),slot(candidates[j].id)],excluded_by:pairReasons(candidates[i],candidates[j])})
 return {...report,scenario:s.id,decisions,identity_slots:Object.fromEntries(s.users.map(u=>[u.id,u.slot])),production_enabled:false}
}
export async function developerMain(args,{runtime=liveRuntime,log=console.log,diagnostics=createDiagnostics('linux_developer'),lifecycle={}}={}) {
 const {command,arg,wallTime=false}=diagnostics.check('command',()=>parseCommand(args))
 if(command==='plan'){log(JSON.stringify({local_only:true,...(wallTime?{mode:'wall-time',record:'dev-wall-time-scenario.json',approval:'setup, publish and finalize each require separate owner authorization',clock:'server wall time; no advance commands',signup:'separate disposable browser registration; not this Auth bootstrap'}:{}),people,notes:['Fictional development fixtures; not the two manual accounts.','City is profile content; the current matcher has no location preference filter.','No database or browser operation performed.']}));return}
 const rt=await diagnostics.checkAsync('runtime_preflight',()=>runtime({diagnostics,lifecycle,...(wallTime?{wallTime:true}:{})}))
 if(wallTime)return diagnostics.checkAsync('scenario_state',()=>wallCommand(command,arg,rt,{log,credentialPath:credentialDirectory}))
 let s=diagnostics.check('state_read',()=>rt.read())
 if(command==='show'&&!s){log(JSON.stringify({status:'not_started',sql_dispatch:'not_reached'}));return}
 if(command==='create') {
  assert.ok(!s||s.status==='cleaned','existing_scenario_requires_cleanup')
  s=newScenario(arg?.split('=')[1]);s.identity=rt.identity
  await rt.operation(s,'create',async execute=>{
   await diagnostics.checkAsync('credentials',()=>rt.credentials(s)) // Persist UUIDs/passwords BEFORE Auth creation; never print passwords.
   const result=JSON.parse(await execute(createSql(s,await solverDigest()),{creating:true}))
   Object.assign(s,result);s.rounds=[s.root];s.status='ready'
  })
 } else {
  diagnostics.check('scenario_state',()=>assert.ok(s&&s.status!=='cleaned','active_scenario_required'))
  assert.deepEqual(s.identity,rt.identity,'scenario_runtime_changed')
  if(command==='show'){
   log(JSON.stringify({scenario:s.id,status:s.status,users:s.users.map((u,i)=>({slot:u.slot,email:u.id+'@worker-fixture.invalid',profile:people[i],initial_disclosure:u.disclosure,private_login_file:credentialDirectory(s)+'/'+u.slot+'.txt'}))}));return
  }
  if(command==='open'){assert.ok(!['pending','uncertain'].includes(s.status));rt.open(s,arg);return}
  if(command==='inspect'){
   await rt.operation(s,'inspect',async execute=>log(JSON.stringify(explain(s,JSON.parse(await execute(inspectSql(s),{readOnly:true}))))),{mutates:false});return
  }
  if(command==='prepare') {
   assert.equal(s.status,'ready','fresh_round_required')
   await rt.operation(s,'prepare',async execute=>{await execute(clockSql(s,false,true));await execute(`select private.operational_freeze(${q(s.round)});`);s.status='prepared'})
  } else if(command==='round') {
   assert.ok(['ready','prepared'].includes(s.status),'prepare_next_round_first')
   let report
   await rt.operation(s,'round',async execute=>{
    await execute(clockSql(s)) // Scope-specific frozen clock, never a global/function replacement.
    const prepared=await prepareOperational(s.round,{execute:sql=>execute(sql,{contract:true})})
    assert.ok(prepared.publish,'solver_proposal_required')
    const receipt=JSON.parse(await execute(prepared.publish,{contract:true}))
    assert.equal(receipt.status,'completed','publication_not_confirmed')
    report=JSON.parse(await execute(inspectSql(s),{readOnly:true}))
    s.publications??=[];s.publications.push({round:s.round,release:receipt.release_id,matches:report.matches})
    s.status='published'
   })
   log(JSON.stringify(explain(s,report)))
  } else if(command==='finalize') {
   assert.equal(s.status,'published','published_round_required')
   await rt.operation(s,'finalize',async execute=>{await execute(finalizeSql(s));s.status='finalized'})
  } else if(command==='next') {
   assert.equal(s.status,'published','next_requires_publication_before_explicit_finalization')
   await rt.operation(s,'next',async execute=>{Object.assign(s,JSON.parse(await execute(nextSql(s))));s.rounds.push(s.round);s.status='ready'})
  } else if(command==='cleanup') {
   rt.closed(s)
   await rt.operation(s,'cleanup',async execute=>{
    const blockers=JSON.parse(await execute(cleanupBlockersSql(s),{readOnly:true}))
    assert.ok(Object.values(blockers).every(value=>value===false),'cleanup_blocked_preserve_resources')
    await execute(cleanupSql(s));s.status='cleaned'
   })
  }
 }
 log(JSON.stringify({command,scenario:s.id,status:s.status,production_enabled:false}))
}
export async function developerCli(args,{runtime=liveRuntime,log=console.log,error=console.error,signal}={}) {
 const lifecycle={sqlDispatch:'not_reached',operationLock:'not_reached',stateDirectory:'not_reached'}
 try{await developerMain(args,{runtime:options=>runtime({...options,signal}),log,lifecycle});return 0}
 catch(failure){
  error(JSON.stringify({...JSON.parse(formatFailure(failure)),sql_dispatch:lifecycle.sqlDispatch,operation_lock:lifecycle.operationLock,state_directory:lifecycle.stateDirectory}))
  error(lifecycle.sqlDispatch==='not_reached'
   ?'Stopped before SQL dispatch. Preserve existing state; no automatic retry or recovery.'
   :'SQL dispatch was attempted. Preserve state and locks; a client exit does not confirm rollback. Do not automatically retry or recover.')
  return 1
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
 const abort=new AbortController()
 process.once('SIGINT',()=>abort.abort());process.once('SIGTERM',()=>abort.abort())
 process.exitCode=await developerCli(process.argv.slice(2),{signal:abort.signal})
}
