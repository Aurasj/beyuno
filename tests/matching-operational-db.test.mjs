// Opt-in genuine local SQL/HTTP/concurrency tests. Fresh scoped users only.
import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {psql} from '../scripts/matching-worker-local-db.mjs'
import {solverDigest} from '../scripts/matching-shadow-precomputation.mjs'
import {prepareOperational,publishOperational,contractSql} from '../scripts/matching-operational.mjs'
import {operationalFixture,cleanupOperationalFixture,setOperationalTime,nextOperationalDay,withOperationalHistory,operationalHistorySql,operationalMembers,fixtureLogin,owner,q,auth} from '../scripts/matching-operational-fixtures.mjs'
import {photoPreservation} from '../scripts/private-photo/fixtures.mjs'

const enabled=process.env.RUN_LOCAL_MATCHING_DB_TESTS==='1'
async function fixture(work,count=4,options={}){
 const f=await operationalFixture(count,options)
 try{return await work(f)}finally{await cleanupOperationalFixture(f)}
}
async function race(first,second,{delay=0.5,during=async()=>{},firstMember=false,secondMember=false}={}){
 let ready;const signalled=new Promise(r=>{ready=r})
 const firstExecutor=firstMember?(sql,options)=>psql(sql,{...options,role:null}):contractSql
 const secondExecutor=secondMember?(sql,options)=>psql(sql,{...options,role:null}):contractSql
 const a=firstExecutor(first+`select 'phase40_ready';select pg_sleep(${delay});`,{raw:true,onOutput:out=>{if(out.includes('phase40_ready'))ready()}})
 await Promise.race([signalled,a.then(r=>{if(!r.stdout.includes('phase40_ready'))throw Error('race_holder_'+(r.stderr.match(/(?:ERROR|FATAL):\s+([0-9A-Z]{5}):/)?.[1]??'failed'))})])
 await during()
 const b=secondExecutor(second,{raw:true})
 const result=await Promise.all([a,b])
 for(const r of result)assert.equal(/40P01/.test(r.stderr),false,'deadlock_detected')
 return result
}
const count=f=>owner(`select count(*) from private.daily_matches where round_id=${q(f.round)};`)
const outcomes=f=>owner(`select jsonb_object_agg(user_id,outcome) from private.operational_outcomes where round_id=${q(f.round)};`).then(JSON.parse)

test('Phase 4.0 local operational contract', {skip:!enabled,timeout:420000},async t=>{
 const before=await photoPreservation()
 assert.equal(before.protected.users.count,6)
 try{
  await t.test('Bucharest next-day 20:00 is a calendar boundary across both DST transitions',async()=>{
   const r=JSON.parse(await owner(`select jsonb_agg(jsonb_build_object('day',d,'seconds',extract(epoch from (((d+1)+time '20:00') at time zone 'Europe/Bucharest')-((d+time '20:03') at time zone 'Europe/Bucharest')))) from unnest(array[date '2026-03-28',date '2026-10-24',date '2026-07-01']) d;`))
   assert.deepEqual(r.map(x=>Number(x.seconds)),[82620,89820,86220])
  })
  await t.test('scope bootstrap, canonical exact solver, atomic release and stable retry',()=>fixture(async f=>{
   const p=await prepareOperational(f.round);assert.equal(p.data.candidates.length,4);assert.equal(p.result.pairs.length,2)
   assert.equal(await count(f),'0')
   const r=await publishOperational(p);assert.equal(r.pair_count,2);assert.deepEqual(await publishOperational(p),r)
   assert.equal(await count(f),'2')
   assert.equal(await owner(`select count(distinct release_id)=1 and count(distinct published_at)=1 and count(distinct expires_at)=1 from private.daily_matches where round_id=${q(f.round)};`),'t')
   await contractSql(`select private.operational_reconcile(${q(f.round)});`)
   assert.equal(await owner(`select count(*) from private.operational_outcomes where round_id=${q(f.round)};`),'4')
  }))
  await t.test('independent-session publication stays invisible until whole-round commit; competing retry sees one receipt',()=>fixture(async f=>{
   const p=await prepareOperational(f.round)
   const [a,b]=await race(p.publish,p.publish,{during:async()=>assert.equal(await count(f),'0')})
   assert.equal(a.code,0);assert.equal(b.code,0);assert.equal(await count(f),'2')
   assert.equal(await owner(`select count(*) from private.operational_releases where round_id=${q(f.round)};`),'1')
  }))
  await t.test('legitimate admission before 22:00 can commit after it; fresh or changed-key late requests cannot publish',()=>fixture(async f=>{
   const p=await prepareOperational(f.round)
   await setOperationalTime(f,'21:59:57',{elapsed:true})
   const [a,b]=await race(p.publish,p.publish,{delay:3.5,during:async()=>assert.equal(await count(f),'0')})
   assert.equal(a.code,0);assert.equal(b.code,0)
   assert.equal(await owner(`select p.admitted_at<r.stale_at and private.operational_now(r.id)>=r.stale_at from private.operational_releases p join private.matching_rounds r on r.id=p.round_id where r.id=${q(f.round)};`),'t')
   assert.equal((await publishOperational(p)).pair_count,2)
   await assert.rejects(contractSql(p.publish.replace(p.request,randomUUID())),/22023/)
   const [m]=await operationalMembers(f)
   assert.equal(JSON.parse((await owner(auth(m.low,`select public.get_conversation_summary(${q(m.conversation)});`))).split('\n').at(-1)).kind,'temporary')
  }))
  await t.test('fresh publication at exact 22:00 and afterward fails without a receipt or fairness writes',()=>fixture(async f=>{
   const p=await prepareOperational(f.round)
   for(const time of ['19:59:59','22:00','22:01']){
    await setOperationalTime(f,time);await assert.rejects(publishOperational(p),/22023/)
    assert.equal(await count(f),'0')
    assert.equal(await owner(`select count(*) from private.operational_outcomes where round_id=${q(f.round)};`),'0')
   }
  }))
  await t.test('rollback after all publication work leaves no partial relationships, receipt or fairness effects',()=>fixture(async f=>{
   const p=await prepareOperational(f.round)
   const r=await contractSql(p.publish+"select 1/0;",{raw:true});assert.notEqual(r.code,0)
   assert.equal(await count(f),'0')
   assert.equal(await owner(`select count(*) from private.operational_releases where round_id=${q(f.round)};`),'0')
   assert.equal(await owner(`select bool_and(revision=0) from private.operational_fairness_heads where user_id=any(array[${f.users.map(u=>q(u)+'::uuid')}]);`),'t')
   assert.equal((await publishOperational(p)).pair_count,2)
  }))
  await t.test('two claim sessions serialize and only one receives a valid lease',()=>fixture(async f=>{
   const solver=await solverDigest(),claim=w=>`select private.operational_claim(${q(f.round)},${q(w)},${q(solver)});`
   const [a,b]=await race(claim(randomUUID()),claim(randomUUID()))
   assert.equal(a.code,0);assert.equal(/55P03/.test(b.stderr),true)
  }))
  await t.test('expired worker cannot store or publish after a successor obtains a higher fence',()=>fixture(async f=>{
   const old=await prepareOperational(f.round)
   await owner(`update private.operational_rounds set lease_until=clock_timestamp()-interval '1 second' where round_id=${q(f.round)};`)
   const next=await prepareOperational(f.round);assert.ok(next.fence>old.fence)
   await assert.rejects(contractSql(old.store),/40001/);await assert.rejects(publishOperational(old),/40001/)
   assert.equal((await publishOperational(next)).pair_count,2)
  }))
  for(const action of ['pause','block','safety','suspended','deleting','preferences','withdraw'])await t.test(`${action} committed before validation invalidates the whole generation`,()=>fixture(async f=>{
   const p=await prepareOperational(f.round),[a,b]=p.result.pairs[0]
   const revision=await owner(`select revision from private.matching_participation where user_id=${q(a)};`)
   const change={pause:auth(a,`select public.pause_matching(${revision},gen_random_uuid());`),
    block:auth(a,`select public.block_matching_user(${q(b)},${revision},gen_random_uuid());`),
    safety:`update private.matching_account_state set safety_excluded=true,revision=revision+1 where user_id=${q(a)};`,
    suspended:`update private.matching_account_state set suspended_at=clock_timestamp(),revision=revision+1 where user_id=${q(a)};`,
    deleting:`update private.matching_account_state set deleting_at=clock_timestamp(),revision=revision+1 where user_id=${q(a)};`,
    preferences:`update public.dating_preferences set min_age=19 where user_id=${q(a)};`,
    withdraw:auth(a,'select public.revoke_profile_disclosure_enrollment();')}[action]
   await withOperationalHistory(f,change)
   assert.equal((await publishOperational(p)).status,'recompute');assert.equal(await count(f),'0')
   const next=await prepareOperational(f.round);assert.ok(next.generation>p.generation)
   await publishOperational(next)
   if(action!=='block')assert.equal(next.data.candidates.some(c=>c.id===a),false)
   else assert.equal(next.result.pairs.some(pair=>pair.includes(a)&&pair.includes(b)),false)
  }))
  await t.test('a concurrent Block owns the gate before publication and forces complete recomputation',()=>fixture(async f=>{
   const p=await prepareOperational(f.round),[a,b]=p.result.pairs[0]
   const revision=await owner(`select revision from private.matching_participation where user_id=${q(a)};`)
   const [block,publish]=await race(operationalHistorySql(f,auth(a,`select public.block_matching_user(${q(b)},${revision},gen_random_uuid());`)),p.publish,{firstMember:true})
   assert.equal(block.code,0);assert.equal(publish.code,0);assert.equal(publish.stdout.includes('recompute'),true)
   assert.equal(await count(f),'0')
   const next=await prepareOperational(f.round);await publishOperational(next)
   assert.equal(next.result.pairs.some(pair=>pair.includes(a)&&pair.includes(b)),false)
  }))
  await t.test('parallel competing votes serialize revision checks; Block racing a vote prevents fresh interaction',()=>fixture(async f=>{
   await publishOperational(await prepareOperational(f.round));const [m]=await operationalMembers(f)
   const vote=(choice,id)=>auth(m.low,`select public.set_conversation_decision(${q(m.conversation)},${q(choice)},0,${q(id)});`)
   const [a,b]=await race(vote('keep',randomUUID()),vote('let_go',randomUUID()),{firstMember:true,secondMember:true})
   assert.equal(a.code,0);assert.equal(/40001/.test(b.stderr),true)
   const revision=await owner(`select revision from private.matching_participation where user_id=${q(m.low)};`)
   const [block,lateVote]=await race(operationalHistorySql(f,auth(m.low,`select public.block_matching_user(${q(m.high)},${revision},gen_random_uuid());`)),
    auth(m.high,`select public.set_conversation_decision(${q(m.conversation)},'keep',0,gen_random_uuid());`),{firstMember:true,secondMember:true})
   assert.equal(block.code,0);assert.equal(/42501/.test(lateVote.stderr),true)
  },2))
  await t.test('Block racing mutual-Keep finalization cannot leave an active Connection',()=>fixture(async f=>{
   await publishOperational(await prepareOperational(f.round));const [m]=await operationalMembers(f)
   for(const u of f.users)await owner(auth(u,`select public.set_conversation_decision(${q(m.conversation)},'keep',0,gen_random_uuid());`))
   const next=await nextOperationalDay(f);await setOperationalTime(next,'20:00')
   const revision=await owner(`select revision from private.matching_participation where user_id=${q(m.low)};`)
   const [block,finalize]=await race(operationalHistorySql(next,auth(m.low,`select public.block_matching_user(${q(m.high)},${revision},gen_random_uuid());`)),
    `select private.operational_finalize(${q(f.round)});`,{firstMember:true})
   assert.equal(block.code,0);assert.equal(finalize.code,0)
   assert.equal(await owner(`select count(*) from private.connections where conversation_id=${q(m.conversation)} and state='active';`),'0')
  },2))
  await t.test('invalid receipts, origin forgery and production enablement are rejected transactionally',()=>fixture(async f=>{
   await assert.rejects(owner('update private.operational_boundary set production_enabled=true;'),/23514/)
   await assert.rejects(owner(`insert into private.matching_release_authorities values(gen_random_uuid(),${q(f.round)},clock_timestamp(),'operational',null,null);`),/23514/)
   await assert.rejects(owner(`insert into private.matching_release_receipts values(gen_random_uuid(),${q(f.round)},'operational',clock_timestamp());`),/23514/)
   await assert.rejects(owner(`select private.synthetic_publication_provenance(${q(randomUUID())});`),/42501/)
   await assert.rejects(owner(`insert into private.operational_releases select gen_random_uuid(),r.id,gen_random_uuid(),repeat('a',64),1,1,r.planned_publish_at,private.round_deadline(r.id,r.planned_publish_at),1,repeat('a',64),repeat('a',64) from private.matching_rounds r where id=${q(f.round)};set constraints all immediate;`),/23514/)
   const denied=await psql(`with r as(insert into private.matching_rounds(round_date,policy_version,deadline_policy) select max(round_date)+1,'production-disabled-test','daily-fixed-expiration-v2' from private.matching_rounds returning id)
    select set_config('phase40.round',id::text,true) from r;
    insert into private.operational_rounds(round_id,mode) values(current_setting('phase40.round')::uuid,'production');
    set local role matching_contract_worker;select private.operational_claim(current_setting('phase40.round')::uuid,gen_random_uuid(),repeat('a',64));`,{role:null,raw:true})
   assert.equal(/42501/.test(denied.stderr),true)
   assert.equal(await count(f),'0')
  }))
  await t.test('missing days and corrupted projections fail closed instead of resetting fairness',()=>fixture(async f=>{
   const p=await prepareOperational(f.round);await publishOperational(p)
   const next=await nextOperationalDay(f);await setOperationalTime(next,'20:00')
   const corruption=await contractSql(`reset role;update private.operational_fairness_heads set waiting_days=99 where user_id=${q(f.users[0])};set local role matching_contract_worker;
    select private.operational_claim(${q(next.round)},gen_random_uuid(),repeat('a',64));`,{raw:true})
   assert.equal(/22023/.test(corruption.stderr),true)
   const missing=await psql(`select private.operational_fairness(${q(f.users[0])},${q(next.date)}::date+1);`,{role:null,raw:true})
   assert.equal(/22023/.test(missing.stderr),true)
   assert.equal((await prepareOperational(next.round)).data.eligible_count,4)
  }))
  await t.test('zero, one and odd eligible pools never invent incompatible pairs',async()=>{
   for(const [n,isolated] of [[1,false],[3,false],[4,true]])await fixture(async f=>{
    const p=await prepareOperational(f.round);await publishOperational(p)
    assert.equal(p.result.pairs.length,isolated?0:Math.floor(n/2))
    assert.equal(Object.values(await outcomes(f)).filter(v=>v==='eligible_unmatched').length,isolated?n:n%2)
   },n,{isolated})
   await fixture(async f=>{
    for(const u of f.users){const rev=await owner(`select revision from private.matching_participation where user_id=${q(u)};`);await withOperationalHistory(f,auth(u,`select public.pause_matching(${rev},gen_random_uuid());`))}
    const p=await prepareOperational(f.round);assert.equal(p.data.eligible_count,0);await publishOperational(p)
    assert.equal(await count(f),'0');assert.ok(Object.values(await outcomes(f)).every(v=>v==='withdrawn'))
   })
  })
  await t.test('nine consecutive days preserve waiting and the seven-date lookback; cancelled rounds freeze and retries do not double-count',()=>fixture(async root=>{
   let f=root,priorUnmatched
   for(let day=0;day<9;day++){
    if(day){f=await nextOperationalDay(f);await setOperationalTime(f,'20:00')}
    if(day===2){await owner(`select private.operational_finish_failed(${q(f.round)},true);`);continue}
    const p=await prepareOperational(f.round)
    for(const c of p.data.candidates){
     const recent=await owner(`select count(*) from private.published_assignments where ${q(c.id)}::uuid in(user_low,user_high) and round_date>=${q(f.date)}::date-7 and round_date<${q(f.date)}::date;`)
     assert.equal(c.recentMatchCount,Number(recent))
    }
    if(day===1)assert.equal(p.result.pairs.some(pair=>pair.includes(priorUnmatched)),true)
    await publishOperational(p);await contractSql(`select private.operational_reconcile(${q(f.round)});`)
    const result=await outcomes(f);priorUnmatched=Object.keys(result).find(u=>result[u]==='eligible_unmatched')
    assert.equal(await owner(`select bool_and(revision=${day+1}) from private.operational_fairness_heads where user_id=any(array[${f.users.map(u=>q(u)+'::uuid')}]);`),'t')
    assert.equal(await owner(`select count(*) from private.operational_outcomes where user_id=${q(f.users[0])};`),String(day+1))
   }
   assert.equal(await owner(`select count(*) from private.operational_outcomes where outcome='cancelled' and user_id=any(array[${f.users.map(u=>q(u)+'::uuid')}]);`),'5')
  },5))
  await t.test('HTTP authentication, message persistence, photo denial, final Keep and unilateral End share the new authority',()=>fixture(async f=>{
   const p=await prepareOperational(f.round);await publishOperational(p)
   const [m]=await operationalMembers(f),a=await fixtureLogin(f,m.low),b=await fixtureLogin(f,m.high)
   try{
    for(const client of [a,b]){
     const read=await client.rpc('get_conversation_summary',{p_conversation:m.conversation});assert.equal(read.error,null)
     const sent=await client.rpc('send_message',{p_conversation:m.conversation,p_body:'Synthetic operational message',p_request_id:randomUUID()});assert.equal(sent.error,null)
     const keep=await client.rpc('set_conversation_decision',{p_conversation:m.conversation,p_choice:'keep',p_expected_revision:0,p_request_id:randomUUID()});assert.equal(keep.error,null)
     const photo=await client.rpc('get_conversation_photo_approval',{p_conversation:m.conversation});assert.equal(photo.error,null);assert.equal(photo.data.access,false)
    }
    const day=await nextOperationalDay(f);await setOperationalTime(day,'20:00')
    await contractSql(`select private.operational_finalize(${q(f.round)});`)
    assert.equal((await a.rpc('get_conversation_summary',{p_conversation:m.conversation})).data.kind,'connection')
    const end=await a.rpc('end_conversation_connection',{p_conversation:m.conversation,p_confirm:true,p_request_id:randomUUID()});assert.equal(end.error,null)
    assert.notEqual((await b.rpc('list_messages',{p_conversation:m.conversation,p_cursor:null,p_limit:30})).error,null)
   }finally{await a.auth.signOut();await b.auth.signOut()}
  },2))
  await t.test('browser/anon/service/legacy workers cannot invoke publication or read private contract tables',()=>fixture(async f=>{
   for(const role of ['anon','authenticated','service_role','matching_shadow_worker','photo_storage_backend']){
    for(const sql of [`select private.operational_claim(${q(f.round)},gen_random_uuid(),repeat('a',64));`,'select * from private.operational_test_scopes;','select * from private.operational_outcomes;']){
     const r=await psql(`set local role ${role};${sql}`,{role:null,raw:true});assert.equal(/42501/.test(r.stderr),true)
    }
   }
   assert.equal(await owner('select production_enabled from private.operational_boundary;'),'f')
  }))
 }finally{
  assert.deepEqual(await photoPreservation(),before,'protected_or_schema_preservation_failed')
  assert.equal(await owner('select (select count(*) from private.operational_test_scopes)+(select count(*) from private.operational_rounds)+(select count(*) from private.operational_releases)+(select count(*) from private.operational_outcomes)+(select count(*) from private.matching_release_authorities);'),'0','synthetic_cleanup_incomplete')
 }
})
