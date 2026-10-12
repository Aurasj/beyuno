import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'

const enabled=process.env.RUN_LOCAL_MATCHING_DB_TESTS==='1'
function psql(sql,onOutput=()=>{}) {
  const child=spawn('docker',['exec','-i','supabase_db_dating-app','psql','-X','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose','-Atq'],{stdio:['pipe','pipe','pipe']})
  let stdout='',stderr=''
  const done=new Promise((resolve,reject)=>{
    child.on('error',reject)
    child.stdout.on('data',d=>{stdout+=d;onOutput(stdout)})
    child.stderr.on('data',d=>{stderr+=d})
    child.on('close',code=>resolve({code,stdout,stderr}))
  })
  child.stdin.end(sql)
  return done
}
function auth(u,sql) {return `select set_config('request.jwt.claims','{"sub":"${u}","role":"authenticated"}',true); set local role authenticated; ${sql}`}
const tx=sql=>`begin; set local lock_timeout='8s'; set local statement_timeout='12s'; ${sql} commit;`
const good=r=>assert.equal(r.code,0,r.stderr)
const denied=r=>{assert.notEqual(r.code,0);assert.match(r.stderr,/42501/)}
const vote=(f,u,choice='keep',rev=0,key=randomUUID())=>auth(u,`select public.set_match_vote('${f.m}','${choice}',${rev},'${key}');`)
const finalize=f=>`select private.lifecycle_finalize('${f.m}');`
function assignment(f,a,b,p,r=f.r,c=f.c,m=f.m,release=f.release) {
  return `select pg_advisory_xact_lock(2101,1);
  insert into private.matching_rounds(id,round_date,policy_version) select '${r}',coalesce(max(round_date),'2300-01-01'::date)+1,'phase-2.3-race-fixture' from private.matching_rounds;
  insert into private.conversations(id,user_low,user_high) values('${c}',least('${a}'::uuid,'${b}'::uuid),greatest('${a}'::uuid,'${b}'::uuid));
  insert into private.matching_release_receipts values('${release}','${r}','synthetic_fixture',${p});
  insert into private.daily_matches(id,round_id,conversation_id,user_low,user_high,release_id,published_at,state)
   select '${m}','${r}','${c}',least('${a}'::uuid,'${b}'::uuid),greatest('${a}'::uuid,'${b}'::uuid),'${release}',published_at,'open'
   from private.matching_release_receipts where id='${release}';`
}
async function fixture(seconds=3600,choices=[]) {
  const f=Object.fromEntries(['a','b','z','w','r','c','m','release'].map(k=>[k,randomUUID()]))
  f.users=[f.a,f.b,f.z,f.w]; f.rounds=[f.r]
  const users=f.users.map(u=>`'${u}'::uuid`).join(',')
  good(await psql(tx(`insert into auth.users(id,email,email_confirmed_at,is_anonymous,raw_user_meta_data)
   select u,u::text||'@lifecycle-race.invalid',clock_timestamp(),false,
   jsonb_build_object('birth_date','1990-01-01','age_confirmed',true,'terms_accepted',true,'terms_version',
    (select version from public.legal_documents where document_type='terms' and is_active)) from unnest(array[${users}]) u;
   ${assignment(f,f.a,f.b,`clock_timestamp()-interval '24 hours'+interval '${seconds} seconds'`)}
   ${choices.map((choice,i)=>`insert into private.match_votes select '${f.m}','${f.users[i]}','${choice}',1,published_at+interval '1 second' from private.daily_matches where id='${f.m}';`).join('\n')}`)))
  return f
}
async function cleanup(f) {
  const users=f.users.map(u=>`'${u}'`).join(',')
  const ms=`select id from private.daily_matches where user_low in(${users}) or user_high in(${users})`
  good(await psql(tx(`delete from private.lifecycle_receipts where actor_id in(${users});
   delete from private.connections where origin_match_id in(${ms});
   delete from private.match_votes where match_id in(${ms});
   delete from private.pair_history where user_low in(${users}) or user_high in(${users});
   delete from private.published_assignments where match_id in(${ms});
   delete from private.match_participants where match_id in(${ms});
   delete from private.daily_matches where id in(${ms});
   delete from private.conversations where user_low in(${users}) or user_high in(${users});
   delete from private.matching_release_receipts where round_id in(${f.rounds.map(r=>`'${r}'`).join(',')});
   delete from private.matching_rounds where id in(${f.rounds.map(r=>`'${r}'`).join(',')});
   delete from auth.users where id in(${users});`)))
  const remaining=await psql(`select count(*) from auth.users where id in(${users});`)
  good(remaining);assert.equal(remaining.stdout.trim(),'0')
}
async function race(first,second,hold=1) {
  let resolveReady
  const ready=new Promise(resolve=>{resolveReady=resolve})
  const holder=psql(tx(`${first} select 'holder_ready'; select pg_sleep(${hold});`),s=>{if(s.includes('holder_ready'))resolveReady()})
  await Promise.race([ready,holder.then(r=>{throw new Error(`Holder ended before contender: ${r.stderr}`)})])
  const contender=psql(tx(second))
  const results=await Promise.all([holder,contender])
  for(const r of results) assert.doesNotMatch(r.stderr,/40P01|55P03|57014/,'no deadlock or unexpected timeout')
  return results
}
async function withFixture(seconds,choices,run) {const f=await fixture(seconds,choices);try{await run(f)}finally{await cleanup(f)}}

test('lifecycle independent-session races', {skip:!enabled,timeout:90000}, async t=>{
  await t.test('two parallel first votes: one succeeds, stale revision rejected',()=>withFixture(3600,[],async f=>{
    const [a,b]=await race(vote(f,f.a),vote(f,f.a,'let_go'));good(a);assert.match(b.stderr,/40001/)
  }))
  await t.test('competing Keep to Let go changes preserve revision order',()=>withFixture(3600,['keep'],async f=>{
    const [a,b]=await race(vote(f,f.a,'let_go',1),vote(f,f.a,'keep',1));good(a);assert.match(b.stderr,/40001/)
    const r=await psql(`select choice||':'||revision from private.match_votes where match_id='${f.m}';`);good(r);assert.equal(r.stdout.trim(),'let_go:2')
  }))
  await t.test('accepted last vote commits after deadline; finalizer waits and sees Keep',()=>withFixture(2,['keep'],async f=>{
    const [a,b]=await race(vote(f,f.b),finalize(f),3);good(a);good(b);assert.match(b.stdout,/kept/)
  }))
  await t.test('vote arriving before deadline but admitted afterward is rejected',()=>withFixture(2,[],async f=>{
    const [a,b]=await race('select private.lifecycle_gate();',vote(f,f.a),3);good(a);denied(b)
  }))
  await t.test('two finalizers create exactly one Connection',()=>withFixture(-1,['keep','keep'],async f=>{
    const results=await race(finalize(f),finalize(f));results.forEach(good)
    const r=await psql(`select count(*) from private.connections where origin_match_id='${f.m}';`);good(r);assert.equal(r.stdout.trim(),'1')
  }))
  await t.test('lost response concurrent retry returns original receipt without recasting',()=>withFixture(3600,[],async f=>{
    const key=randomUUID();const results=await race(vote(f,f.a,'keep',0,key),vote(f,f.a,'keep',0,key));results.forEach(good)
    const r=await psql(`select revision from private.match_votes where match_id='${f.m}';`);good(r);assert.equal(r.stdout.trim(),'1')
  }))
  await t.test('Block before waiting vote revokes access',()=>withFixture(3600,[],async f=>{
    const [a,b]=await race(auth(f.a,`select public.block_matching_user('${f.b}',0,'${randomUUID()}');`),vote(f,f.b));good(a);denied(b)
  }))
  await t.test('Block racing finalization cannot create an active Connection',()=>withFixture(-1,['keep','keep'],async f=>{
    const [a,b]=await race(auth(f.a,`select public.block_matching_user('${f.b}',0,'${randomUUID()}');`),finalize(f));good(a);good(b);assert.match(b.stdout,/safety_closed/)
  }))
  await t.test('finalization commits before waiting Block: Connection then safety-closes',()=>withFixture(-1,['keep','keep'],async f=>{
    const [a,b]=await race(finalize(f),auth(f.a,`select public.block_matching_user('${f.b}',0,'${randomUUID()}');`));good(a);good(b)
    const r=await psql(`select m.state||':'||c.state||':'||cn.state from private.daily_matches m join private.conversations c on c.id=m.conversation_id join private.connections cn on cn.origin_match_id=m.id where m.id='${f.m}';`)
    good(r);assert.equal(r.stdout.trim(),'kept:closed:safety_closed')
  }))
  await t.test('End Connection racing peer summary revokes both participants',()=>withFixture(-1,['keep','keep'],async f=>{
    good(await psql(tx(finalize(f))));const r=await psql(`select id from private.connections where origin_match_id='${f.m}';`);good(r)
    const [a,b]=await race(auth(f.a,`select public.end_connection('${r.stdout.trim()}',true,'${randomUUID()}');`),auth(f.b,`select public.get_conversation_summary('${f.c}');`));good(a);denied(b)
  }))
  await t.test('concurrent overlapping assignments: first commits, second exclusion fails',()=>withFixture(3600,[],async f=>{
    const ids=Array.from({length:8},()=>randomUUID());f.rounds.push(ids[0],ids[4])
    const p="'2049-01-01T00:00Z'::timestamptz"
    const [a,b]=await race(assignment(f,f.a,f.z,p,...ids.slice(0,4)),assignment(f,f.a,f.w,p,...ids.slice(4)));good(a);assert.match(b.stderr,/23P01/)
  }))
  await t.test('concurrent adjacent half-open reservations both commit',()=>withFixture(3600,[],async f=>{
    const ids=Array.from({length:8},()=>randomUUID());f.rounds.push(ids[0],ids[4])
    const [a,b]=await race(assignment(f,f.a,f.z,"'2049-01-01T00:00Z'::timestamptz",...ids.slice(0,4)),assignment(f,f.a,f.w,"'2049-01-02T00:00Z'::timestamptz",...ids.slice(4)));good(a);good(b)
  }))
  await t.test('safety restriction racing an active relationship vote closes it',()=>withFixture(3600,[],async f=>{
    const [a,b]=await race(`select private.matching_set_account_state('${f.a}',1,null,null,true);`,vote(f,f.b));good(a);denied(b)
  }))
})
