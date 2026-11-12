// Isolated in-memory PostgreSQL only; no protected fixture, SQL LOGIN or SMTP.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
test('actual moderation email SQL fences restricted workers and recovery', {skip:process.env.RUN_RESTRICTED_PUSH_SQL!=='1',timeout:60000},async t=>{
 const {PGlite}=await import('@electric-sql/pglite'),db=new PGlite()
 try{
  const source=await readFile(new URL('../supabase/migrations/20261020010000_safety_reporting_moderation.sql',import.meta.url),'utf8')
  await db.exec(`create schema private;create schema auth;
   create role anon;create role authenticated;create role service_role;
   create role safety_email_backend nologin noinherit;
   create role beyuno_safety_email_login login noinherit;
   grant safety_email_backend to beyuno_safety_email_login with admin false,inherit false,set true;
   grant usage on schema private to safety_email_backend;
   create table auth.users(id uuid primary key,email text,deleted_at timestamptz,email_confirmed_at timestamptz);
   create table private.safety_notices(id uuid primary key,user_id uuid);
   create function private.lifecycle_gate() returns void language plpgsql as $$begin if current_setting('test.closed',true)='on' then raise exception using errcode='42501';end if;end$$;
   create function private.safety_now() returns timestamptz language sql as $$select current_setting('test.now')::timestamptz$$;
   set test.now='2026-11-09T12:00:00Z';
   ${source.match(/create table private\.safety_email_outbox \([\s\S]*?\n\);/)[0]}
   ${source.match(/create function private\.safety_email_claim\(\)[\s\S]*?end\$\$;/)[0]}
   ${source.match(/create function private\.safety_email_finish\([\s\S]*?end\$\$;/)[0]}
   alter table private.safety_email_outbox enable row level security;
   revoke all on private.safety_email_outbox from public,anon,authenticated,service_role,safety_email_backend;
   revoke all on function private.safety_email_claim(),private.safety_email_finish(uuid,uuid,boolean) from public,anon,authenticated,service_role;
   grant execute on function private.safety_email_claim(),private.safety_email_finish(uuid,uuid,boolean) to safety_email_backend;
   insert into auth.users values('${id(1)}','synthetic@example.invalid',null,private.safety_now());
   insert into private.safety_notices values('${id(2)}','${id(1)}');
   insert into private.safety_email_outbox(id,notice_id) values('${id(3)}','${id(2)}');`)
  const call=async sql=>{
   await db.exec('savepoint worker;set session authorization beyuno_safety_email_login;set role safety_email_backend')
   try{return (await db.query(sql)).rows[0]?.value}catch(e){await db.exec('rollback to worker');throw e}
   finally{await db.exec('reset role;set session authorization postgres;release worker')}
  }
  const claim=()=>call('select private.safety_email_claim() as value')
  const finish=(job,delivered=true,token=job.token)=>call(`select private.safety_email_finish('${job.id}','${token}',${delivered}) as value`)
  const check=(name,fn)=>t.test(name,async()=>{await db.exec('begin');try{await fn()}finally{await db.exec('rollback')}})
  await check('browser/service roles have no worker execution or outbox table privilege',async()=>{
   for(const role of ['anon','authenticated','service_role']){
    const row=(await db.query(`select has_function_privilege('${role}','private.safety_email_claim()','EXECUTE') as execution,has_table_privilege('${role}','private.safety_email_outbox','SELECT,INSERT,UPDATE,DELETE') as table_access`)).rows[0]
    assert.deepEqual(row,{execution:false,table_access:false})
   }
   assert.equal((await db.query("select has_table_privilege('safety_email_backend','private.safety_email_outbox','SELECT,INSERT,UPDATE,DELETE') as allowed")).rows[0].allowed,false)
  })
  await check('restricted role claims once; wrong lease denied; acknowledgment is idempotent',async()=>{
   const [job]=await claim();assert.ok(job.token);assert.deepEqual(await claim(),[])
   await assert.rejects(finish(job,true,id(99)),e=>e.code==='40001')
   await finish(job);await finish(job);assert.deepEqual(await claim(),[])
  })
  await check('lost acknowledgment can reclaim the same job ID with a new lease after timeout',async()=>{
   const [first]=await claim();await db.exec("set test.now='2026-11-09T12:02:00Z'")
   const [second]=await claim();assert.equal(first.id,second.id);assert.notEqual(first.token,second.token)
   await assert.rejects(finish(first),e=>e.code==='40001');await finish(second)
  })
  await check('five provider failures are bounded and visibly failed, never implicitly delivered',async()=>{
   for(let i=0;i<5;i++){const [job]=await claim();await finish(job,false)}
   assert.deepEqual(await claim(),[]);assert.equal((await db.query('select state from private.safety_email_outbox')).rows[0].state,'failed')
  })
  await check('deleted/unconfirmed recipients and closed lifecycle never produce delivery jobs',async()=>{
   await db.exec('update auth.users set email_confirmed_at=null');assert.deepEqual(await claim(),[])
   await db.exec('update auth.users set email_confirmed_at=private.safety_now(),deleted_at=private.safety_now()');assert.deepEqual(await claim(),[])
   await db.exec("set test.closed='on'");await assert.rejects(claim(),e=>e.code==='42501')
  })
 }finally{await db.close()}
})
