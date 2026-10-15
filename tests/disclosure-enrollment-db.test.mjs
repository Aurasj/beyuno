import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {beginFixture,authenticatedClient,finishFixture} from '../scripts/chat-local-fixture.mjs'
import {prepareProfiles,checkDisclosure,fixtureAge} from '../scripts/profile-disclosure-fixtures.mjs'
import {owner,q,psql,auth,clockSql,publicationFixture,cleanupPublicationFixture,setTime,freeze,protectedData,assertClean} from '../scripts/matching-synthetic-publication-fixtures.mjs'
import {adoptCutoff} from '../scripts/matching-shadow-precomputation.mjs'
import {loadTs} from './load-ts.mjs'
const {DISCLOSURE_NOTICE_VERSION:version}=await loadTs('../src/profile/disclosure-notice.ts')
const call=(c,n,key=randomUUID(),override={})=>c.rpc('enroll_profile_disclosure',{p_notice_version:n.notice_version,p_notice_token:n.token,p_expected_revision:n.enrollment.revision,p_request_id:key,p_confirm:true,...override})
test('informed enrollment: self scope, durable choices and cutoff fencing',{skip:process.env.RUN_LOCAL_MATCHING_DB_TESTS!=='1',timeout:300000},async t=>{
 const before=await protectedData()
 await t.test('fresh incomplete signup has no grant; completed adult can enroll without enabling matching (rollback)',async()=>{
  await owner(`do $fresh$ declare u uuid:=gen_random_uuid();n jsonb;r jsonb;begin
   insert into auth.users(id,email,created_at,email_confirmed_at,is_anonymous,raw_user_meta_data) values(u,u::text||'@worker-fixture.invalid',clock_timestamp(),clock_timestamp(),false,jsonb_build_object('birth_date','1990-01-01','age_confirmed',true,'terms_accepted',true,'terms_version',(select version from public.legal_documents where document_type='terms' and is_active)));
   perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);execute 'set local role authenticated';
   n:=public.get_profile_disclosure_notice();if (n->>'eligible')::boolean or n->>'token' is not null or (n->'enrollment'->>'active')::boolean then raise exception 'Incomplete profile grant';end if;execute 'reset role';
   update public.profiles set first_name='Synthetic',gender='non_binary',city='Fixture',onboarding_completed_at=clock_timestamp() where id=u;
   execute 'set local role authenticated';n:=public.get_profile_disclosure_notice();
   r:=public.enroll_profile_disclosure(n->>'notice_version',(n->>'token')::uuid,0,gen_random_uuid(),true);execute 'reset role';
   if not(r->>'active')::boolean or exists(select 1 from private.matching_participation where user_id=u) or exists(select 1 from private.daily_matches where u in(user_low,user_high)) then raise exception 'Enrollment activated matching';end if;
   if (select count(*) from public.legal_acceptances where user_id=u)<>1 then raise exception 'Legal signup changed';end if;
  end $fresh$;rollback;`)
 })
 const run=await beginFixture(),clients=[]
 try{
  for(const a of run.pair)clients.push(await authenticatedClient(run,a))
  await prepareProfiles(run.f,run.match)
  for(const c of clients)assert.ok(!(await c.rpc('set_my_profile_interests',{p_ids:['hiking','reading'],p_expected_revision:0})).error)
  const args={p_conversation:run.match.conversation},counts=[0,0],age=await fixtureAge(run.match)
  let n=(await clients[0].rpc('get_profile_disclosure_notice')).data,receiptKey
  const participation=await owner(`select md5(string_agg(to_jsonb(p)::text,'' order by user_id)) from private.matching_participation p where user_id=any(array[${run.f.users.map(x=>q(x)+'::uuid').join(',')}]);`)
  await t.test('notice alone/skip leaves enrollment inactive and disclosure denied',async()=>{
   assert.equal(n.notice_version,version);assert.equal(n.enrollment.active,false)
   for(const c of clients){assert.equal((await c.rpc('get_my_profile_disclosure_enrollment')).data.active,false);assert.equal((await c.rpc('get_conversation_disclosure',args)).error?.code,'42501')}
  })
  await t.test('old versions, missing affirmation, another user’s grant and expired grants are rejected',async()=>{
   for(const override of [{p_notice_version:'old'},{p_confirm:false},{p_confirm:null}])assert.equal((await call(clients[0],n,randomUUID(),override)).error?.code,'22023')
   const cross=await call(clients[1],n);assert.equal(cross.status,409);assert.equal(cross.error?.code,'PT409')
   const exp=(await clients[1].rpc('get_profile_disclosure_notice')).data
   await owner(`update private.disclosure_notice_sessions set expires_at=created_at+interval '1 microsecond' where id=${q(exp.token)};`)
   assert.equal((await call(clients[1],exp)).error?.code,'PT409')
  })
  await t.test('editing previewed interests invalidates the served grant; no consent is recorded',async()=>{
   assert.ok(!(await clients[0].rpc('set_my_profile_interests',{p_ids:['music'],p_expected_revision:1})).error)
   assert.equal((await call(clients[0],n)).error?.code,'42501')
   assert.equal((await clients[0].rpc('get_my_profile_disclosure_enrollment')).data.active,false)
   assert.ok(!(await clients[0].rpc('set_my_profile_interests',{p_ids:['hiking','reading'],p_expected_revision:2})).error)
   n=(await clients[0].rpc('get_profile_disclosure_notice')).data
  })
  await t.test('two genuinely concurrent authenticated SQL sessions produce one enrollment revision',async()=>{
   receiptKey=await enrollmentRace(run.match.low,n)
   const s=(await clients[0].rpc('get_my_profile_disclosure_enrollment')).data;assert.equal(s.active,true);assert.equal(s.revision,1)
   assert.equal(await owner(`select count(*) from private.disclosure_enrollment_events where user_id=${q(run.match.low)};`),'1')
  })
  await t.test('one-sided enrollment cannot reveal; peer enrollment alone cannot bypass messages',async()=>{
   assert.equal((await clients[0].rpc('get_conversation_disclosure',args)).error?.code,'42501')
   const peer=(await clients[1].rpc('get_profile_disclosure_notice')).data;assert.ok(!(await call(clients[1],peer)).error)
   for(const c of clients){const r=await c.rpc('get_conversation_disclosure',args);assert.ok(!r.error);assert.deepEqual(r.data.fields,{})}
  })
  for(const [a,b,level] of [[3,2,1],[6,4,2],[9,6,3],[12,8,4]])await t.test(`informed enrollment releases level ${level} only after reciprocal messages; no photos`,async()=>{
   for(const [i,target] of [[0,a],[1,b]])while(counts[i]<target){assert.ok(!(await clients[i].rpc('send_message',{...args,p_body:'Hello!',p_request_id:randomUUID()})).error);counts[i]++}
   for(const [i,c] of clients.entries()){const r=await c.rpc('get_conversation_disclosure',args);assert.ok(!r.error);checkDisclosure(r.data,level,{name:i?'River':'Sky',bio:i?'Quiet trails and books.':'Music and long walks.',age,interests:['hiking','reading']})}
  })
  await t.test('withdrawal denies subsequent responses, preserves messages and matching Pause semantics',async()=>{
   assert.ok(!(await clients[0].rpc('revoke_profile_disclosure_enrollment')).error)
   for(const c of clients){assert.equal((await c.rpc('get_conversation_disclosure',args)).error?.code,'42501');assert.equal((await c.rpc('get_conversation_reveal_progress',args)).data.unlocked_level,4)}
   assert.equal(await owner(`select md5(string_agg(to_jsonb(p)::text,'' order by user_id)) from private.matching_participation p where user_id=any(array[${run.f.users.map(x=>q(x)+'::uuid').join(',')}]);`),participation)
  })
  await t.test('lost-response replay returns its old receipt but cannot reinstate withdrawn enrollment',async()=>{
   const r=await call(clients[0],n,receiptKey);assert.ok(!r.error);assert.equal(r.data.revision,1)
   const current=(await clients[0].rpc('get_my_profile_disclosure_enrollment')).data;assert.equal(current.active,false);assert.equal(current.revision,2)
   assert.equal((await clients[1].rpc('get_conversation_disclosure',args)).error?.code,'42501')
  })
  await t.test('reenrollment requires a fresh current grant and explicit affirmation',async()=>{
   assert.equal((await call(clients[0],n)).error?.code,'PT409')
   const fresh=(await clients[0].rpc('get_profile_disclosure_notice')).data
   assert.equal((await call(clients[0],fresh,randomUUID(),{p_confirm:false})).error?.code,'22023')
   const r=await call(clients[0],fresh);assert.ok(!r.error);assert.equal(r.data.revision,3)
   assert.ok(!(await clients[1].rpc('get_conversation_disclosure',args)).error)
  })
  await t.test('anonymous, service and worker roles cannot invoke enrollment APIs or read consent tables',async()=>{
   for(const role of ['anon','service_role','matching_shadow_worker'])for(const invocation of ['get_profile_disclosure_notice()','get_my_profile_disclosure_enrollment()',`enroll_profile_disclosure('profile-disclosure-notice-v1',gen_random_uuid(),0,gen_random_uuid(),true)`,'revoke_profile_disclosure_enrollment()'])assert.match((await psql(`set local role ${role};select public.${invocation};`,{role:null,raw:true})).stderr,/42501/)
   for(const role of ['anon','authenticated','service_role','matching_shadow_worker'])for(const table of ['profile_disclosure_enrollments','disclosure_notice_sessions','disclosure_enrollment_events','disclosure_enrollment_receipts'])for(const statement of [`select count(*) from private.${table}`,`delete from private.${table}`])assert.match((await psql(`set local role ${role};${statement};`,{role:null,raw:true})).stderr,/42501/)
   assert.equal(await owner(`select count(*) from private.profile_disclosure_enrollments where not(user_id=any(array[${run.f.users.map(x=>q(x)+'::uuid').join(',')}]));`),'0')
  })
  await t.test('suspended, deletion-pending and safety-excluded users cannot enroll using an earlier valid grant',async()=>{
   assert.ok(!(await clients[0].rpc('revoke_profile_disclosure_enrollment')).error)
   for(const column of ['suspended_at','deleting_at','safety_excluded']){
    const fresh=(await clients[0].rpc('get_profile_disclosure_notice')).data
    assert.equal(fresh.eligible,true)
    await owner(clockSql(run.f,'20:04',`update private.matching_account_state set ${column}=${column==='safety_excluded'?'true':'clock_timestamp()'} where user_id=${q(run.match.low)};`))
    try{
     const denied=(await clients[0].rpc('get_profile_disclosure_notice')).data
     assert.equal(denied.eligible,false);assert.equal(denied.token,null)
     assert.equal((await call(clients[0],fresh)).error?.code,'42501')
     assert.equal((await clients[0].rpc('get_my_profile_disclosure_enrollment')).data.active,false)
    }finally{await owner(clockSql(run.f,'20:04',`update private.matching_account_state set ${column}=${column==='safety_excluded'?'false':'null'} where user_id=${q(run.match.low)};`))}
   }
  })
 }finally{try{for(const c of clients)await c.auth.signOut()}finally{await finishFixture(run)}}
 await t.test('cutoff enrollment is versioned without changing immutable input facts; withdrawal invalidates the entire proposal',async()=>{
  const f=await publicationFixture({count:4,dailyFixed:true})
  try{
   const result=await adoptCutoff(f.round);assert.equal(result.status,'shadow_valid_release_blocked');assert.equal(result.pair_count,2)
   const digest=await owner(`select private.worker_evidence(${q(f.round)});`)
   await setTime(f,'19:56')
   await owner(auth(f.users[0],'select public.revoke_profile_disclosure_enrollment();'))
   assert.notEqual(await owner(`select private.worker_evidence(${q(f.round)});`),digest)
   const invalid=JSON.parse(await psql(`select private.worker_revalidate(${q(f.round)});`));assert.notEqual(invalid.status,'shadow_valid_release_blocked')
   assert.equal(await owner(`select withdrawn_at is not null from private.matching_round_participants where round_id=${q(f.round)} and user_id=${q(f.users[0])};`),'t')
   assert.equal(await owner(`select count(*) from private.daily_matches where round_id=${q(f.round)};`),'0')
  }finally{await cleanupPublicationFixture(f.round)}
 })
 await t.test('missing enrollment at cutoff excludes future participation; later enrollment cannot enter that round',async()=>{
  const f=await publicationFixture({count:2,dailyFixed:true,cached:false,freezeSnapshot:false})
  try{
   await setTime(f,'19:54');await owner(auth(f.users[0],'select public.revoke_profile_disclosure_enrollment();'));await freeze(f)
   assert.equal(await owner(`select not cutoff_eligible and exclusion_reason='disclosure_unenrolled' from private.matching_round_participants where round_id=${q(f.round)} and user_id=${q(f.users[0])};`),'t')
   await setTime(f,'19:56')
   await owner(auth(f.users[0],`do $e$declare n jsonb;begin n:=public.get_profile_disclosure_notice();perform public.enroll_profile_disclosure(n->>'notice_version',(n->>'token')::uuid,(n->'enrollment'->>'revision')::bigint,gen_random_uuid(),true);end$e$;`))
   assert.equal((JSON.parse(await owner(`select private.worker_dataset(${q(f.round)});`))).eligible_count,1)
  }finally{await cleanupPublicationFixture(f.round)}
 })
 await t.test('six protected accounts unchanged and all exact-scope synthetic consent/interests records removed',async()=>{
  await assertClean(before)
  assert.equal(await owner('select (select count(*) from private.profile_interests)+(select count(*) from private.profile_disclosure_enrollments)+(select count(*) from private.disclosure_notice_sessions)+(select count(*) from private.disclosure_enrollment_events)+(select count(*) from private.disclosure_enrollment_receipts);'),'0')
 })
})
async function enrollmentRace(user,n){
 const name='enrollment-'+randomUUID().slice(0,8);let signal;const ready=new Promise(r=>{signal=r})
 const controller=psql(`set application_name=${q(name+'-gate')};select pg_advisory_lock(2101,1);select 'held:'||pg_backend_pid();select pg_sleep(12);`,{role:null,raw:true,onOutput:s=>{const m=/held:(\d+)/.exec(s);if(m)signal(Number(m[1]))}})
 const pid=await Promise.race([ready,controller.then(()=>{throw Error('gate_controller_failed')})]),keys=[randomUUID(),randomUUID()]
 let jobs=[]
 try{
  jobs=keys.map((key,i)=>psql(`set local lock_timeout='11s';set application_name=${q(name+'-'+i)};${auth(user,`select public.enroll_profile_disclosure(${q(n.notice_version)},${q(n.token)},${n.enrollment.revision},${q(key)},true);`)}`,{role:null,raw:true}))
  let waiting=false
  for(let i=0;i<35;i++){if(await owner(`select count(*)=2 from pg_stat_activity where application_name in(${q(name+'-0')},${q(name+'-1')}) and wait_event_type='Lock';`)==='t'){waiting=true;break}await new Promise(r=>setTimeout(r,30))}
  assert.ok(waiting,'both independent sessions must actually wait on the admission gate')
 }finally{await owner(`select pg_cancel_backend(${pid}) where exists(select 1 from pg_stat_activity where pid=${pid} and application_name=${q(name+'-gate')});`);await controller}
 const results=await Promise.all(jobs);assert.equal(results.filter(r=>r.code===0).length,1)
 assert.match(results.find(r=>r.code!==0).stderr,/PT409/);assert.ok(results.every(r=>!/40P01|57014/.test(r.stderr)))
 return keys[results.findIndex(r=>r.code===0)]
}
