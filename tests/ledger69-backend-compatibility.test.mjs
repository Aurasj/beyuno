import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {approvedBackendLedgers,checkLedger,currentDeploymentLedger} from '../scripts/serverless/ledger.mjs'
import {privacyRpcSignatures} from '../scripts/account-privacy/cloud.mjs'
const sha=b=>createHash('sha256').update(b).digest('hex')
const expected=['20261117131650','one_time_owner_bootstrap','bb5cf1b681814bf0d3191f69e9c1bab6ee95166ca59092f53a3c846fcf33c253']
test('production backend source ledger pins the exact installed migration69 SQL',async()=>{
 const latest=approvedBackendLedgers().find(rows=>rows.length===69)
 assert.equal(currentDeploymentLedger,70);assert.equal(latest.length,69);assert.deepEqual(latest.at(-1),expected)
 const source=await readFile(new URL('../supabase/pending-migrations/20261117131650_one_time_owner_bootstrap.sql',import.meta.url))
 assert.equal(sha(source),expected[2])
})
test('ledger verifier accepts exactly the known 69-row prefix and rejects changed or unknown migration history',async()=>{
 const latest=approvedBackendLedgers().find(rows=>rows.length===69),rows=latest.map(([version,name,hash])=>({version,name,hash}))
 assert.equal(await checkLedger(async()=>({rows})),69)
 await assert.rejects(checkLedger(async()=>({rows:rows.map((r,i)=>i===68?{...r,hash:'0'.repeat(64)}:r)})),/SERVERLESS_LEDGER_REJECTED/)
 await assert.rejects(checkLedger(async()=>({rows:[...rows,{version:'20990101000000',name:'unapproved_future',hash:'a'.repeat(64)}]})),/SERVERLESS_LEDGER_REJECTED/)
})
test('ledger69 uses the queue-backed privacy RPC contract without widening direct grants',()=>{
 assert.deepEqual(privacyRpcSignatures(69),privacyRpcSignatures(68));assert.equal(privacyRpcSignatures(69).length,10)
})
