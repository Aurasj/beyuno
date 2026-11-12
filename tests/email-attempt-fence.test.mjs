import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import * as candidate from '../scripts/email/fence-candidate.mjs'
import {emailFenceBodies} from '../scripts/email/fence-installation.mjs'
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
test('email attempt fence is additive and source-pinned',async()=>{
 const sql=await readFile('supabase/pending-migrations/'+candidate.filename,'utf8')
 assert.equal(createHash('sha256').update(sql).digest('hex'),candidate.sha256)
 assert.match(sql,/interval '23 hours'/);assert.match(sql,/for update/)
 assert.doesNotMatch(sql,/create role|cron\.|net\.http|production_enabled\s*=|notification_config|disable_signup|drop /i)
})
test('durable email SQL under restricted role in isolated PostgreSQL 17/WASM',{skip:process.env.RUN_RESTRICTED_PUSH_SQL!=='1',timeout:60000},async t=>{
 const {PGlite}=await import('@electric-sql/pglite'),db=new PGlite()
 try{
  const old=await readFile('supabase/migrations/20261020010000_safety_reporting_moderation.sql','utf8')
  const push=await readFile('supabase/pending-migrations/20261104133748_restricted_push_execution.sql','utf8')
  await db.exec(`create schema private;create schema auth;create schema supabase_migrations;
   create table supabase_migrations.schema_migrations(version text primary key,name text,statements text[]);
   create role anon;create role authenticated;create role service_role;create role safety_email_backend nologin noinherit;
   create role beyuno_safety_email_login login noinherit;grant safety_email_backend to beyuno_safety_email_login with admin false,inherit false,set true;
   grant usage on schema private to safety_email_backend;
   create table auth.users(id uuid primary key,email text,deleted_at timestamptz,email_confirmed_at timestamptz);
   create table private.safety_notices(id uuid primary key,user_id uuid);
   create function private.lifecycle_gate() returns void language plpgsql as $$begin if current_setting('test.closed',true)='on' then raise exception using errcode='42501';end if;end$$;
   create function private.safety_now() returns timestamptz language sql as $$select current_setting('test.now')::timestamptz$$;
   set test.now='2026-11-10T12:00:00Z';
   ${old.match(/create table private\.safety_email_outbox \([\s\S]*?\n\);/)[0]}
   ${old.match(/create function private\.safety_email_claim\(\)[\s\S]*?end\$\$;/)[0]}
   ${old.match(/create function private\.safety_email_finish\([\s\S]*?end\$\$;/)[0]}
   alter table private.safety_email_outbox enable row level security;
   revoke all on private.safety_email_outbox from public,anon,authenticated,service_role,safety_email_backend;
   revoke all on function private.safety_email_claim(),private.safety_email_finish(uuid,uuid,boolean) from public,anon,authenticated,service_role;
   grant execute on function private.safety_email_claim(),private.safety_email_finish(uuid,uuid,boolean) to safety_email_backend;`)
  for(let i=0;i<56;i++)await db.query('insert into supabase_migrations.schema_migrations values($1,$2,$3)',[String(i),'fixture',[null]])
  await db.query('insert into supabase_migrations.schema_migrations values($1,$2,$3)',['20261104133748','restricted_push_execution',[push]])
  const source=await readFile('supabase/pending-migrations/'+candidate.filename,'utf8')
  // Only the single-user WASM database identity differs; never edit source bytes.
  await db.exec(source.replace("current_database()<>'postgres'","current_database()<>'template1'"))
  await db.exec(`insert into auth.users values('${id(1)}','synthetic@example.invalid',null,private.safety_now());
   insert into private.safety_notices values('${id(2)}','${id(1)}');insert into private.safety_email_outbox(id,notice_id) values('${id(3)}','${id(2)}');`)
  const as=async(sql,args=[])=>{
   await db.exec('savepoint worker;set session authorization beyuno_safety_email_login;set role safety_email_backend')
   try{return (await db.query(sql,args)).rows[0]?.value}catch(e){await db.exec('rollback to worker');throw e}
   finally{await db.exec('reset role;set session authorization postgres;release worker')}
  }
  const claim=async()=> (await as('select private.safety_email_claim() as value'))[0]
  const attempt=(j,h='a'.repeat(64))=>as('select private.safety_email_attempt($1,$2,$3) as value',[j.id,j.token,h])
  const result=(j,accepted=true,h='a'.repeat(64))=>as('select private.safety_email_attempt_result($1,$2,$3,$4) as value',[j.id,j.token,h,accepted])
  const finish=j=>as('select private.safety_email_finish($1,$2,true) as value',[j.id,j.token])
  const row=async()=>(await db.query('select * from private.safety_email_outbox')).rows[0]
  const check=(name,fn)=>t.test(name,async()=>{await db.exec('begin');try{await fn()}finally{await db.exec('rollback')}})
  await check('prepared installation prosrc expectations match all three actual PostgreSQL bodies verbatim',async()=>{
   for(const [name,body]of Object.entries(emailFenceBodies(source))){
    const r=await db.query("select encode(sha256(convert_to(prosrc,'UTF8')),'hex') as hash from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname=$1",[name])
    assert.equal(r.rows.length,1);assert.equal(r.rows[0].hash,createHash('sha256').update(body).digest('hex'))
   }
  })
  await check('browser/service roles and capability have no direct journal access',async()=>{
   for(const role of ['anon','authenticated','service_role','safety_email_backend'])assert.equal((await db.query("select has_table_privilege($1,'private.safety_email_outbox','SELECT,INSERT,UPDATE,DELETE') as allowed",[role])).rows[0].allowed,false)
   for(const role of ['anon','authenticated','service_role'])for(const fn of ['private.safety_email_attempt(uuid,uuid,text)','private.safety_email_attempt_result(uuid,uuid,text,boolean)'])assert.equal((await db.query('select has_function_privilege($1,$2,\'EXECUTE\') as allowed',[role,fn])).rows[0].allowed,false)
  })
  await check('first send is persistently payload-bound; accepted acknowledgment is idempotent',async()=>{
   const j=await claim();assert.equal((await attempt(j)).status,'dispatch');assert.equal((await row()).provider_payload_hash,'a'.repeat(64))
   await result(j);await result(j);assert.equal((await attempt(j)).status,'already_accepted');await finish(j)
   assert.equal((await row()).state,'delivered')
  })
  await check('uncertain send recovers the same key within the original window and stale leases cannot acknowledge',async()=>{
   const first=await claim();await attempt(first);await result(first,false);const started=(await row()).provider_started_at
   await db.exec("set test.now='2026-11-10T12:03:00Z'");const next=await claim();assert.equal(next.id,first.id);assert.notEqual(next.token,first.token)
   await assert.rejects(result(first),e=>e.code==='40001');assert.equal((await attempt(next)).idempotency_key,first.id)
   assert.deepEqual((await row()).provider_started_at,started);await result(next);await finish(next)
  })
  await check('lost finish acknowledgment never repeats a durably accepted provider request',async()=>{
   const first=await claim();await attempt(first);await result(first)
   await db.exec("set test.now='2026-11-11T13:00:00Z'");const next=await claim()
   assert.equal((await attempt(next)).status,'already_accepted');await finish(next);assert.equal((await row()).state,'delivered')
  })
  await check('23-hour cutoff leaves visible operator debt and prevents new provider dispatch',async()=>{
   const j=await claim();await attempt(j)
   await db.exec("set test.now='2026-11-11T11:00:00Z'")
   assert.equal(await claim(),undefined);const r=await row();assert.equal(r.provider_review_required,true);assert.equal(r.provider_accepted_at,null)
  })
  await check('recipient/sender payload change cannot become a fresh send',async()=>{
   const j=await claim();await attempt(j);assert.equal((await attempt(j,'b'.repeat(64))).status,'operator_review')
   assert.equal((await row()).provider_review_required,true)
  })
  await check('wrong lease, malformed digest, deleted recipient and lifecycle revocation fail closed',async()=>{
   const j=await claim();await assert.rejects(attempt({...j,token:id(99)}),e=>e.code==='40001')
   await assert.rejects(attempt(j,'invalid'),e=>e.code==='22023')
   await db.exec('update auth.users set deleted_at=private.safety_now()');await assert.rejects(attempt(j),e=>e.code==='42501')
   await db.exec("set test.closed='on'");await assert.rejects(attempt(j),e=>e.code==='42501')
   assert.equal((await row()).provider_started_at,null)
  })
  await check('transaction rollback discards a permit before any external dispatch',async()=>{
   const j=await claim();await db.exec('savepoint before_permit');await attempt(j);await db.exec('rollback to before_permit;release before_permit')
   assert.equal((await row()).provider_started_at,null)
  })
  await check('an old attempted job cannot be reinterpreted by installation',async()=>{
   await db.exec("update private.safety_email_outbox set attempts=1;savepoint installation")
   const pre=source.slice(source.indexOf('do $pre$'),source.indexOf('end $pre$;')+'end $pre$;'.length).replace("current_database()<>'postgres'","current_database()<>'template1'")
   await assert.rejects(db.exec(pre),/EMAIL58_HISTORICAL_ATTEMPT_REVIEW_REQUIRED/);await db.exec('rollback to installation;release installation')
   assert.equal((await row()).attempts,1)
  })
  assert.equal(createHash('sha256').update(await readFile('supabase/pending-migrations/'+candidate.filename)).digest('hex'),candidate.sha256)
 }finally{await db.close()}
})
