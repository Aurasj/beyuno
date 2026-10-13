import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {createFixture,cleanupFixture} from '../scripts/matching-worker-fixtures.mjs'
import {precompute,adoptCutoff,solverDigest} from '../scripts/matching-shadow-precomputation.mjs'
import {decodeManifest,runBoundedSolver,validateResult} from '../scripts/matching-worker-core.mjs'
import {psql,sqlLiteral as q,assertLocalDocker} from '../scripts/matching-worker-local-db.mjs'
import {owner,auth,clockSql,freeze,addOlder,finalizeSql,race} from '../scripts/matching-precomputation-fixtures.mjs'
import {acceptance} from '../scripts/matching-precomputation-acceptance.mjs'
const enabled=process.env.RUN_LOCAL_MATCHING_DB_TESTS==='1'
async function fixture(work,options={}) {const f=await createFixture(options.count??4,{provisional:true,...options});try{return await work(f)}finally{await cleanupFixture(f.round)}}
const revision=f=>owner(`select dirty_revision from private.matching_precomputations where round_id=${q(f.round)};`).then(Number)
const claim=async(f,w=randomUUID(),solver)=>JSON.parse(await psql(`select private.worker_precompute_claim(${q(f.round)},${q(w)},${q(solver??await solverDigest())});`))
async function artifact(f) {
 const worker=randomUUID(),c=await claim(f,worker),data=decodeManifest(c),envelope=await runBoundedSolver(data),result=validateResult(data,envelope),request=randomUUID()
 const sql=`select private.worker_precompute_store(${q(f.round)},${q(worker)},${c.generation},${c.fence},${q(request)},${q(JSON.stringify(result))});`
 return {c,data,worker,sql}
}

test('bounded precomputation database, cutoff adoption and genuine independent sessions',{skip:!enabled,timeout:240000},async t=>{
 assertLocalDocker()
 await t.test('single owner acceptance: reuse, fallback, irrelevant edit, safety veto, replay and preservation',async()=>{
  const report=await acceptance();assert.equal(report.synthetic_cleanup,true);assert.equal(report.release_enabled,false)
 })
 await t.test('SQL canonical identity includes all candidates, weights, sets, versions and calendar',()=>fixture(async f=>{
  const c=await claim(f),d=decodeManifest(c),digest=await solverDigest()
  const key=async x=>owner(`select private.precompute_identity(${q(JSON.stringify(x))}::jsonb,'evidence',${q(digest)});`)
  const k=await key(d),reordered=structuredClone(d)
  reordered.candidates.reverse();reordered.edges.reverse();reordered.edges.forEach(e=>e.reverse())
  assert.equal(await key(reordered),k)
  const sets=structuredClone(d);sets.candidates[0].preferred_genders=['man','non_binary'];sets.candidates[0].excluded_ids=[d.candidates[1].id,d.candidates[2].id]
  const setsKey=await key(sets);sets.candidates[0].preferred_genders.reverse();sets.candidates[0].excluded_ids.reverse();assert.equal(await key(sets),setsKey)
  for(const change of [{waitingDays:1},{recentMatchCount:1},{age:31},{flex:true},{excluded_ids:[d.candidates[1].id]},{min_age:19}]) {
   const changed=structuredClone(d);Object.assign(changed.candidates[0],change);assert.notEqual(await key(changed),k)
  }
  assert.notEqual(await key({...d,policy:'new-policy'}),k)
  assert.notEqual(await key({...d,round_date:'2027-10-31'}),k)
  assert.notEqual(await owner(`select private.precompute_identity(${q(JSON.stringify(d))}::jsonb,'evidence',${q('f'.repeat(64))});`),k)
 }))
 await t.test('failed computation records fenced retry state; stale diagnostics cannot overwrite newer ownership',()=>fixture(async f=>{
  await assert.rejects(precompute(f.round,{afterSolve:()=>{throw new Error('solver_controlled_failure')}}),/solver_controlled_failure/)
  assert.equal(await owner(`select state from private.matching_operations where round_id=${q(f.round)} and stage='precompute';`),'retryable_failed')
  assert.equal((await precompute(f.round)).status,'stored')
  assert.equal(await owner(`select attempts from private.matching_operations where round_id=${q(f.round)} and stage='precompute';`),'2')
  await assert.rejects(psql(`select private.worker_precompute_record(${q(f.round)},gen_random_uuid(),1,1,'solver',1);`),/40001/)
 }))
 await t.test('rolled-back relevant mutation leaves no dirty signal; committed changes coalesce; display text remains clean',()=>fixture(async f=>{
  await precompute(f.round);const first=await revision(f)
  await owner(clockSql(f,'19:52',auth(f.users[0],`update public.dating_preferences set max_age=99 where user_id=auth.uid();`))+'rollback;')
  assert.equal(await revision(f),first)
  await owner(clockSql(f,'19:53',auth(f.users[0],`update public.profiles set city='New wording',bio='Bio wording' where id=auth.uid();`)))
  assert.equal(await revision(f),first)
  await owner(clockSql(f,'19:54',auth(f.users[0],`update public.dating_preferences set max_age=99 where user_id=auth.uid();update public.dating_preferences set max_age=98 where user_id=auth.uid();update public.dating_preferences set max_age=97 where user_id=auth.uid();`)))
  assert.ok(await revision(f)>first)
  const before=Number(await owner(`select count(*) from private.matching_operations where round_id=${q(f.round)} and stage='precompute';`))
  assert.equal((await precompute(f.round)).status,'stored');assert.equal((await precompute(f.round)).status,'cached')
  assert.equal(Number(await owner(`select count(*) from private.matching_operations where round_id=${q(f.round)} and stage='precompute';`)),before+1)
 }))
 await t.test('a lost checkpoint response is idempotent; a precommit crash leaves no artifact',()=>fixture(async f=>{
  const p=await artifact(f)
  const aborted=await psql(p.sql+`do $$begin raise exception 'controlled abort';end$$;`,{raw:true});assert.notEqual(aborted.code,0)
  assert.equal(await owner(`select result is null from private.matching_precomputations where round_id=${q(f.round)};`),'t')
  const receipt=await psql(p.sql);assert.equal(await psql(p.sql),receipt)
  assert.equal((await precompute(f.round)).status,'cached')
 }))
 await t.test('two precompute workers contend in independent sessions; one lease wins',()=>fixture(async f=>{
  const solver=await solverDigest(),[a,b]=await race(`set local role matching_shadow_worker;select private.worker_precompute_claim(${q(f.round)},gen_random_uuid(),${q(solver)});`,
   `select private.worker_precompute_claim(${q(f.round)},gen_random_uuid(),${q(solver)});`)
  assert.equal(a.code,0);assert.match(b.stderr,/55P03/)
 }))
 await t.test('expired precompute lease is recovered with a fresh fence; stale worker cannot store',()=>fixture(async f=>{
  const p=await artifact(f)
  await owner(`update private.matching_operations set lease_until=clock_timestamp()-interval '1 second',heartbeat_at=clock_timestamp()-interval '2 seconds' where round_id=${q(f.round)} and stage='precompute';`)
  const next=await claim(f);assert.equal(next.generation,p.c.generation);assert.equal(next.fence,p.c.fence+1)
  await assert.rejects(psql(p.sql),/40001/)
 }))
 await t.test('committed mutation races an in-flight checkpoint store: stale result rejected',()=>fixture(async f=>{
  const p=await artifact(f)
  const [a,b]=await race(clockSql(f,'19:54:59',auth(f.users[0],`update public.dating_preferences set max_age=99 where user_id=auth.uid();`)),p.sql)
  assert.equal(a.code,0);assert.match(b.stderr,/40001/)
  assert.equal((await precompute(f.round)).status,'stored')
 }))
 await t.test('19:54:59 compatibility admission commits while cutoff snapshot waits; cutoff reflects it',()=>fixture(async f=>{
  await precompute(f.round)
  const [a,b]=await race(clockSql(f,'19:54:59',auth(f.users[0],`update public.dating_preferences set preferred_genders=array['man'] where user_id=auth.uid();`)),
   clockSql(f,'19:55',`select private.matching_prepare_shadow((select round_date from private.matching_rounds where id=${q(f.round)}),1);update private.matching_shadow_scopes s set simulated_at=r.planned_publish_at from private.matching_rounds r where r.id=s.round_id and r.id=${q(f.round)};`),{secondRole:null})
  assert.equal(a.code,0);assert.equal(b.code,0)
  const adopted=await adoptCutoff(f.round);assert.equal(adopted.cache_hit,false);assert.equal(adopted.pair_count,1)
 }))
 await t.test('a new Node process recovers the durable cached artifact without another solve',()=>fixture(async f=>{
  await precompute(f.round)
  const result=JSON.parse(execFileSync(process.execPath,['scripts/matching-shadow-precomputation.mjs','--synthetic-shadow','checkpoint',f.round],{encoding:'utf8',timeout:15000}))
  assert.equal(result.status,'cached');assert.equal(result.release_enabled,false)
  await freeze(f);assert.equal((await adoptCutoff(f.round)).cache_hit,true)
  const cached=await owner(`select result::text from private.matching_precomputations where round_id=${q(f.round)};`)
  const authoritative=await owner(`select result::text from private.matching_shadow_proposals where round_id=${q(f.round)};`)
  assert.equal(authoritative,cached,'exact oracle pairs and objective values survive adoption')
 }))
 await t.test('new enrollment admitted before cutoff but committed later enters the complete frozen roster',()=>fixture(async f=>{
  await owner(clockSql(f,'19:52',`delete from private.matching_participation where user_id=${q(f.users[0])};`))
  assert.equal((await precompute(f.round)).eligible_count,3)
  const [a,b]=await race(clockSql(f,'19:54:59',auth(f.users[0],`select public.start_matching(0,gen_random_uuid(),'second-chances-v1');`)),
   clockSql(f,'19:55',`select private.matching_prepare_shadow((select round_date from private.matching_rounds where id=${q(f.round)}),1);update private.matching_shadow_scopes s set simulated_at=r.planned_publish_at from private.matching_rounds r where r.id=s.round_id and r.id=${q(f.round)};`),{secondRole:null})
  assert.equal(a.code,0);assert.equal(b.code,0)
  const adopted=await adoptCutoff(f.round);assert.equal(adopted.cache_hit,false);assert.equal(adopted.eligible_count,4);assert.equal(adopted.pair_count,2)
 }))
 await t.test('enrollment after cutoff cannot join even when preparation advances to 20:04',()=>fixture(async f=>{
  await owner(clockSql(f,'19:52',`delete from private.matching_participation where user_id=${q(f.users[0])};`))
  await precompute(f.round);await freeze(f)
  await owner(clockSql(f,'19:55:01',auth(f.users[0],`select public.start_matching(0,gen_random_uuid(),'second-chances-v1');`)))
  await owner(`update private.matching_shadow_scopes s set simulated_at=r.planned_publish_at+interval '4 minutes' from private.matching_rounds r where s.round_id=r.id and r.id=${q(f.round)};`)
  const result=await adoptCutoff(f.round);assert.equal(result.eligible_count,3)
 }))
 await t.test('two authoritative adopters use fresh solve ownership; second cannot adopt divergent data',()=>fixture(async f=>{
  await precompute(f.round);await freeze(f);const solver=await solverDigest()
  const [a,b]=await race(`set local role matching_shadow_worker;select private.worker_cutoff_claim(${q(f.round)},gen_random_uuid(),${q(solver)});`,
   `select private.worker_cutoff_claim(${q(f.round)},gen_random_uuid(),${q(solver)});`)
  assert.equal(a.code,0);assert.match(b.stderr,/55P03/)
  assert.equal(JSON.parse(a.stdout.split('\n')[0]).generation,2)
 }))
 for(const kind of ['pause','block','safety','consent'])await t.test(`post-cutoff ${kind} commits while authoritative claim waits; cache permission is vetoed`,()=>fixture(async f=>{
  await precompute(f.round);await freeze(f)
  const date=await owner(`select round_date from private.matching_rounds where id=${q(f.round)};`)
  const sql={pause:auth(f.users[0],'select public.pause_matching(1,gen_random_uuid());'),
   block:auth(f.users[0],`select public.block_matching_user(${q(f.users[1])},1,gen_random_uuid());`),
   safety:`select private.matching_set_account_state(${q(f.users[0])},1,null,null,true);`,
   consent:auth(f.users[0],`select public.set_matching_round_consent(${q(date)}::date,0,false,null,null,false);`)}[kind]
  const [a,b]=await race(clockSql(f,'19:55:01',sql),`select private.worker_cutoff_claim(${q(f.round)},gen_random_uuid(),${q(await solverDigest())});`)
  assert.equal(a.code,0);assert.equal(b.code,0);const claim=JSON.parse(b.stdout);assert.equal(claim.cache_hit,false);assert.ok(decodeManifest(claim).eligible_count<4)
 }))
 for(const minutes of [0,3])await t.test(`new frozen snapshot records prior ${minutes===0?'20:00 provisional':'20:03 ineligible'} expiry without revival`,()=>fixture(async f=>{
  await addOlder(f,minutes);const initial=await precompute(f.round);assert.equal(initial.eligible_count,minutes===0?4:2)
  await freeze(f)
  const info=JSON.parse(await owner(`select jsonb_agg(jsonb_build_object('eligible',cutoff_eligible,'semantics',eligibility_semantics,'expiry',prior_temporary_expires_at is not null)) from private.matching_round_participants where round_id=${q(f.round)} and user_id=any(array[${f.users.slice(0,2).map(u=>q(u)+'::uuid').join(',')}]);`))
  for(const p of info){assert.equal(p.eligible,minutes===0);assert.equal(p.semantics,'provisional-target-v1');assert.equal(p.expiry,true)}
  const result=await adoptCutoff(f.round);assert.equal(result.eligible_count,minutes===0?4:2);assert.equal(result.status,minutes===0?'older_finalization_required':'shadow_valid_release_blocked')
  await owner(`update private.matching_shadow_scopes s set simulated_at=r.planned_publish_at+interval '4 minutes' from private.matching_rounds r where r.id=s.round_id and r.id=${q(f.round)};`)
  const c=JSON.parse(await psql(`select private.worker_revalidate(${q(f.round)});`));assert.equal(c.status,'older_finalization_required')
 }))
 await t.test('mutual Keep finalization races cutoff adoption: pair excluded, people still eligible; entire proposal re-solved',()=>fixture(async f=>{
  const match=await addOlder(f);await precompute(f.round);await freeze(f)
  const [a,b]=await race(finalizeSql(f,match),`select private.worker_cutoff_claim(${q(f.round)},gen_random_uuid(),${q(await solverDigest())});`)
  assert.equal(a.code,0);assert.equal(b.code,0);const c=JSON.parse(b.stdout),d=decodeManifest(c)
  assert.equal(c.cache_hit,false);assert.equal(d.eligible_count,4)
  const prior=f.users.slice(0,2).sort();assert.ok(!d.edges.some(e=>JSON.stringify(e)===JSON.stringify(prior)))
 }))
 await t.test('future reservations invalidate full 86400-second window even before interval starts',()=>fixture(async f=>{
  await addOlder(f,1500);assert.equal((await precompute(f.round)).eligible_count,2);await freeze(f)
  assert.equal((await adoptCutoff(f.round)).eligible_count,2)
 }))
 await t.test('corrupt cache digest or incomplete stored candidate payload forces cold authoritative solve',async()=>{
  for(const kind of ['digest','payload','result'])await fixture(async f=>{
   await precompute(f.round)
   const change={digest:`result_digest=repeat('0',64)`,payload:`payload=jsonb_set(payload,'{candidates}','[]'::jsonb)`,result:`result='{"pairs":[]}'::jsonb,result_digest=private.worker_hash('{"pairs":[]}'::jsonb)`}[kind]
   await owner(`update private.matching_precomputations set ${change} where round_id=${q(f.round)};`)
   await freeze(f);const result=await adoptCutoff(f.round);assert.equal(result.cache_hit,false);assert.equal(result.pair_count,2)
  })
 })
 await t.test('solver version change prevents cached solve adoption',()=>fixture(async f=>{
  const c=await claim(f,randomUUID(),'f'.repeat(64));assert.equal(c.status,'leased')
  // Finish under the explicitly trusted hypothetical version then use real worker.
  const w=await owner(`select lease_owner from private.matching_operations where round_id=${q(f.round)} and stage='precompute';`)
  const d=decodeManifest(c),result=validateResult(d,await runBoundedSolver(d))
  await psql(`select private.worker_precompute_store(${q(f.round)},${q(w)},${c.generation},${c.fence},gen_random_uuid(),${q(JSON.stringify(result))});`)
  await freeze(f);assert.equal((await adoptCutoff(f.round)).cache_hit,false)
 }))
 await t.test('degree-zero and zero-pair valid rounds retain every candidate and adopt exact oracle result',()=>fixture(async f=>{
  const initial=await precompute(f.round);assert.equal(initial.eligible_count,4);assert.equal(initial.edge_count,0);assert.equal(initial.pair_count,0);assert.equal(initial.reference,'independent_oracle_passed')
  await freeze(f);const adopted=await adoptCutoff(f.round);assert.equal(adopted.cache_hit,true);assert.equal(adopted.eligible_count,4);assert.equal(adopted.pair_count,0)
 },{isolated:true}))
 await t.test('missing reconciliation cannot fabricate fairness/pair history',()=>fixture(async f=>{
  await addOlder(f);await owner(`delete from private.pair_history where user_low=any(array[${f.users.map(u=>q(u)+'::uuid').join(',')}]);`)
  await assert.rejects(precompute(f.round),/22023/)
 }))
 await t.test('oversize pool fails whole precomputation without a candidate prefix',()=>fixture(async f=>{
  await assert.rejects(precompute(f.round),/54000/)
  assert.equal(await owner(`select count(*) from private.matching_precomputations where round_id=${q(f.round)};`),'0')
 },{count:27}))
 await t.test('anon/authenticated/service cannot access cache, export or adopt; no public views/realtime exposure',()=>fixture(async f=>{
  await precompute(f.round)
  for(const role of ['anon','authenticated','service_role']) {
   for(const sql of [`select * from private.matching_precomputations;`,`select private.worker_precompute_claim(${q(f.round)},gen_random_uuid(),repeat('a',64));`,`select private.worker_cutoff_claim(${q(f.round)},gen_random_uuid(),repeat('a',64));`]) {
    const r=await psql(`set local role ${role};${sql}`,{role:null,raw:true});assert.match(r.stderr,/42501/)
   }
  }
  assert.equal(await owner(`select count(*) from pg_publication_tables where schemaname='private';`),'0')
  assert.equal(await owner(`select count(*) from pg_views where schemaname='public' and definition ilike '%matching_precomputations%';`),'0')
 }))
 await t.test('fixture scope cannot incorporate an existing local identity',()=>fixture(async f=>{
  await owner(`update private.matching_shadow_scopes set fixture_users=fixture_users||array[(select id from auth.users where created_at<fixture_started_at order by id limit 1)] where round_id=${q(f.round)};`)
  try{await assert.rejects(precompute(f.round),/22023/)}finally{await owner(`update private.matching_shadow_scopes set fixture_users=array[${f.users.map(u=>q(u)+'::uuid').join(',')}] where round_id=${q(f.round)};`)}
 }))
 await t.test('stale authoritative round beyond 22:00 cannot adopt, DST timestamps preserve policy',()=>fixture(async f=>{
  await precompute(f.round);await freeze(f)
  await owner(`update private.matching_shadow_scopes s set simulated_at=r.stale_at+interval '1 microsecond' from private.matching_rounds r where r.id=s.round_id and r.id=${q(f.round)};`)
  await assert.rejects(adoptCutoff(f.round),/22023/)
  assert.equal(await owner(`select bool_and((cutoff_at at time zone 'Europe/Bucharest')::time=time '19:55' and planned_publish_at-cutoff_at=interval '5 minutes' and stale_at-planned_publish_at=interval '2 hours') from unnest(array['2027-03-27'::date,'2027-03-28'::date,'2027-10-30'::date,'2027-10-31'::date]) d cross join lateral private.matching_round_times(d);`),'t')
 }))
})
