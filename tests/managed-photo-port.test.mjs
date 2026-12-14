import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {approvedBackendLedgers} from '../scripts/serverless/ledger.mjs'
import {createCloudPrivacyDatabase,privacyRpcSignatures} from '../scripts/account-privacy/cloud.mjs'
const rid='00000000-0000-4000-8000-000000000001',claim='00000000-0000-4000-8000-000000000002'
function fixture({failCommit=false,abort}={}){
 const calls=[],client=new EventEmitter();client.query=async(sql,args)=>{
  calls.push({sql,args})
  if(sql.startsWith('select version,name,'))return {rows:approvedBackendLedgers().at(-1).map(([version,name,hash])=>({version,name,hash}))}
  if(sql.startsWith('select current_database')){assert.deepEqual(args[2],privacyRpcSignatures(69));return {rows:[{verified:true}]}}
  if(sql.includes('pg_try_advisory_lock'))return {rows:[{locked:true}]}
  if(sql.startsWith('select private.managed_photo_command(')){if(abort)abort.abort();return {rows:[{value:{request:rid,claim,fence:1}}]}}
  if(sql==='COMMIT'&&failCommit)throw Error('PRIVATE_RAW_ERROR')
  return {command:sql,rows:[]}
 }
 return {calls,db:createCloudPrivacyDatabase(client,rid)}
}
test('63 admits exactly five privacy RPCs; older prefixes retain the original three',()=>{
 assert.equal(privacyRpcSignatures(62).length,3);assert.equal(privacyRpcSignatures(63).length,5)
 assert.equal(privacyRpcSignatures(69).length,10);assert.deepEqual(privacyRpcSignatures(69),privacyRpcSignatures(68))
 assert.ok(privacyRpcSignatures(63).includes('private.managed_photo_command(text,uuid,uuid,bigint,jsonb)'))
})
test('managed SQL port requires checked exact63, the request lock and fixed scoped commands',async()=>{
 const f=fixture(),signal=AbortSignal.timeout(5000)
 await assert.rejects(f.db.managed('claim',rid,null,null,{limit:25},signal),/PMD_DATABASE_SCOPE/)
 await f.db.check();await f.db.lock();await f.db.managed('claim',rid,null,null,{limit:25},signal)
 assert.deepEqual(f.db.managedScope,{request:rid,claim,fence:1})
 const before=f.calls.length
 for(const [op,request]of [['arbitrary',rid],['record',claim]])await assert.rejects(f.db.managed(op,request,claim,1,{},signal),/PMD_DATABASE_SCOPE/)
 assert.equal(f.calls.length,before)
 assert.ok(f.calls.some(c=>c.sql.includes("transaction_timeout='5s'")))
 assert.deepEqual(f.calls.find(c=>c.sql.startsWith('select private.managed_photo_command(')).args,['claim',rid,null,null,'{"limit":25}'])
})
test('lost SQL COMMIT poisons the port and cannot be relabeled as a recorded receipt',async()=>{
 const f=fixture({failCommit:true}),signal=AbortSignal.timeout(5000);await f.db.check();await f.db.lock()
 await assert.rejects(f.db.managed('claim',rid,null,null,{limit:25},signal),/CLOUD_PRIVACY_DATABASE_UNCONFIRMED/)
 assert.equal(f.db.managedScope,undefined);const before=f.calls.length
 await assert.rejects(f.db.managed('claim',rid,null,null,{limit:25},signal),/CLOUD_PRIVACY_DATABASE_UNCONFIRMED/);assert.equal(f.calls.length,before)
})
test('AbortSignal after an RPC result rolls back before any evidence COMMIT',async()=>{
 const abort=new AbortController(),f=fixture({abort});await f.db.check();await f.db.lock()
 await assert.rejects(f.db.managed('claim',rid,null,null,{limit:25},abort.signal));assert.ok(!f.calls.some(c=>c.sql==='COMMIT'));assert.equal(f.db.managedScope,undefined)
})
