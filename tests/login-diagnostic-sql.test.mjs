import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {pairs,identitySql,ledgerSql,capabilitySql,ledgerFingerprint,capabilityFingerprint} from '../scripts/login-diagnostic/identity.mjs'

test('new independent preflight compiles and fails closed in isolated PostgreSQL', {skip:process.env.RUN_RESTRICTED_PUSH_SQL!=='1',timeout:60000},async t=>{
 const {PGlite}=await import('@electric-sql/pglite'),db=new PGlite()
 try{
  await db.exec(`create schema auth;create schema storage;create schema private;create schema supabase_migrations;
   create table auth.users(id uuid);create table auth.identities(id uuid);create table auth.sessions(id uuid);
   create table public.profiles(id uuid);create table storage.objects(id uuid);create table storage.buckets(public boolean);
   insert into storage.buckets values(false),(false);
   create table private.operational_boundary(singleton boolean,production_enabled boolean);insert into private.operational_boundary values(true,false);
   create table private.beta_environment(singleton boolean,clean_initialized boolean);insert into private.beta_environment values(true,false);
   create table private.notification_config(singleton boolean,enabled boolean);insert into private.notification_config values(true,false);
   create table supabase_migrations.schema_migrations(version text,name text,statements text[]);
   insert into supabase_migrations.schema_migrations select n::text,'fictional',array['fictional'] from generate_series(1,56) n;
   revoke create on schema public from public;`)
  for(const [login,role]of Object.entries(pairs))for(const statement of `create role ${role} nologin noinherit;
   create role ${login} login noinherit connection limit 4;
   grant ${role} to ${login} with admin false,inherit false,set true;
   grant usage on schema supabase_migrations to ${login};
   grant select on supabase_migrations.schema_migrations to ${login};`.split(';').filter(s=>s.trim()))await db.exec(statement)
  const source=await readFile(new URL('../scripts/login-diagnostic/cloud-preflight.sql',import.meta.url),'utf8')
  // Only synthetic fixture identity/fingerprints differ; production bytes are untouched.
  const sql=source.replace("current_database()<>'postgres'","current_database()<>'template1'")
   .replaceAll("has_database_privilege(x.login,'postgres','CONNECT')","has_database_privilege(x.login,'template1','CONNECT')")
   .replace(ledgerFingerprint,(await db.query(ledgerSql)).rows[0].fingerprint)
   .replace(capabilityFingerprint,(await db.query(capabilitySql)).rows[0].fingerprint)
  await t.test('all fifteen predicate expressions return booleans without SQL ambiguity',async()=>{
   const row=(await db.query(identitySql,['beyuno_matching_login','matching_contract_worker'])).rows[0]
   assert.equal(Object.keys(row).length,15);assert.ok(Object.values(row).every(v=>typeof v==='boolean'))
  })
  await t.test('read-only preflight returns the required marker and rolls back',async()=>{
   const results=await db.exec(sql)
   assert.ok(results.some(r=>r.rows?.some(v=>v.marker==='BCRED_READONLY_VERIFIED'&&v.ledger===56)))
  })
  for(const [label,setup,cleanup,code]of [
   ['application row',"insert into public.profiles values('00000000-0000-4000-8000-000000000001')",'delete from public.profiles','BCRED_PRESERVATION'],
   ['production seal','update private.operational_boundary set production_enabled=true','update private.operational_boundary set production_enabled=false','BCRED_SEALS'],
   ['extra LOGIN privilege','grant select on public.profiles to beyuno_matching_login','revoke select on public.profiles from beyuno_matching_login','BCRED_EXCESS_PRIVILEGE'],
  ])await t.test('rejects '+label,async()=>{
   await db.exec(setup);await assert.rejects(db.exec(sql),e=>e.message===code);await db.exec('rollback');await db.exec(cleanup)
  })
 }finally{await db.close()}
})
