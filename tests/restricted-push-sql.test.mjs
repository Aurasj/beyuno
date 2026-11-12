import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,readdir} from 'node:fs/promises'
import {restrictedPushInstaller,restrictedPushVerifier} from '../scripts/push/restricted-installation.mjs'
const candidate='20261104133748_restricted_push_execution.sql'
test('restricted push correction in isolated PostgreSQL 17 WASM', {skip:process.env.RUN_RESTRICTED_PUSH_SQL!=='1',timeout:60000},async t=>{
 assert.equal(JSON.parse(await readFile(new URL('../node_modules/@electric-sql/pglite/package.json',import.meta.url))).version,'0.3.16')
 const {PGlite}=await import('@electric-sql/pglite'),db=new PGlite({database:'postgres'})
 try{
  const migration=await readFile(new URL('../supabase/pending-migrations/20261022040000_web_push_notifications.sql',import.meta.url),'utf8')
  const original=migration.match(/create function private\.push_backend_guard\(\).*?\$\$;/s)[0]
  const ready=migration.match(/create function private\.push_ready\(\).*?\$\$;/s)[0]
  await db.exec(`create schema private;create schema auth;create schema supabase_migrations;
   create table supabase_migrations.schema_migrations(version text primary key,statements text[],name text);
   create table private.notification_config(singleton boolean,enabled boolean,public_key text,application_origin text);insert into private.notification_config values(true,false,null,'https://beyuno.example.invalid');
   create table private.operational_boundary(singleton boolean,production_enabled boolean);insert into private.operational_boundary values(true,false);
   create table private.beta_environment(singleton boolean,clean_initialized boolean);insert into private.beta_environment values(true,false);
   create role push_delivery_backend nologin noinherit;
   create role beyuno_push_login login noinherit;
   create role stranger login noinherit;
   create role service_role nologin noinherit;create role authenticated nologin noinherit;create role anon nologin noinherit;
   grant push_delivery_backend to postgres;
   grant push_delivery_backend to beyuno_push_login,stranger with admin false,inherit false,set true;
   grant usage on schema private to push_delivery_backend;
   create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
   create function private.lifecycle_gate() returns void language plpgsql as $$begin if current_setting('test.lifecycle_closed',true)='on' then raise exception using errcode='42501';end if;end$$;
   ${original}
   ${ready}
   revoke all on function private.push_backend_guard(),private.push_ready() from public,anon,authenticated,service_role,push_delivery_backend;
   grant execute on function private.push_ready() to push_delivery_backend;`)
  const historical=(await readdir(new URL('../supabase/migrations/',import.meta.url))).filter(f=>f.endsWith('.sql')).sort()
  const pending=['20261022010000_account_privacy.sql','20261022020000_disclosure_photo_notice.sql','20261022030000_chat_realtime_notifications.sql','20261022040000_web_push_notifications.sql','20261030162412_photo_ingress_quarantine.sql']
  assert.equal(historical.length,51)
  for(const [i,file]of [...historical,...pending].entries()){
   const source=await readFile(new URL('../supabase/'+(i<51?'migrations/':'pending-migrations/')+file,import.meta.url),'utf8')
   await db.query('insert into supabase_migrations.schema_migrations values($1,$2,$3)',[file.slice(0,14),i===0?null:[source],file.slice(15,-4)])
  }
  const snapshot=async()=>(await db.query(`select jsonb_build_object('ledger',(select jsonb_agg(to_jsonb(m) order by version) from supabase_migrations.schema_migrations m),'config',(select jsonb_agg(to_jsonb(c)) from private.notification_config c),'production',(select jsonb_agg(to_jsonb(c)) from private.operational_boundary c),'beta',(select jsonb_agg(to_jsonb(c)) from private.beta_environment c),'roles',(select jsonb_agg(jsonb_build_array(rolname,rolcanlogin,rolsuper,rolinherit,rolcreaterole,rolbypassrls) order by rolname) from pg_roles),'acl',(select jsonb_build_array(proowner,proacl,prosecdef,proconfig) from pg_proc where oid='private.push_backend_guard()'::regprocedure)) as value`)).rows[0].value
  const before=await snapshot(),productionSql=await readFile(new URL('../supabase/pending-migrations/'+candidate,import.meta.url),'utf8')
  // PGlite single-user mode uses template1 and cannot reproduce the Cloud's
  // original migration-1 statement representation. Substitute ONLY those two
  // fixture identity constants in memory; the candidate bytes remain untouched.
  const fixtureHash=(await db.query("select encode(sha256(convert_to(jsonb_agg(to_jsonb(m) order by version)::text,'UTF8')),'hex') as hash from supabase_migrations.schema_migrations m")).rows[0].hash
  assert.ok(productionSql.includes("current_database()<>'postgres'"));assert.ok(productionSql.includes('8736f198114f15ac1974e7ee95416b49769f10c9f53ffa2d3187073d4a3b98da'))
  const sql=productionSql.replace("current_database()<>'postgres'","current_database()<>'template1'").replace('8736f198114f15ac1974e7ee95416b49769f10c9f53ffa2d3187073d4a3b98da',fixtureHash)
  const call=async(user='beyuno_push_login',role='push_delivery_backend',query='select private.push_ready()')=>{
   await db.exec(`set session authorization ${user};${role?'set role '+role+';':''}`)
   try{return await db.query(query)}finally{await db.exec('reset role;set session authorization postgres')}
  }
  await t.test('migration55 fixture exposes only the worker RPC, never its internal guard',async()=>{
   const row=(await db.query("select has_function_privilege('push_delivery_backend','private.push_backend_guard()','EXECUTE') as guard,has_function_privilege('push_delivery_backend','private.push_ready()','EXECUTE') as ready")).rows[0]
   assert.deepEqual(row,{guard:false,ready:true})
   await assert.rejects(call('beyuno_push_login','push_delivery_backend','select private.push_backend_guard()'),e=>e.code==='42501')
  })
  await t.test('original guard rejects the dedicated LOGIN',async()=>{await assert.rejects(call(),e=>e.code==='42501')})
  await t.test('candidate rollback preserves original source, ACLs and all fixture records',async()=>{
   await db.exec('begin')
   await db.exec(sql.replace('\nbegin;','\n').replace('\ncommit;','\n'))
   await db.exec('rollback');await assert.rejects(call(),e=>e.code==='42501');assert.deepEqual(await snapshot(),before)
  })
  let upgraded=false
  await t.test('synthetic 56-entry fixture prefix compiles and upgrades atomically',async()=>{
   try{await db.exec(sql)}catch(e){await db.exec('rollback');throw Error('ISOLATED_UPGRADE_'+(/^RPUSH_[A-Z_]+$/.test(e.message)?e.message:e.code))}
   upgraded=true
   assert.deepEqual(await snapshot(),before)
  })
  if(!upgraded)throw Error('ISOLATED_UPGRADE_STOPPED')
  await t.test('dedicated LOGIN and original owner path pass through the SECURITY DEFINER worker RPC only',async()=>{
   await call();await call('postgres')
   await assert.rejects(call('beyuno_push_login','push_delivery_backend','select private.push_backend_guard()'),e=>e.code==='42501')
  })
  await t.test('foreign LOGIN, browser/service roles and role-none are denied',async()=>{
   for(const [user,role]of [['stranger','push_delivery_backend'],['postgres',''],['authenticated',''],['anon',''],['service_role','']])await assert.rejects(call(user,role),e=>e.code==='42501')
  })
  await t.test('signed actor and closed lifecycle still deny the worker',async()=>{
   await db.exec("set request.jwt.claim.sub='00000000-0000-4000-8000-000000000001'")
   await assert.rejects(call(),e=>e.code==='42501');await db.exec("set request.jwt.claim.sub='';set test.lifecycle_closed='on'")
   await assert.rejects(call(),e=>e.code==='42501');await db.exec("set test.lifecycle_closed='off'")
  })
  await t.test('unsafe LOGIN flags and extra memberships deny dispatch',async()=>{
   await db.exec('alter role beyuno_push_login inherit');await assert.rejects(call(),e=>e.code==='42501');await db.exec('alter role beyuno_push_login noinherit')
   await db.exec('create role extra;grant extra to beyuno_push_login with inherit false,set true');await assert.rejects(call(),e=>e.code==='42501');await db.exec('revoke extra from beyuno_push_login')
  })
  await t.test('capability parents and admin membership cannot widen execution authority',async()=>{
   await db.exec('grant extra to push_delivery_backend');await assert.rejects(call(),e=>e.code==='42501');await db.exec('revoke extra from push_delivery_backend')
   await db.exec('grant push_delivery_backend to beyuno_push_login with admin true,inherit false,set true');await assert.rejects(call(),e=>e.code==='42501');await db.exec('grant push_delivery_backend to beyuno_push_login with admin false,inherit false,set true')
  })
  await t.test('rolling back a later replacement preserves the upgraded guard',async()=>{
   await db.exec('begin');await db.exec(original.replace('create function','create or replace function'));await db.exec('rollback');await call()
  })
  await t.test('replay fails closed without repairing or recording a ledger row',async()=>{
   await assert.rejects(db.exec(sql),e=>e.message==='RPUSH_SOURCE_OR_SECURITY');await db.exec('rollback')
   assert.equal((await db.query('select count(*)::int as count from supabase_migrations.schema_migrations')).rows[0].count,56)
  })
  await t.test('prepared installer atomically records only the pinned 57th source and independent verifier rejects drift',async()=>{
   await db.exec(original.replace('create function','create or replace function'))
   const literal="'"+productionSql.replaceAll("'","''")+"'"
   const fixture=source=>source.split(literal).map(part=>part.replaceAll("current_database()<>'postgres'","current_database()<>'template1'").replaceAll('8736f198114f15ac1974e7ee95416b49769f10c9f53ffa2d3187073d4a3b98da',fixtureHash)).join(literal)
   const corrected=restrictedPushInstaller(productionSql),denied="or has_function_privilege('push_delivery_backend','private.push_backend_guard()','EXECUTE')"
   assert.ok(corrected.includes(denied))
   // Reproduce the Cloud failure using only the old contradictory validator.
   const beforeFailed=await snapshot()
   await assert.rejects(db.exec(fixture(corrected.replace(denied,denied.replace('or has_','or not has_')))),e=>e.message==='RPUSH57_SECURITY')
   await db.exec('rollback');assert.deepEqual(await snapshot(),beforeFailed)
   await db.exec(fixture(corrected))
   const row=(await db.query('select * from supabase_migrations.schema_migrations order by version desc limit 1')).rows[0]
   assert.equal(row.version,'20261104133748');assert.deepEqual(row.statements,[productionSql])
   await db.exec(fixture(restrictedPushVerifier(productionSql)));await call()
   await assert.rejects(call('beyuno_push_login','push_delivery_backend','select private.push_backend_guard()'),e=>e.code==='42501')
   // Privilege-drift injection is confined to this disposable test transaction.
   await db.exec('begin;grant execute on function private.push_backend_guard() to push_delivery_backend')
   // Use the unchanged assertions inside the test's already-open transaction;
   // a nested BEGIN ISOLATION would fail before reaching the intended ACL check.
   const driftVerifier=fixture(restrictedPushVerifier(productionSql)).replace(/^begin isolation level repeatable read read only;\n/,'')
   await assert.rejects(db.exec(driftVerifier),e=>e.message==='RPUSH57_SECURITY');await db.exec('rollback')
   await db.exec(fixture(restrictedPushVerifier(productionSql)))
   await db.exec("update supabase_migrations.schema_migrations set name='tampered' where version='20261104133748'")
   await assert.rejects(db.exec(fixture(restrictedPushVerifier(productionSql))),e=>e.message==='RPUSH57_LEDGER');await db.exec('rollback')
  })
 }finally{await db.close()}
})
test('restricted push artifacts require exact source and preserve the single transaction',async()=>{
 const source=await readFile(new URL('../supabase/pending-migrations/'+candidate,import.meta.url),'utf8')
 for(const fn of [restrictedPushInstaller,restrictedPushVerifier])assert.throws(()=>fn(source+' '),/SOURCE_CHANGED/)
 const installer=restrictedPushInstaller(source),verifier=restrictedPushVerifier(source)
 const literal="'"+source.replaceAll("'","''")+"'"
 assert.equal((installer.replaceAll(literal,"'pinned-source'").match(/^commit;/gm)||[]).length,1)
 assert.ok(installer.indexOf('insert into supabase_migrations.schema_migrations')<installer.lastIndexOf('commit;'))
 assert.match(installer,/RPUSH57_COMMITTED/);assert.match(verifier,/repeatable read read only/)
 for(const sql of [installer,verifier]){
  assert.match(sql,/or has_function_privilege\('push_delivery_backend','private\.push_backend_guard\(\)','EXECUTE'\)/)
  assert.doesNotMatch(sql,/or not has_function_privilege\('push_delivery_backend','private\.push_backend_guard\(\)','EXECUTE'\)/)
  assert.doesNotMatch(sql,/grant execute on function private\.push_backend_guard/i)
 }
 assert.doesNotMatch(verifier.replaceAll(literal,"'pinned-source'"),/insert into|update private|create or replace|push_backend_guard\(\);/i)
})
