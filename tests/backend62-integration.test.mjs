import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {approvedBackendLedgers,checkLedger} from '../scripts/serverless/ledger.mjs'
import {createIngressDatabase} from '../scripts/photo-ingress/database.mjs'
import {exactLedgerGuardSql} from '../scripts/prepare-beta-deployment.mjs'
const prefixes=approvedBackendLedgers(),latest=prefixes.at(-1)
const query=rows=>async()=>({rows:rows.map(([version,name,hash])=>({version,name,hash}))})
test('exact source-pinned prefixes remain accepted, while business matching accepts only reviewed62/63',async()=>{
 assert.deepEqual(prefixes.map(p=>p.length),[56,57,58,59,60,61,62,63])
 for(const prefix of prefixes){
  assert.equal(await checkLedger(query(prefix)),prefix.length)
  if([62,63].includes(prefix.length))assert.equal(await checkLedger(query(prefix),{requirePrivacy:true}),prefix.length)
  else await assert.rejects(checkLedger(query(prefix),{requirePrivacy:true}),/LEDGER_REJECTED/)
 }
})
test('no future, modified, reordered, missing or duplicate migration is authorized',async()=>{
 for(const prefix of [[...latest,['20990101000000','future','a'.repeat(64)]],latest.filter((_,i)=>i!==60),[...latest.slice(0,-1),latest.at(-2)]])
  await assert.rejects(checkLedger(query(prefix),{requirePrivacy:true}),/LEDGER_REJECTED/)
 for(let i=55;i<63;i++){
  const changed=structuredClone(latest);changed[i][2]='0'.repeat(64)
  await assert.rejects(checkLedger(query(changed)),/LEDGER_REJECTED/)
 }
 const swapped=structuredClone(latest);[swapped[60],swapped[61]]=[swapped[61],swapped[60]]
 await assert.rejects(checkLedger(query(swapped)),/LEDGER_REJECTED/)
})
test('photo journal and cleanup accept the reviewed current prefix while preserving the original56 ingress source fence',async()=>{
 for(const operator of [false,true])for(const corrupt of [false,true]){
  const calls=[],client=new EventEmitter(),pool=new EventEmitter();client.release=()=>{};pool.connect=async()=>client
  const rows=structuredClone(latest);if(corrupt)rows[55][2]='0'.repeat(64)
  client.query=async sql=>{calls.push(sql);if(sql.includes('select version,name,'))return query(rows)();if(sql.includes('as verified'))return {rows:[{verified:true}]};return {rows:[{value:{}}],command:sql}}
  const db=createIngressDatabase(pool,{operator,ledger:prefixes[0],sourceHash:latest[55][2],approvedPrefixes:prefixes})
  if(corrupt)await assert.rejects(db.check(),/INGRESS_DATABASE_UNCONFIRMED/)
  else{await db.check();assert.ok(calls.includes('ROLLBACK'));assert.ok(!calls.includes('COMMIT'))}
 }
})
test('scheduler installation guard pins complete current prefix and rejects unexpected source representation',()=>{
 const sql=exactLedgerGuardSql(latest)
 assert.match(sql,/jsonb_agg/);assert.match(sql,/array_lower\(m.statements,1\)=1/);assert.match(sql,/BETA_EXACT_LEDGER_REQUIRED/)
 for(const row of latest.slice(55))assert.ok(sql.includes(row[2]))
 assert.doesNotMatch(sql,/update |delete |insert |alter role|password/i)
})
