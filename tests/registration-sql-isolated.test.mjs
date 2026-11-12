import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createHash} from 'node:crypto'
import {prepareRegistrationRelease} from '../scripts/registration-release.mjs'
test('prepared legal metadata SQL executes atomically in isolated PostgreSQL17, retains closed seals and refuses reuse',{skip:process.env.RUN_REGISTRATION_SQL!=='1',timeout:60000},async()=>{
 const {PGlite}=await import('@electric-sql/pglite'),db=new PGlite(),root=await mkdtemp(join(tmpdir(),'beyuno-legal-sql-'))
 try{
  const text='Fictional offline test document. This is NOT approved for real users or a real service. '.repeat(3),hash=createHash('sha256').update(text).digest('hex')
  await writeFile(join(root,'doc.txt'),text);await writeFile(join(root,'config.json'),JSON.stringify({approved:true,terms:{version:'test-v1',path:'doc.txt',sha256:hash},privacy:{version:'test-v1',path:'doc.txt',sha256:hash}}))
  const built=await prepareRegistrationRelease(join(root,'config.json'),join(root,'bundle'))
  await db.exec(`create schema private;create schema auth;create schema storage;create schema supabase_migrations;create role anon;create role authenticated;
   create table auth.users(id uuid);create table public.profiles(id uuid);create table storage.objects(id uuid);
   create table public.legal_documents(id uuid primary key,document_type text,version text,is_active boolean);alter table public.legal_documents enable row level security;
   create table public.legal_acceptances(id uuid);create table supabase_migrations.schema_migrations(version text primary key,name text,statements text[]);
   create table private.operational_boundary(singleton boolean,production_enabled boolean check(not production_enabled));insert into private.operational_boundary values(true,false);
   create table private.beta_environment(singleton boolean,clean_initialized boolean);insert into private.beta_environment values(true,false);
   create table private.notification_config(singleton boolean,enabled boolean);insert into private.notification_config values(true,false);`)
  for(let i=0;i<56;i++)await db.query('insert into supabase_migrations.schema_migrations values($1,$2,$3)',[String(i).padStart(14,'0'),'fixture',[null]])
  const fingerprint=(await db.query("select encode(sha256(convert_to(jsonb_agg(to_jsonb(m) order by version)::text,'UTF8')),'hex') as hash from supabase_migrations.schema_migrations m")).rows[0].hash
  for(const [version,name]of [['20261104133748','restricted_push_execution'],['20261110145543','safety_email_attempt_fence']])await db.query('insert into supabase_migrations.schema_migrations values($1,$2,$3)',[version,name,[await readFile('supabase/pending-migrations/'+version+'_'+name+'.sql','utf8')]])
  // Fixture substitutions ONLY in test copies; preparer offers no identity/history bypass.
  const fixture=sql=>sql.replaceAll("current_database()<>'postgres'","current_database()<>'template1'").replaceAll("is distinct from '8736f198114f15ac1974e7ee95416b49769f10c9f53ffa2d3187073d4a3b98da'","is distinct from '"+fingerprint+"'")
  const install=fixture(await readFile(join(built.root,'01-register-legal.sql'),'utf8')),verify=fixture(await readFile(join(built.root,'90-verify-legal.sql'),'utf8'))
  await db.exec('update private.notification_config set enabled=true');await assert.rejects(db.exec(install),/REGISTRATION_PRESERVATION/);await db.exec('rollback');assert.equal((await db.query('select count(*)::int as count from public.legal_documents')).rows[0].count,0)
  await db.exec('update private.notification_config set enabled=false')
  const result=await db.exec(install);assert.ok(result.some(r=>r.rows?.some(v=>v.code==='REGISTRATION_LEGAL_REGISTERED')))
  const checked=await db.exec(verify);assert.ok(checked.some(r=>r.rows?.some(v=>v.code==='REGISTRATION_LEGAL_READONLY_VERIFIED')))
  assert.equal((await db.query('select count(*)::int as count from public.legal_documents')).rows[0].count,2)
  assert.equal((await db.query('select count(*)::int as count from supabase_migrations.schema_migrations')).rows[0].count,58)
  assert.equal((await db.query("select has_table_privilege('anon','public.legal_documents','SELECT,INSERT,UPDATE,DELETE') as allowed")).rows[0].allowed,false)
  await assert.rejects(db.exec(install),/REGISTRATION_EXISTING_LEGAL_RECORDS/);await db.exec('rollback')
 }finally{await db.close();await rm(root,{recursive:true})}
})
