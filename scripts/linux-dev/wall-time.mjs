// One separate, owner-invoked wall-time cohort. No scheduler, clock controls or cleanup.
import assert from 'node:assert/strict'
import {sqlLiteral as q} from '../matching-worker-local-db.mjs'
import {newScenario,validateScenario,guardSql,createSql} from './scenario.mjs'
import {solverDigest} from '../matching-shadow-precomputation.mjs'
import {prepareOperational} from '../matching-operational.mjs'

// Fixed aggregate-result diagnostics only; never an authorization or SQL executor.
// Callers first verify the full ledger with assertMigrationLedger. Optional round
// preference overrides are NOT disclosure enrollment or required matching consent:
// operational_freeze deliberately uses consent_revision=0 when no override exists.
export function publicationPreflightChecks(data) {
 const d=data??{}
 const checks={
  LEDGER_55_VERIFIED:d.ledger===55,
  EXACT_FOUR_FIXTURES:d.fixture_count===4,
  FIXTURE_PREREQUISITES:d.fixture_prerequisites_passed===4,
  ROUND_SCHEDULED:d.round_state==='scheduled',
  OPERATIONAL_ROUND_NEW:d.operational_state==='new',
  NEW_MATCHES_ZERO:d.new_matches===0,
  NEW_CONVERSATIONS_ZERO:d.new_conversations===0,
  COHORT_ACTIVE_BLOCKS_ZERO:d.cohort_active_blocks===0,
  COHORT_PAIR_HISTORY_ZERO:d.cohort_pair_history===0,
  PRODUCTION_DISABLED:d.production_disabled===true,
  BETA_UNINITIALIZED:d.beta_uninitialized===true,
  PUSH_DISABLED:d.push_disabled===true,
  PUBLICATION_WINDOW_OPEN:d.window==='open',
 }
 return Object.entries(checks).map(([code,passed])=>({code,passed}))
}

export function validateWallScenario(s) {
 validateScenario(s)
 assert.equal(s.mode,'wall-time','wall_time_scenario_required')
 if(s.scope!==null)assert.ok(s.root===s.round&&s.rounds.length===1,'one_wall_time_round_required')
 return s
}
export function wallGuardSql(s,action) {
 validateWallScenario(s)
 assert.ok(['wall-setup','wall-publish','wall-finalize','wall-inspect'].includes(action),'wall_time_operation_rejected')
 const ids=`array[${s.users.map(u=>q(u.id)).join(',')}]::uuid[]`
 const window=action==='wall-setup'?`t>=r.cutoff_at`:action==='wall-publish'?`t<r.planned_publish_at or t>=r.stale_at`:
  action==='wall-finalize'?`t<private.round_deadline(r.id,r.planned_publish_at) or o.state<>'completed'`:'false'
 return `${guardSql(s)}do $wall$ declare t timestamptz:=clock_timestamp();r private.matching_rounds;o private.operational_rounds;begin
 select * into r from private.matching_rounds where id=${q(s.root)};
 select * into o from private.operational_rounds where round_id=r.id;
 if (select count(*) from supabase_migrations.schema_migrations)<>55
 or not exists(select 1 from private.notification_config where singleton and not enabled)
 or r.round_date is distinct from ${q(s.date)}::date or r.deadline_policy<>'daily-fixed-expiration-v2'
 or not exists(select 1 from private.operational_test_scopes c
 join private.synthetic_publication_scopes p on p.round_id=c.root_round
 join private.matching_shadow_scopes x on x.round_id=c.root_round
 where c.id=${q(s.scope)} and c.root_round=${q(s.root)} and c.elapsed and p.clock_mode='elapsed'
 and c.clock_at=x.fixture_started_at and c.clock_anchor=x.fixture_started_at
 and p.test_now=x.fixture_started_at and p.clock_anchor=x.fixture_started_at
 and x.fixture_started_at<=t)
 or (select count(*) from auth.users where id=any(${ids}) and raw_user_meta_data->>'development_scenario'=${q(s.id)})<>4
 or (select count(*) from private.beta_admissions where user_id=any(${ids}) and scope_id=${q(s.scope)})<>4
 then raise exception 'Wall-time ownership or clock identity rejected';end if;
 if ${window} then raise exception 'Wall-time operation window closed';end if;
 end $wall$;`
}
export function wallInspectionSql(s) {
 validateWallScenario(s)
 return `select jsonb_build_object('server_time',clock_timestamp(),'round_date',r.round_date,
 'cutoff',r.cutoff_at,'publication',r.planned_publish_at,'admission_closes',r.stale_at,
 'deadline',private.round_deadline(r.id,r.planned_publish_at),'state',o.state,
 'matches',coalesce((select jsonb_agg(jsonb_build_object('conversation',c.id,'kind',c.kind,
 'conversation_state',c.state,'match_state',m.state,'expires_at',m.expires_at) order by c.id)
 from private.daily_matches m join private.conversations c on c.id=m.conversation_id
 where m.round_id=r.id),'[]'::jsonb))
 from private.matching_rounds r join private.operational_rounds o on o.round_id=r.id where r.id=${q(s.root)};`
}
export async function wallCommand(command,arg,rt,{log=console.log,solver=solverDigest,prepare=prepareOperational,credentialPath}={}) {
 let s=rt.read()
 if(command==='setup') {
  assert.equal(s,null,'existing_wall_time_scenario_preserved')
  const old=validateScenario(rt.historical())
  assert.equal(old.status,'finalized','historical_finalized_scenario_required')
  assert.equal(old.mode,undefined,'historical_scenario_required')
  for(const key of ['daemonId','containerId','policyDigest','project','endpoint'])assert.equal(old.identity?.[key],rt.identity[key],'historical_runtime_changed')
  s=newScenario('all',{wallTime:true});s.identity=rt.identity
  assert.ok(s.root!==old.root&&s.id!==old.id&&s.users.every(u=>!old.users.some(v=>v.id===u.id)),'new_cohort_required')
  await rt.operation(s,'wall-setup',async execute=>{
   await rt.credentials(s) // Intent is durably saved by the existing operation wrapper first.
   const result=JSON.parse(await execute(createSql(s,await solver()),{creating:true}))
   Object.assign(s,result);s.rounds=[s.root];validateWallScenario(s)
   // Verify the new clock/ownership contract before declaring setup complete.
   await execute('select true;', {readOnly:true})
   s.status='ready'
  })
 } else {
  validateWallScenario(s);assert.deepEqual(s.identity,rt.identity,'scenario_runtime_changed')
  assert.ok(!['pending','uncertain','cleaned'].includes(s.status),'scenario_requires_owner_review')
  if(command==='show') {
   log(JSON.stringify({scenario:s.id,mode:s.mode,status:s.status,date:s.date,
    users:s.users.map(u=>({slot:u.slot,private_login_file:credentialPath(s)+'/'+u.slot+'.txt'}))}));return
  }
  if(command==='open'){rt.open(s,arg);return}
  if(command==='inspect') {
   await rt.operation(s,'wall-inspect',async execute=>log(await execute(wallInspectionSql(s),{readOnly:true})),{mutates:false});return
  }
  if(command==='publish') {
   assert.equal(s.status,'ready','unpublished_wall_time_round_required')
   await rt.operation(s,'wall-publish',async execute=>{
    await execute('select true;',{readOnly:true}) // Window failure occurs before any mutating SQL dispatch.
    const prepared=await prepare(s.round,{execute:sql=>execute(sql,{contract:true})})
    assert.ok(prepared.publish,'solver_proposal_required')
    const receipt=JSON.parse(await execute(prepared.publish,{contract:true}))
    assert.equal(receipt.status,'completed','publication_not_confirmed')
    s.publications=[{round:s.round,release:receipt.release_id,matches:receipt.pair_count}]
    s.status='published'
   })
  } else if(command==='finalize') {
   assert.equal(s.status,'published','published_wall_time_round_required')
   await rt.operation(s,'wall-finalize',async execute=>{
    await execute('select true;',{readOnly:true})
    await execute(`select private.operational_finalize(${q(s.round)});`,{contract:true})
    s.status='finalized'
   })
  } else throw Error('wall_time_command_rejected')
 }
 log(JSON.stringify({scenario:s.id,command,status:s.status,date:s.date,production_enabled:false}))
}
