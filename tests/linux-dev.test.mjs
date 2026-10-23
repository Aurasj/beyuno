// Offline only: SQL strings and fake transports. Never import a live acceptance test.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {developerMain,developerCli,parseCommand,pairReasons,explain} from '../scripts/linux-dev.mjs'
import {newScenario,validateScenario,people,createSql,repairAuthUpdatedAtSql,guardSql,clockSql,finalizeSql,nextSql,cleanupSql,cleanupBlockersSql} from '../scripts/linux-dev/scenario.mjs'
import {localInvocation,assertReceipts,frontendConfig,liveRuntime,assertBrowsersClosed,browserDirectory} from '../scripts/linux-dev/runtime.mjs'
import {prepareOperational} from '../scripts/matching-operational.mjs'
import {hash,runBoundedSolver,validateResult} from '../scripts/matching-worker-core.mjs'
import {loadTs} from './load-ts.mjs'
import {rejectCredentialLocation} from '../scripts/local-credentials.mjs'
import {createDiagnostics} from '../scripts/linux-fresh/diagnostics.mjs'

const identity={daemonId:'reviewed-daemon',containerId:'a'.repeat(64),policyDigest:'b'.repeat(64)}
const registered=()=>{
 const s=newScenario();s.scope='00000000-0000-4000-8000-000000000001';s.round=s.root;s.rounds=[s.root];s.date='2026-10-23';s.status='ready';return s
}
const receipts=name=>name==='smoke.json'?{...identity,status:'verified_clean'}:name==='startup.json'?{...identity,status:'started'}:null
async function fakeRuntime({run=async()=>'',save=()=>{},read=()=>null,lock=()=>()=>{}}={}) {
 return liveRuntime({invocation(){},directory(){},checkFrontend(){},stateDirectory(){},readState:receipts,
  inspect:async()=>({docker:{identity,psqlCommand:()=>({file:'/FAKE/docker',args:['fixed-container']})},migrations:Array.from({length:51},(_,i)=>({name:String(i).padStart(14,'0')+'_fake.sql'}))}),run,save,read,lock})
}
async function manifest(s=registered()) {
 const {buildCompatibilityGraph}=await loadTs('../src/matching/compatibility.ts')
 const users=s.users.map((u,i)=>({id:u.id,name:people[i].name,age:2026-Number(people[i].birth.slice(0,4)),gender:people[i].gender,
  onboardingCompleted:true,preferencesCompleted:true,matchingActive:true,hasActiveDailyMatch:false,safetyExcluded:false,waitingDays:0,
  preferences:{preferred_genders:people[i].genders,min_age:people[i].min,max_age:people[i].max,relationship_intention:people[i].intention},blockedIds:[],connectionIds:[],previousMatchIds:[]}))
 const graph=buildCompatibilityGraph(users,s.root).graph
 const candidates=users.map(u=>({id:u.id,age:u.age,gender:u.gender,preferred_genders:u.preferences.preferred_genders,min_age:u.preferences.min_age,max_age:u.preferences.max_age,intention:u.preferences.relationship_intention,flex:false,excluded_ids:[],waitingDays:0,recentMatchCount:0})).sort((a,b)=>a.id.localeCompare(b.id))
 return {s,data:{schema:'operational-v1',policy:'phase-4.0-operational',deadline_policy:'daily-fixed-expiration-v2',round_id:s.root,round_date:s.date,capacity:128,roster_count:4,eligible_count:4,candidates,edges:graph.edges}}
}
test('compact explicit command allowlist has no SQL, arbitrary identity, URL or legacy suite entry',()=>{
 for(const command of ['plan','show','prepare','round','inspect','finalize','next','cleanup'])assert.equal(parseCommand([command]).command,command)
 for(const args of [[],['run','matching-beta-db.test.mjs'],['sql','select 1'],['round','--user','existing'],['open','../manual'],['create','--url=https://cloud.invalid'],['cleanup','--all'],['create','--disclosure=unexpected']])assert.throws(()=>parseCommand(args))
 assert.equal(parseCommand(['open','mira']).arg,'mira')
})
test('plan is offline and never initializes a runtime',async()=>{
 const lines=[];await developerMain(['plan'],{runtime:()=>{throw Error('LIVE_RUNTIME_FORBIDDEN')},log:x=>lines.push(x)})
 assert.equal(lines.length,1);assert.equal(JSON.parse(lines[0]).people.length,4)
})
test('startup preserves Docker EACCES diagnostics and never reaches state creation, lock or SQL',async()=>{
 const reached=[],errors=[],secret='PRIVATE_STDERR_SQL_AND_CREDENTIAL_SENTINEL'
 const code=await developerCli(['show'],{error:s=>errors.push(s),runtime:options=>liveRuntime({...options,
  invocation:()=>reached.push('invocation'),directory:()=>reached.push('permissions'),checkFrontend:()=>reached.push('frontend'),
  inspect:()=>{reached.push('preflight');return createDiagnostics('fresh_inspect').check('docker_socket',()=>{throw Object.assign(Error(secret),{code:'EACCES',stderr:secret})})},
  stateDirectory:()=>assert.fail('STATE_CREATION_FORBIDDEN'),readState:()=>assert.fail('RECEIPT_READ_NOT_REACHED'),
  lock:()=>assert.fail('LOCK_FORBIDDEN'),run:()=>assert.fail('SQL_FORBIDDEN'),save:()=>assert.fail('SAVE_FORBIDDEN'),
 })})
 assert.equal(code,1);assert.deepEqual(reached,['invocation','permissions','frontend','preflight'])
 const report=JSON.parse(errors[0]);assert.equal(report.stage,'docker_socket');assert.equal(report.code,'DOCKER_SOCKET_EACCES')
 for(const key of ['sql_dispatch','operation_lock','state_directory'])assert.equal(report[key],'not_reached')
 assert.equal(report.checks.docker_socket,'failed');assert.equal(report.checks.docker_api,'not_reached')
 assert.ok(!errors.join('\n').includes(secret));assert.match(errors[1],/before SQL dispatch/)
})
test('startup distinguishes invocation, frontend and state-directory failures with fixed sanitized stages',async()=>{
 for(const stage of ['invocation','frontend_config','state_directory']){
  const reached=[],errors=[],secret='DO_NOT_PRINT_ERROR_CONTENTS'
  const fail=()=>{throw Object.assign(Error(secret),{code:'EACCES'})}
  const code=await developerCli(['show'],{error:s=>errors.push(s),runtime:options=>liveRuntime({...options,
   invocation:()=>{reached.push('invocation');if(stage==='invocation')fail()},directory(){},
   checkFrontend:()=>{reached.push('frontend_config');if(stage==='frontend_config')fail()},
   inspect:async()=>({docker:{identity,psqlCommand:()=>assert.fail('COMMAND_NOT_REACHED')},migrations:[]}),readState:receipts,
   stateDirectory:()=>{reached.push('state_directory');fail()},run:()=>assert.fail('SQL_FORBIDDEN'),lock:()=>assert.fail('LOCK_FORBIDDEN'),
  })})
  assert.equal(code,1);const report=JSON.parse(errors[0]);assert.equal(report.stage,stage);assert.equal(report.code,stage.toUpperCase()+'_EACCES')
  assert.equal(report.sql_dispatch,'not_reached');assert.equal(report.operation_lock,'not_reached')
  assert.equal(report.state_directory,stage==='state_directory'?'attempted':'not_reached')
  assert.ok(!errors.join('\n').includes(secret));assert.equal(reached.at(-1),stage)
 }
})
test('show reports an absent developer scenario from its own record without locking or SQL',async()=>{
 const logs=[]
 const code=await developerCli(['show'],{runtime:async()=>({read:()=>null,operation:()=>assert.fail('OPERATION_FORBIDDEN')}),log:s=>logs.push(s)})
 assert.equal(code,0);assert.deepEqual(JSON.parse(logs[0]),{status:'not_started',sql_dispatch:'not_reached'})
})
test('invalid CLI arguments are sanitized before runtime construction',async()=>{
 const errors=[],secret='not-a-command-with-private-data'
 assert.equal(await developerCli([secret],{runtime:()=>assert.fail('RUNTIME_FORBIDDEN'),error:s=>errors.push(s)}),1)
 const report=JSON.parse(errors[0]);assert.equal(report.stage,'command');assert.equal(report.code,'COMMAND_REJECTED');assert.equal(report.sql_dispatch,'not_reached')
 assert.ok(!errors.join('\n').includes(secret))
})
test('Linux owner terminal and environment rejection precede runtime access',()=>{
 const good={platform:'linux',uid:1000,cwd:'/home/developer/Projects/beyuno',tty:true,env:{}}
 localInvocation(good)
 for(const patch of [{platform:'win32'},{uid:0},{uid:1001},{tty:false},{cwd:'/tmp'}])assert.throws(()=>localInvocation({...good,...patch}))
 for(const key of ['DOCKER_HOST','DOCKER_CONTEXT','SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','PGHOST','PGPASSWORD','VITE_SUPABASE_URL','NODE_OPTIONS','LD_PRELOAD','RUN_LOCAL_MATCHING_DB_TESTS'])assert.throws(()=>localInvocation({...good,env:{[key]:'unexpected'}}))
 assert.throws(()=>localInvocation({...good,env:{NODE_ENV:'production'}}))
})
test('frontend is fixed to Linux API and public credentials only',()=>{
 const good={VITE_SUPABASE_URL:'http://127.0.0.1:56321',VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fake'}
 frontendConfig(good)
 for(const url of ['http://127.0.0.1:55321','http://localhost:56321','http://127.0.0.1:9999','https://cloud.supabase.co'])assert.throws(()=>frontendConfig({...good,VITE_SUPABASE_URL:url}))
 for(const role of ['service_role','authenticated','postgres'])assert.throws(()=>frontendConfig({...good,VITE_SUPABASE_PUBLISHABLE_KEY:'x.'+Buffer.from(JSON.stringify({role})).toString('base64url')+'.x'}))
})
test('enrolled identity, historical smoke and pending acceptance are checked',()=>{
 assertReceipts(identity,receipts)
 for(const key of Object.keys(identity))assert.throws(()=>assertReceipts({...identity,[key]:'wrong'},receipts))
 assert.throws(()=>assertReceipts(identity,name=>name==='smoke.json'?{...identity,status:'rollback_unconfirmed'}:receipts(name)))
 assert.throws(()=>assertReceipts(identity,name=>name==='linux-e2e-state.json'?{current:{status:'uncertain'}}:receipts(name)))
})
test('new cohort uses unguessable UUIDs, independent passwords and explicit disclosure choices',()=>{
 const a=newScenario('pair'),b=newScenario('none')
 assert.equal(new Set([...a.users,...b.users].map(u=>u.id)).size,8)
 assert.equal(new Set(a.users.map(u=>u.password)).size,4)
 assert.deepEqual(a.users.map(u=>u.disclosure),[true,true,false,false]);assert.ok(b.users.every(u=>!u.disclosure))
 assert.throws(()=>validateScenario({...a,users:[a.users[0],a.users[0],...a.users.slice(2)]}))
 assert.throws(()=>newScenario('infer-existing'))
})
test('fixture bootstrap preserves Auth hooks, real RLS/consent and existing provenance',()=>{
 const s=newScenario();s.status='pending';const sql=createSql(s,'c'.repeat(64))
 assert.match(sql,/insert into auth\.users/);assert.match(sql,/insert into auth\.identities/)
 assert.match(sql,/set local role authenticated/);assert.match(sql,/public.complete_onboarding/);assert.match(sql,/public.enroll_profile_disclosure/);assert.match(sql,/public.start_matching/)
 assert.match(sql,/@worker-fixture\.invalid/);assert.match(sql,/new_synthetic_zero/);assert.match(sql,/operational_register_test/);assert.match(sql,/beta_admit_contract/)
 assert.doesNotMatch(sql,/beta_initialize_clean|update auth\.users|create or replace function|disable trigger|insert into private\.(daily_matches|conversations)|truncate/i)
})
test('every browser-login fixture supplies non-null user and identity creation/update timestamps',()=>{
 const s=newScenario();s.status='pending';const sql=createSql(s,'c'.repeat(64))
 const users=[...sql.matchAll(/insert into auth\.users\(([^)]+)\)\s*values\(([\s\S]*?)\);/g)]
 assert.equal(users.length,4)
 for(const [index,[,columns,values]] of users.entries()){
  assert.deepEqual(columns.split(',').slice(0,5),['id','email','created_at','updated_at','email_confirmed_at'])
  assert.ok(values.startsWith(`'${s.users[index].id}','${s.users[index].id}@worker-fixture.invalid',clock_timestamp(),clock_timestamp(),clock_timestamp(),false,`),'all three user timestamps must have actual values')
 }
 const identities=[...sql.matchAll(/insert into auth\.identities\(([^)]+)\)\s*values\(([\s\S]*?)\);/g)]
 assert.equal(identities.length,4)
 for(const [,columns,values] of identities){assert.ok(columns.endsWith('created_at,updated_at'));assert.ok(values.endsWith('clock_timestamp(),clock_timestamp()'))}
})
test('timestamp repair is null-only, exact-cohort, metadata-verified and preserves other Auth columns',()=>{
 const s=registered(),sql=repairAuthUpdatedAtSql(s)
 assert.ok(sql.startsWith(guardSql(s)))
 assert.match(sql,/development_scenario/);assert.ok(sql.includes(s.id));assert.match(sql,/for update/)
 assert.match(sql,/update auth.users set updated_at=created_at where id=any\(array\[/)
 assert.match(sql,/and updated_at is null;/)
 assert.equal((sql.match(/update auth\.users/gi)??[]).length,1)
 assert.match(sql,/before_rows is distinct from after_rows/);assert.match(sql,/to_jsonb\(a\)-'updated_at'/)
 assert.match(sql,/i\.created_at is not null and i\.updated_at is not null/)
 assert.doesNotMatch(sql,/set created_at|set encrypted_password|update auth\.identities|delete from|beta_initialize_clean|disable trigger|truncate/i)
 for(const patch of [{status:'published'},{status:'uncertain'},{rounds:[s.root,'00000000-0000-4000-8000-000000000002']}])assert.throws(()=>repairAuthUpdatedAtSql({...s,...patch}))
})
test('all subsequent SQL guards exact cohort, scope, Linux-era provenance and production seal',()=>{
 const s=registered(),guard=guardSql(s)
 for(const sql of [clockSql(s),finalizeSql(s),nextSql(s),cleanupBlockersSql(s),cleanupSql(s)])assert.ok(sql.startsWith(guard))
 assert.match(guard,/synthetic_publication_provenance/);assert.match(guard,/fixture_users @>/);assert.match(guard,/fixture_users <@/);assert.match(guard,/contract_test/);assert.match(guard,/not clean_initialized/)
 assert.match(finalizeSql(s),/round_deadline/);assert.match(finalizeSql(s),/synthetic_finalize_one/)
 assert.doesNotMatch(clockSql(s)+finalizeSql(s)+nextSql(s),/create or replace function|clock_settime|update private\.(operational_boundary|beta_environment)/i)
 assert.match(cleanupSql(s),/photo_assets/);assert.match(cleanupSql(s),/profile_disclosure_cleanup_fixture/);assert.match(cleanupSql(s),/auth.sessions/)
 assert.match(cleanupBlockersSql(s),/safety_audit/);assert.match(cleanupBlockersSql(s),/storage.objects/)
})
test('actual solver independently selects the compatible pair; preferences are not a hardcoded result',async()=>{
 const {s,data}=await manifest(),envelope=await runBoundedSolver(data)
 const result=validateResult(data,envelope),expected=s.users.slice(0,2).map(u=>u.id).sort()
 assert.deepEqual(result.pairs,[expected]);assert.equal(envelope.reference,'independent_oracle_passed')
 const changed=structuredClone(data);changed.edges=[];changed.candidates.find(u=>u.id===s.users[1].id).preferred_genders=['woman']
 assert.deepEqual(validateResult(changed,await runBoundedSolver(changed)).pairs,[])
})
test('existing operational worker can use an injected fixed Linux transport with the real solver',async()=>{
 const {data,s}=await manifest(),payload_text=JSON.stringify(data),calls=[]
 const prepared=await prepareOperational(s.root,{execute:async sql=>{
  calls.push(sql)
  if(sql.includes('operational_claim'))return JSON.stringify({status:'leased',generation:1,fence:1,payload_text,digest:hash(payload_text)})
  assert.match(sql,/operational_store/);return JSON.stringify({status:'ready'})
 }})
 assert.equal(calls.length,2);assert.equal(prepared.result.pairs.length,1);assert.match(prepared.publish,/operational_publish/)
})
test('preview explanations distinguish gender, age, intent and relationship exclusions',async()=>{
 const {s,data}=await manifest(),[a,b]=data.candidates
 assert.deepEqual(pairReasons(a,{...b,gender:a.preferred_genders[0],preferred_genders:[a.gender],age:a.min_age,min_age:a.age,max_age:a.age,intention:a.intention,excluded_ids:[]}),[])
 const reasons=pairReasons(a,{...b,gender:'unsupported',min_age:110,max_age:120,intention:a.intention==='casual'?'long_term':'casual',excluded_ids:[a.id]})
 assert.deepEqual(reasons,['gender_preferences','age_preferences','relationship_intention','block_connection_or_previous_match'])
 assert.ok(!JSON.stringify(explain(s,{payload:data})).includes(s.users[0].password))
})
test('operation intent precedes SQL; completion persists before releasing the shared lock',async()=>{
 const events=[],rt=await fakeRuntime({save:s=>events.push('save:'+s.status),lock:()=>{events.push('lock');return()=>events.push('unlock')},run:async(command,{input})=>{
  assert.equal(command.file,'/FAKE/docker');assert.match(input,/begin;/);assert.match(input,/Migration identity changed/);events.push('dispatch');return ''
 }})
 const s=registered();s.identity=rt.identity
 await rt.operation(s,'prepare',async execute=>{await execute(clockSql(s));s.status='prepared'})
 assert.deepEqual(events,['lock','save:pending','dispatch','save:prepared','unlock'])
})
test('timeouts and uncertain dispatch preserve both pending state and global lock',async()=>{
 for(const message of ['timeout','client disconnected','postgres failed']){
  let unlocked=false;const rt=await fakeRuntime({run:async()=>{throw Error(message)},lock:()=>()=>{unlocked=true}}),s=registered()
  await assert.rejects(rt.operation(s,'round',async execute=>{await execute(clockSql(s))}))
  assert.equal(s.status,'uncertain');assert.equal(unlocked,false)
  await assert.rejects(rt.operation(s,'round',()=>{}),/scenario_requires_owner_review/)
 }
})
test('cleanup blocker found before a write releases lock and preserves scenario without deletion',async()=>{
 const calls=[];let unlocked=false;const rt=await fakeRuntime({run:async(command,{input})=>{calls.push(input);return '{"photos":true,"safety":false,"browsers_or_sessions":false}'},lock:()=>()=>{unlocked=true}}),s=registered()
 await assert.rejects(rt.operation(s,'cleanup',async execute=>{
  const blockers=JSON.parse(await execute(cleanupBlockersSql(s),{readOnly:true}));assert.ok(Object.values(blockers).every(v=>v===false));await execute(cleanupSql(s))
 }))
 assert.equal(calls.length,1);assert.match(calls[0],/begin read only;/);assert.equal(unlocked,true);assert.equal(s.status,'ready')
})
test('each Firefox profile is isolated; open profiles prevent cleanup and unrelated profiles do not',()=>{
 const s=registered();assert.notEqual(browserDirectory(s,'alex'),browserDirectory(s,'mira'));assert.throws(()=>browserDirectory(s,'../manual'))
 const fake={entries:()=>['10'],stat:()=>({uid:1000}),read:()=>'/usr/bin/firefox\0--profile\0'+browserDirectory(s,'alex')+'\0'}
 assert.throws(()=>assertBrowsersClosed(s,fake),/close_fixture_firefox/)
 assert.doesNotThrow(()=>assertBrowsersClosed(s,{...fake,read:()=>'/usr/bin/firefox\0--profile\0/home/developer/unrelated\0'}))
})
test('credential location contract rejects both this checkout and other Git working trees',async()=>{
 const canonical=async p=>p.replace(/\/$/,'')
 await assert.rejects(rejectCredentialLocation('/home/developer/Projects/beyuno/.local',{canonical}),/repository_credentials_forbidden/)
 await assert.rejects(rejectCredentialLocation('/home/developer/another-checkout',{canonical,git:()=>'/fake/.git'}),/git_repository_credentials_forbidden/)
 await assert.doesNotReject(rejectCredentialLocation('/home/developer/.local/state/beyuno-linux-dev',{canonical,git:()=>{throw Object.assign(Error('git'),{status:128,stderr:'not a git repository'})}}))
})
test('complete CLI workflow runs against fakes, journals owned resources, and never logs passwords',async()=>{
 let saved=null,credentials=false,closed=false,next=false,data
 const logs=[],queries=[],opened=[]
 const rt=await fakeRuntime({read:()=>saved?structuredClone(saved):null,save:s=>{saved=structuredClone(s)},run:async(command,{input})=>{
  queries.push(input);assert.equal(command.file,'/FAKE/docker')
  if(input.includes('do $create$')){assert.ok(credentials);return JSON.stringify({scope:'00000000-0000-4000-8000-000000000001',round:saved.root,date:'2026-10-23'})}
  if(input.includes('private.operational_claim(')){data=(await manifest(saved)).data;const payload_text=JSON.stringify(data);return JSON.stringify({status:'leased',generation:1,fence:1,payload_text,digest:hash(payload_text)})}
  if(input.includes('private.operational_store('))return '{"status":"ready"}'
  if(input.includes('private.operational_publish('))return '{"status":"completed","release_id":"00000000-0000-4000-8000-000000000003"}'
  if(input.includes("'payload',coalesce"))return JSON.stringify({state:saved.status==='prepared'?'new':'completed',payload:data,matches:[],inputs:[],outcomes:[]})
  if(input.includes('do $next$')){next=true;return JSON.stringify({scope:saved.scope,round:'00000000-0000-4000-8000-000000000002',date:'2026-10-24'})}
  if(input.includes("'browsers_or_sessions'"))return '{"photos":false,"safety":false,"browsers_or_sessions":false}'
  return ''
 }})
 rt.credentials=async s=>{assert.equal(saved.status,'pending');assert.deepEqual(saved.users,s.users);credentials=true}
 rt.open=(s,slot)=>opened.push(slot);rt.closed=()=>{closed=true}
 const run=args=>developerMain(args,{runtime:async()=>rt,log:x=>logs.push(x)})
 await run(['create']);assert.equal(saved.status,'ready')
 await run(['show']);await run(['open','alex']);await run(['prepare']);assert.equal(saved.status,'prepared')
 await run(['round']);assert.equal(saved.status,'published');assert.equal(saved.publications.length,1)
 await assert.rejects(run(['round']),/prepare_next_round_first/)
 await run(['inspect']);await run(['next']);assert.ok(next);assert.equal(saved.rounds.length,2)
 await run(['round']);await run(['finalize']);assert.equal(saved.status,'finalized')
 await assert.rejects(run(['next']),/next_requires_publication/)
 await run(['cleanup']);assert.ok(closed);assert.equal(saved.status,'cleaned');assert.deepEqual(opened,['alex'])
 for(const user of saved.users)assert.ok(!logs.join('\n').includes(user.password))
 assert.ok(queries.every(sql=>sql.includes('not production_enabled')))
 await assert.rejects(run(['show']),/active_scenario_required/)
})
test('application bundles and UI routes have no developer controls; private artifacts are ignored',async()=>{
 const [router,vite,ignore,dev]=await Promise.all(['../src/app/router.tsx','../vite.config.ts','../.gitignore','../scripts/linux-dev.mjs'].map(p=>readFile(new URL(p,import.meta.url),'utf8')))
 assert.doesNotMatch(router+vite,/linux-dev|dev-scenario/);assert.match(ignore,/\*\*\/dev-scenario\.json/);assert.match(ignore,/\*\*\/dev-scenario-\*\//)
 assert.doesNotMatch(dev,/console\.log\([^\n]*password|http\.createServer|listen\(|service_role|db reset/)
})
