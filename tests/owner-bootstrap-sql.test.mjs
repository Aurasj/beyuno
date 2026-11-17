import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {PGlite} from '@electric-sql/pglite'

// Executes the actual candidate migration and its Auth insertion trigger in WASM PostgreSQL.
const migration=await readFile(new URL('../supabase/pending-migrations/20261117131650_one_time_owner_bootstrap.sql',import.meta.url),'utf8')
const email='owner@example.test'
const userId='11111111-1111-4111-8111-111111111111'
const termsId='22222222-2222-4222-8222-222222222222'
const privacyId='33333333-3333-4333-8333-333333333333'
const approvalId='44444444-4444-4444-8444-444444444444'
const termsHash='a'.repeat(64),privacyHash='b'.repeat(64)
const birth='1990-01-01'
const meta={birth_date:birth,age_confirmed:true,terms_accepted:true,privacy_acknowledged:true,
 terms_version:'terms-test-v1',terms_sha256:termsHash,privacy_version:'privacy-test-v1',privacy_sha256:privacyHash}
const event={user:{email,app_metadata:{provider:'email'},user_metadata:meta}}

async function fixture(){
 const db=new PGlite()
 await db.exec([
  'create schema private; create schema auth;',
  'create role anon; create role authenticated; create role service_role; create role supabase_auth_admin;',
  'create table private.safety_moderators(active boolean not null);',
  'create table private.public_registration_policy(singleton boolean primary key,enabled boolean not null,google_enabled boolean not null,approval_id uuid,terms_document uuid,privacy_document uuid,terms_sha256 text,privacy_sha256 text);',
  'create table public.legal_documents(id uuid primary key,document_type text,version text,is_active boolean);',
  "insert into public.legal_documents values ('22222222-2222-4222-8222-222222222222','terms','terms-test-v1',true),('33333333-3333-4333-8333-333333333333','privacy','privacy-test-v1',true);",
  "insert into private.public_registration_policy values (true,false,false,'44444444-4444-4444-8444-444444444444','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');",
  'create table auth.users(id uuid primary key,email text,raw_app_meta_data jsonb,raw_user_meta_data jsonb,email_confirmed_at timestamptz);',
  'create table private.public_registration_records(user_id uuid primary key,provider text,state text,completed_at timestamptz,request_id uuid,request_hash text,terms_document uuid,privacy_document uuid,terms_sha256 text,privacy_sha256 text);',
  'create table private.public_registration_events(action text,user_id uuid);',
  'create table public.profiles(id uuid primary key,birth_date date);',
  'create table public.legal_acceptances(user_id uuid,document_id uuid,document_type text);',
  "create function private.beta_owner() returns void language plpgsql as $$ begin if session_user<>'postgres' or current_setting('role')<>'none' then raise exception using errcode='42501'; end if; end $$;",
  'create function private.lifecycle_gate() returns void language plpgsql as $$ begin return; end $$;',
  'create function private.public_registration_open(p_google boolean default false) returns boolean language sql as $$ select false $$;',
  'create function private.public_registration_legal(date,boolean,boolean,boolean,text,text,text,text) returns void language plpgsql as $$ begin return; end $$;',
  "create function private.worker_hash(jsonb) returns text language sql as $$ select encode(sha256(convert_to($1::text,'UTF8')),'hex') $$;",
  "create function private.check_signup_age(event jsonb) returns jsonb language sql as $$ select '{}'::jsonb $$;",
  'create function private.handle_new_user() returns trigger language plpgsql as $$ begin return new; end $$;'
 ].join('\n'))
 await db.exec(migration)
 await db.exec('create trigger on_auth_user_created after insert on auth.users for each row execute function private.handle_new_user();')
 return db
}

test('owner bootstrap is exercised against isolated PostgreSQL via PGlite',{timeout:60000},async()=>{
 const db=await fixture()
 try{
  const expiry=new Date(Date.now()+10*60*1000).toISOString()
  await db.query('select private.configure_owner_bootstrap($1,$2::timestamptz,$3::uuid,$4)',[
   email,expiry,approvalId,'owner-approved-one-time-moderator-bootstrap'
  ])
  assert.equal((await db.query('select enabled from private.public_registration_policy')).rows[0].enabled,false)
  assert.equal((await db.query('select private.public_registration_open(false)')).rows[0].public_registration_open,false)
  const accepted=(await db.query('select private.check_signup_age($1::jsonb) as result',[JSON.stringify(event)])).rows[0].result
  assert.deepEqual(accepted,{})
  await db.query('insert into auth.users(id,email,raw_app_meta_data,raw_user_meta_data) values($1,$2,$3::jsonb,$4::jsonb)',[
   userId,email,JSON.stringify({provider:'email',providers:['email']}),JSON.stringify(meta)
  ])
  const bootstrap=(await db.query('select email_digest,used_at,used_by from private.owner_bootstrap')).rows[0]
  assert.equal(bootstrap.email_digest.length,64)
  assert.ok(bootstrap.used_at)
  assert.equal(bootstrap.used_by,userId)
  assert.equal((await db.query('select count(*)::int as n from private.public_registration_records where user_id=$1 and state=$2',[userId,'complete'])).rows[0].n,1)
  assert.equal(new Date((await db.query('select birth_date from public.profiles where id=$1',[userId])).rows[0].birth_date).toISOString().slice(0,10),birth)
  assert.equal((await db.query('select count(*)::int as n from public.legal_acceptances where user_id=$1',[userId])).rows[0].n,1)
  const replay=(await db.query('select private.check_signup_age($1::jsonb) as result',[JSON.stringify(event)])).rows[0].result
  assert.equal(replay.error.http_code,403)
  const other={...event,user:{...event.user,email:'other@example.test'}}
  const otherResult=(await db.query('select private.check_signup_age($1::jsonb) as result',[JSON.stringify(other)])).rows[0].result
  assert.equal(otherResult.error.http_code,403)
  await assert.rejects(db.query('select private.configure_owner_bootstrap($1,$2::timestamptz,$3::uuid,$4)',[
   email,new Date(Date.now()+5*60*1000).toISOString(),approvalId,'owner-approved-one-time-moderator-bootstrap'
  ]))
 }finally{await db.close()}
})

test('owner bootstrap refuses expired/overlong windows and active moderators',{timeout:60000},async()=>{
 const db=await fixture()
 try{
  await assert.rejects(db.query('select private.configure_owner_bootstrap($1,$2::timestamptz,$3::uuid,$4)',[
   email,new Date(Date.now()-1000).toISOString(),approvalId,'owner-approved-one-time-moderator-bootstrap'
  ]))
  await assert.rejects(db.query('select private.configure_owner_bootstrap($1,$2::timestamptz,$3::uuid,$4)',[
   email,new Date(Date.now()+31*60*1000).toISOString(),approvalId,'owner-approved-one-time-moderator-bootstrap'
  ]))
  await db.exec('insert into private.safety_moderators(active) values(true)')
  await assert.rejects(db.query('select private.configure_owner_bootstrap($1,$2::timestamptz,$3::uuid,$4)',[
   email,new Date(Date.now()+5*60*1000).toISOString(),approvalId,'owner-approved-one-time-moderator-bootstrap'
  ]))
 }finally{await db.close()}
})
