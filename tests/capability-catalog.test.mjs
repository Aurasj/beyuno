// Disposable actual PostgreSQL catalog tests. No network or real credentials.
import test from 'node:test'
import assert from 'node:assert/strict'
import {PGlite} from '@electric-sql/pglite'
import {emailIdentitySql} from '../scripts/serverless/safety-email.mjs'
const signatures=['private.matching_automation_tick(uuid)','private.operational_claim(uuid,uuid,text)','private.operational_store(uuid,uuid,bigint,bigint,uuid,jsonb)','private.operational_publish(uuid,uuid,bigint,bigint,uuid)','private.operational_reconcile(uuid)','private.operational_finalize(uuid)','private.matching_record_failure(uuid,bigint,bigint,text)']
// Connection/TLS/identity are tested against native PostgreSQL17 over real
// TLS/SCRAM separately; this in-memory fixture tests the exact catalog clauses.
const sql='select true'+emailIdentitySql.slice(emailIdentitySql.indexOf(' and (select count(*)=2'))
async function fixture(mutation=''){
 const db=new PGlite({database:'postgres'})
 await db.exec(`create schema private;create schema auth;create schema storage;revoke all on schema private from public;
 create role matching_contract_worker nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
 create role beyuno_matching_login login noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
 grant matching_contract_worker to beyuno_matching_login with admin false,inherit false,set true;
 grant usage on schema private to matching_contract_worker;`)
 for(const s of signatures)await db.exec(`create function ${s} returns jsonb language sql security definer set search_path='' as $$select '{}'::jsonb$$;revoke all on function ${s} from public;grant execute on function ${s} to matching_contract_worker;`)
 if(mutation)await db.exec(mutation)
 await db.exec('begin read only;set local session authorization beyuno_matching_login')
 return db
}
test('restricted LOGIN reproduces42501; corrected exact7 lookup succeeds without private USAGE',async()=>{
 const db=await fixture()
 try{
  assert.equal((await db.query("select has_schema_privilege(current_user,'private','USAGE') as v")).rows[0].v,false)
  await db.exec('savepoint original');await assert.rejects(db.query('select to_regprocedure($1)',[signatures[0]]),e=>e.code==='42501');await db.exec('rollback to savepoint original')
  assert.deepEqual((await db.query(sql,['beyuno_matching_login','matching_contract_worker',signatures])).rows,[{verified:true}])
  for(const expected of [signatures.slice(1),[...signatures,'private.missing(uuid)'],signatures.map(s=>s.includes('operational_claim')?'private.operational_claim(uuid,text,uuid)':s),signatures.map(s=>s.includes('operational_claim')?s.replace('private.','public.'):s)])assert.equal((await db.query(sql,['beyuno_matching_login','matching_contract_worker',expected])).rows[0].verified,false)
  await db.exec('set local role matching_contract_worker');assert.equal((await db.query("select current_user='matching_contract_worker' and session_user='beyuno_matching_login' as v")).rows[0].v,true)
 }finally{await db.close()}
})
for(const[name,mutation]of[
 ['missing RPC EXECUTE','revoke execute on function private.operational_claim(uuid,uuid,text) from matching_contract_worker'],
 ['unexpected RPC access',"create function private.unexpected() returns jsonb language sql security definer set search_path='' as $$select '{}'::jsonb$$;revoke all on function private.unexpected() from public;grant execute on function private.unexpected() to matching_contract_worker"],
 ['non-definer RPC','alter function private.operational_claim(uuid,uuid,text) security invoker'],
 ['nonempty search_path',"alter function private.operational_claim(uuid,uuid,text) set search_path='public'"],
 ['direct LOGIN EXECUTE','grant execute on function private.operational_claim(uuid,uuid,text) to beyuno_matching_login'],
 ['inherited capability','alter role beyuno_matching_login inherit;grant matching_contract_worker to beyuno_matching_login with inherit true'],
])test('capability catalog rejects '+name,async()=>{const db=await fixture(mutation);try{assert.equal((await db.query(sql,['beyuno_matching_login','matching_contract_worker',signatures])).rows[0].verified,false)}finally{await db.close()}})
test('catalog resolver preserves integer aliases and zero-argument RPC signatures',async()=>{
 const db=await fixture("create function private.alias_rpc(integer) returns jsonb language sql security definer set search_path='' as $$select '{}'::jsonb$$;create function private.zero_rpc() returns jsonb language sql security definer set search_path='' as $$select '{}'::jsonb$$;revoke all on function private.alias_rpc(integer),private.zero_rpc() from public;grant execute on function private.alias_rpc(integer),private.zero_rpc() to matching_contract_worker")
 try{for(const type of ['int','integer'])assert.equal((await db.query(sql,['beyuno_matching_login','matching_contract_worker',[...signatures,'private.alias_rpc('+type+')','private.zero_rpc()']])).rows[0].verified,true)}finally{await db.close()}
})
