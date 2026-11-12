// Real PostgreSQL 17/WASM, in memory only. Installed migration bytes are never edited.
// Auth/lifecycle eligibility dependencies are deliberately synthetic. This verifies
// notification SQL, not the upstream safety/disclosure contracts or provider delivery.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const q=v=>"'"+String(v).replaceAll("'","''")+"'"
test('notification RPC security and lifecycle in isolated PostgreSQL', {skip:process.env.RUN_RESTRICTED_PUSH_SQL!=='1',timeout:60000},async t=>{
 const {PGlite}=await import('@electric-sql/pglite'),db=new PGlite()
 const source=await readFile(new URL('../supabase/pending-migrations/20261022040000_web_push_notifications.sql',import.meta.url),'utf8')
 const patch=await readFile(new URL('../supabase/pending-migrations/20261104133748_restricted_push_execution.sql',import.meta.url),'utf8')
 const user=id(1),peer=id(2),session=id(3),session2=id(4),conversation=id(5)
 const pub='B'+'A'.repeat(86),key='A'.repeat(22)
 try{
  await db.exec(`create schema private;create schema auth;
   create role anon;create role authenticated;create role service_role;
   create role beyuno_push_login login noinherit;
   create table auth.users(id uuid primary key,eligible boolean default true);
   create table auth.sessions(id uuid primary key,user_id uuid references auth.users,not_after timestamptz);
   create table public.profiles(id uuid primary key,onboarding_completed_at timestamptz);
   create table private.conversations(id uuid primary key,user_low uuid,user_high uuid,kind text,state text);
   create table private.messages(id uuid,conversation_id uuid,sender_id uuid);
   create table private.matching_rounds(id uuid,state text);
   create table private.daily_matches(id uuid,round_id uuid,user_low uuid,user_high uuid,conversation_id uuid,state text,release_id uuid,published_at timestamptz,expires_at timestamptz);
   create table private.account_deletions(user_id uuid,state text);
   create function private.fixture_now() returns timestamptz language sql as $$select current_setting('test.now')::timestamptz$$;
   create function private.lifecycle_gate() returns void language plpgsql as $$begin if current_setting('test.closed',true)='on' then raise exception using errcode='42501';end if;end$$;
   create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
   create function auth.jwt() returns jsonb language sql as $$select jsonb_build_object('session_id',current_setting('test.session',true))$$;
   create function private.privacy_available(u uuid) returns boolean language sql as $$select coalesce((select eligible from auth.users where id=u),false)$$;
   create function private.matching_verified_user() returns uuid language plpgsql as $$begin if not private.privacy_available(auth.uid()) then raise exception using errcode='42501';end if;return auth.uid();end$$;
   create function private.chat_notification_eligible(c uuid,u uuid,s uuid) returns boolean language sql as $$select private.privacy_available(u) and exists(select 1 from auth.sessions where id=s and user_id=u and (not_after is null or not_after>private.fixture_now())) and exists(select 1 from private.conversations where id=c and u in(user_low,user_high) and state='active')$$;
   set test.now='2026-11-09T12:00:00Z';`)
  // Omit only migration installation preflight/export, which are tested separately.
  // Controlled time substitution is local to this fresh in-memory fixture.
  const foundation=source.slice(source.indexOf('create role push_delivery_backend'),source.indexOf('-- Extend the existing own-data export'))
  const acl=source.slice(source.indexOf('do $acl$'),source.indexOf('do $security$'))
  await db.exec((foundation+acl).replaceAll('clock_timestamp()','private.fixture_now()'))
  await db.exec(patch.match(/create or replace function private\.push_backend_guard\(\)[\s\S]*?end \$body\$;/)[0])
  await db.exec(`grant push_delivery_backend to beyuno_push_login with admin false,inherit false,set true;
   insert into auth.users values(${q(user)},true),(${q(peer)},true);
   insert into auth.sessions values(${q(session)},${q(user)},null),(${q(session2)},${q(user)},null);
   insert into public.profiles values(${q(user)},private.fixture_now());
   insert into private.conversations values(${q(conversation)},${q(user)},${q(peer)},'temporary','active');
   update private.notification_config set enabled=true,public_key=${q(pub)};
   insert into private.notification_preferences(user_id,enabled,enabled_since) values(${q(user)},true,private.fixture_now()-interval '1 day');`)
  const as=async(role,sql)=>{
   await db.exec('savepoint role_scope')
   await db.exec(`set session authorization ${role};${role==='beyuno_push_login'?'set role push_delivery_backend;':''}`)
   try{return await db.query(sql)}catch(e){await db.exec('rollback to role_scope');throw e}
   finally{await db.exec('reset role;set session authorization postgres;release role_scope')}
  }
  const actor=async(sql,s=session)=>{
   await db.exec(`set request.jwt.claim.sub=${q(user)};set test.session=${q(s)}`)
   try{return await as('authenticated',sql)}finally{await db.exec("set request.jwt.claim.sub=''")}
  }
  const worker=async sql=>as('beyuno_push_login',sql)
  const value=async sql=>(await worker(sql)).rows[0].value
  const claim=()=>value('select private.push_claim() as value')
  const register=async(n,s=session)=>actor(`select public.register_my_push(${q(id(n))},${q('https://fcm.googleapis.com/fake/'+n)},${q(pub)},${q(key)})`,s)
  const intent=async(kind='message',sourceKey='one',expiry="private.fixture_now()+interval '5 minutes'")=>db.exec(`select private.push_intent(${q(user)},${q(conversation)},${q(kind)},${q(sourceKey)},private.fixture_now(),${expiry})`)
  const check=(name,fn)=>t.test(name,async()=>{
   await db.exec('begin')
   try{await fn()}finally{await db.exec('rollback')}
  })
  await check('all notification tables enforce RLS with no direct browser/worker grants',async()=>{
   const result=await db.query(`select c.relrowsecurity,has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE') as browser,has_table_privilege('push_delivery_backend',c.oid,'SELECT,INSERT,UPDATE,DELETE') as worker from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='private' and c.relname in('notification_config','notification_preferences','push_subscriptions','notification_events','notification_view_leases','notification_message_windows','notification_deliveries')`)
   assert.equal(result.rows.length,7);for(const r of result.rows)assert.deepEqual(r,{relrowsecurity:true,browser:false,worker:false})
   for(const role of ['anon','authenticated','service_role'])assert.equal((await db.query(`select has_function_privilege(${q(role)},'private.push_claim()','EXECUTE') as allowed`)).rows[0].allowed,false)
  })
  await check('registration is idempotent and strictly session-bound; logout cascades devices',async()=>{
   await register(10);await register(10)
   assert.equal((await db.query('select count(*)::int as count from private.push_subscriptions')).rows[0].count,1)
   // Expected permission errors require a savepoint in a real transaction.
   await db.exec('savepoint denied');await assert.rejects(register(10,session2),e=>e.code==='42501');await db.exec('rollback to denied')
   await db.exec(`delete from auth.sessions where id=${q(session)}`)
   assert.equal((await db.query('select count(*)::int as count from private.push_subscriptions')).rows[0].count,0)
  })
  await check('one event fans out to both devices exactly once and cooldown suppresses later events',async()=>{
   await register(10);await register(11,session2);await intent();await intent()
   const a=await claim(),b=await claim();assert.notEqual(a.id,b.id);assert.notEqual(a.binding,b.binding)
   assert.equal(await claim(),null);await intent('message','two');assert.equal(await claim(),null)
   assert.equal((await db.query("select count(*)::int as count from private.notification_events where state='suppressed'")).rows[0].count,1)
   assert.deepEqual(Object.keys(a).sort(),['id','lease','binding','endpoint','p256dh','auth','expires_at','attempts'].sort())
  })
  await check('fresh viewing leases suppress only the exact authorized conversation',async()=>{
   await register(10);await actor(`select public.touch_my_notification_view(${q(conversation)},${q(id(20))},true)`)
   await intent();assert.equal(await claim(),null)
   await db.exec("set test.now='2026-11-09T12:01:00Z'");await intent('message','after-lease');assert.ok(await claim())
  })
  await check('revoked account eligibility between claim and dispatch cancels before delivery',async()=>{
   await register(10);await intent();const job=await claim()
   await db.exec(`update auth.users set eligible=false where id=${q(user)}`)
   assert.equal(await value(`select private.push_authorize(${q(job.id)},${q(job.lease)}) as value`),false)
   assert.equal((await db.query('select state from private.notification_deliveries')).rows[0].state,'cancelled')
  })
  await check('expired leases become uncertain and cannot be claimed or acknowledged again',async()=>{
   await register(10);await intent();const job=await claim()
   await db.exec("set test.now='2026-11-09T12:00:31Z'");await worker('select private.push_tick()')
   assert.equal(await claim(),null)
   assert.equal(await value(`select private.push_result(${q(job.id)},${q(job.lease)},'accepted',30) as value`),false)
   assert.equal((await db.query('select state from private.notification_deliveries')).rows[0].state,'uncertain')
  })
  await check('retry delays, rotated leases and four-attempt cap are SQL-owned',async()=>{
   await register(10);await intent()
   for(let i=1;i<=4;i++){
    const job=await claim();assert.equal(job.attempts,i)
    assert.equal(await value(`select private.push_result(${q(job.id)},${q(job.lease)},'retry',30) as value`),true)
    assert.equal(await claim(),null)
    await db.exec(`set test.now=${q('2026-11-09T12:0'+Math.floor(i/2)+':'+(i%2?'30':'00')+'Z')}`)
   }
   assert.equal((await db.query('select state from private.notification_deliveries')).rows[0].state,'failed')
  })
  await check('opt-out cancels leased work, and re-enable never replays old events',async()=>{
   await register(10);await intent();const job=await claim()
   await actor('select public.set_my_notifications(false,false)');await actor('select public.set_my_notifications(true,false)')
   assert.equal(await value(`select private.push_authorize(${q(job.id)},${q(job.lease)}) as value`),false);assert.equal(await claim(),null)
  })
  await check('deletion immediately disables subscriptions and retained-history transition removes notification data',async()=>{
   await register(10);await intent();await claim()
   await db.exec(`insert into private.account_deletions values(${q(user)},'queued')`)
   assert.equal(await claim(),null)
   assert.equal((await db.query('select active from private.push_subscriptions')).rows[0].active,false)
   await db.exec("update private.account_deletions set state='retention_review'")
   for(const table of ['push_subscriptions','notification_events','notification_deliveries'])assert.equal((await db.query(`select count(*)::int as count from private.${table}`)).rows[0].count,0)
  })
  await check('expiry reminders honor Bucharest DST, 18:00–18:30, deduplication and actual expiry',async()=>{
   await register(10)
   await db.exec("update private.notification_preferences set enabled_since='2026-01-01'")
   for(const [date,hour]of [['2026-07-09',15],['2026-11-09',16]]){
    await db.exec(`delete from private.notification_events;delete from private.daily_matches;
     set test.now=${q(date+'T'+hour+':00:00Z')};
     insert into private.daily_matches values(${q(id(30))},${q(id(31))},${q(user)},${q(peer)},${q(conversation)},'open',${q(id(32))},private.fixture_now()-interval '1 hour',private.fixture_now()+interval '2 hours')`)
    await worker('select private.push_tick()');await worker('select private.push_tick()')
    assert.equal((await db.query("select count(*)::int as count from private.notification_events where kind='expiry'")).rows[0].count,1)
    await db.exec(`delete from private.notification_events;set test.now=${q(date+'T'+hour+':30:00Z')}`)
    await worker('select private.push_tick()');assert.equal((await db.query('select count(*)::int as count from private.notification_events')).rows[0].count,0)
    await db.exec(`set test.now=${q(date+'T'+hour+':01:00Z')};update private.daily_matches set expires_at=private.fixture_now()`)
    await worker('select private.push_tick()');assert.equal((await db.query('select count(*)::int as count from private.notification_events')).rows[0].count,0)
   }
  })
 }finally{await db.close()}
})
