import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {emailFenceInstaller,emailFenceVerifier,emailFencePreflight} from '../scripts/email/fence-installation.mjs'
import {restrictedPushInstaller,restrictedPushVerifier} from '../scripts/push/restricted-installation.mjs'
test('email58 atomic installer and independent verifier execute in disposable PostgreSQL17',{skip:process.env.RUN_RESTRICTED_PUSH_SQL!=='1',timeout:60000},async()=>{
 const {PGlite}=await import('@electric-sql/pglite'),db=new PGlite()
 try{
  const old=await readFile('supabase/migrations/20261020010000_safety_reporting_moderation.sql','utf8'),previous=await readFile('supabase/pending-migrations/20261104133748_restricted_push_execution.sql','utf8'),source=await readFile('supabase/pending-migrations/20261110145543_safety_email_attempt_fence.sql','utf8')
  const push55=await readFile('supabase/pending-migrations/20261022040000_web_push_notifications.sql','utf8')
  await db.exec(`create schema private;create schema auth;create schema storage;create schema supabase_migrations;
   create role anon;create role authenticated;create role service_role;create role safety_email_backend nologin noinherit;
   create role push_delivery_backend nologin noinherit;
   grant usage on schema private to safety_email_backend;
   create table supabase_migrations.schema_migrations(version text primary key,name text,statements text[]);
   create table auth.users(id uuid primary key,email text,deleted_at timestamptz,email_confirmed_at timestamptz);create table auth.identities(id uuid);create table auth.sessions(id uuid);create table public.profiles(id uuid);
   create table storage.objects(id uuid);create table storage.buckets(id text,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
   insert into storage.buckets values('private-profile-photos','private-profile-photos',false,5000000,array['image/jpeg']),('private-photo-quarantine','private-photo-quarantine',false,2500028,array['application/octet-stream']);
   create table private.operational_boundary(singleton boolean,production_enabled boolean);insert into private.operational_boundary values(true,false);
   create table private.beta_environment(singleton boolean,clean_initialized boolean);insert into private.beta_environment values(true,false);
   create table private.notification_config(singleton boolean,enabled boolean);insert into private.notification_config values(true,false);
   create table private.safety_notices(id uuid primary key,user_id uuid);
   create function private.lifecycle_gate() returns void language plpgsql as $$begin end$$;
   create function auth.uid() returns uuid language sql as $$select null::uuid$$;
   ${push55.match(/create function private\.push_backend_guard\(\).*?\$\$;/s)[0]}
   revoke all on function private.push_backend_guard() from public,anon,authenticated,service_role,push_delivery_backend;
   create function private.safety_now() returns timestamptz language sql as $$select clock_timestamp()$$;
   ${old.match(/create table private\.safety_email_outbox \([\s\S]*?\n\);/)[0]}
   ${old.match(/create function private\.safety_email_claim\(\)[\s\S]*?end\$\$;/)[0]}
   ${old.match(/create function private\.safety_email_finish\([\s\S]*?end\$\$;/)[0]}
   alter table private.safety_email_outbox enable row level security;
   revoke all on private.safety_email_outbox from public,anon,authenticated,service_role,safety_email_backend;
   revoke all on function private.safety_email_claim(),private.safety_email_finish(uuid,uuid,boolean) from public,anon,authenticated,service_role;
   grant execute on function private.safety_email_claim(),private.safety_email_finish(uuid,uuid,boolean) to safety_email_backend;`)
  for(let i=0;i<56;i++)await db.query('insert into supabase_migrations.schema_migrations values($1,$2,$3)',[String(i).padStart(14,'0'),'fixture',[null]])
  const fingerprint=(await db.query("select encode(sha256(convert_to(jsonb_agg(to_jsonb(m) order by version)::text,'UTF8')),'hex') as hash from supabase_migrations.schema_migrations m")).rows[0].hash
  // Only executable TEST COPIES substitute the single-user WASM DB identity and
  // artificial56-row fingerprint. No generator bypass, source or Cloud change.
  const fixtureSql=sql=>sql.replaceAll("current_database()<>'postgres'","current_database()<>'template1'").replaceAll("is distinct from '8736f198114f15ac1974e7ee95416b49769f10c9f53ffa2d3187073d4a3b98da'","is distinct from '"+fingerprint+"'")
  const pushInstall=await db.exec(fixtureSql(restrictedPushInstaller(previous)))
  assert.ok(pushInstall.some(r=>r.rows?.some(x=>x.code==='RPUSH57_COMMITTED')))
  const pushVerify=await db.exec(fixtureSql(restrictedPushVerifier(previous)))
  assert.ok(pushVerify.some(r=>r.rows?.some(x=>x.code==='RPUSH57_READONLY_VERIFIED'&&x.ledger===57)))
  assert.equal((await db.query("select has_function_privilege('push_delivery_backend','private.push_backend_guard()','EXECUTE') as allowed")).rows[0].allowed,false)
  await db.exec("update storage.buckets set file_size_limit=5000001 where id='private-profile-photos'")
  await assert.rejects(db.exec(fixtureSql(emailFencePreflight(source,previous))),/EMAIL58_PRESERVATION/);await db.exec('rollback')
  await db.exec("update storage.buckets set file_size_limit=5000000 where id='private-profile-photos'")
  const pre=await db.exec(fixtureSql(emailFencePreflight(source,previous)));assert.ok(pre.some(r=>r.rows?.some(x=>x.code==='EMAIL58_PREFLIGHT_VERIFIED')))
  const install=await db.exec(fixtureSql(emailFenceInstaller(source,previous)));assert.ok(install.some(r=>r.rows?.some(x=>x.code==='EMAIL58_COMMITTED')))
  const verify=await db.exec(fixtureSql(emailFenceVerifier(source,previous)));assert.ok(verify.some(r=>r.rows?.some(x=>x.code==='EMAIL58_READONLY_VERIFIED'&&x.ledger===58)))
  const saved=await db.query('select statements[1] as source from supabase_migrations.schema_migrations where version=$1',['20261110145543']);assert.equal(saved.rows[0].source,source)
  await assert.rejects(db.exec(fixtureSql(emailFenceInstaller(source,previous))),/EMAIL58_LEDGER/);await db.exec('rollback')
  assert.equal((await db.query('select count(*)::int as count from supabase_migrations.schema_migrations')).rows[0].count,58)
 }finally{await db.close()}
})
