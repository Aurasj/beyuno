import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {approvedBackendLedgers,checkLedger,currentDeploymentLedger} from '../scripts/serverless/ledger.mjs'
import {privacyRpcSignatures} from '../scripts/account-privacy/cloud.mjs'

const installedHash='d5e4afafe4910a8e566b5694873dc715785dfd18e40b427c7a0a976336b78f31'

test('the source migration exactly matches the immutable statement installed as ledger70',async()=>{
 const sql=await readFile(new URL('../supabase/migrations/20261117161658_matching_edge_runtime.sql',import.meta.url))
 assert.equal(createHash('sha256').update(sql).digest('hex'),installedHash)
})

test('ledger70 is the exact newest approved prefix; source drift and unknown future migrations fail closed',async()=>{
 const latest=approvedBackendLedgers().at(-1)
 assert.equal(currentDeploymentLedger,70)
 assert.equal(latest.length,70)
 assert.deepEqual(latest.at(-1),['20261117161658','matching_edge_runtime',installedHash])
 const rows=latest.map(([version,name,hash])=>({version,name,hash}))
 assert.equal(await checkLedger(async()=>({rows})),70)
 assert.equal(await checkLedger(async()=>({rows}),{requirePrivacy:true}),70)
 await assert.rejects(checkLedger(async()=>({rows:rows.map((r,i)=>i===69?{...r,hash:'a'.repeat(64)}:r)})),/SERVERLESS_LEDGER_REJECTED/)
 await assert.rejects(checkLedger(async()=>({rows:[...rows,{version:'20990101000000',name:'unreviewed_future',hash:'b'.repeat(64)}]})),/SERVERLESS_LEDGER_REJECTED/)
})

test('ledger70 retains the reviewed privacy queue and managed-photo RPC contract',async()=>{
 const source=await readFile(new URL('../scripts/account-privacy/cloud.mjs',import.meta.url),'utf8')
 assert.deepEqual(privacyRpcSignatures(70),privacyRpcSignatures(69))
 assert.ok(privacyRpcSignatures(70).includes('private.privacy_claim_next()'))
 assert.match(source,/privacyRpcSignatures=ledger=>\[67,68,69,70\]\.includes\(ledger\)/)
 assert.match(source,/private\.managed_photo_command\(text,uuid,uuid,bigint,jsonb\)/)
 assert.match(source,/private\.managed_photo_finish_account\(uuid,uuid,bigint\)/)
 assert.match(source,/!\[63,64,66,67,68,69,70\]\.includes\(ledger\)/)
})

test('Edge, privacy and Netlify builders target exact ledger70; dispatch remains owner-gated',async()=>{
 const builder=await readFile(new URL('../scripts/supabase-edge/build.mjs',import.meta.url),'utf8')
 const edgeHandler=await readFile(new URL('../scripts/supabase-edge/handlers.mjs',import.meta.url),'utf8')
 const netlify=await readFile(new URL('../scripts/prepare-netlify-compute.mjs',import.meta.url),'utf8')
 const packer=await readFile(new URL('../scripts/prepare-beta-deployment.mjs',import.meta.url),'utf8')
 const cloud=await readFile(new URL('../scripts/account-privacy/cloud.mjs',import.meta.url),'utf8')
 assert.match(builder,/expectedLedger=70/)
 assert.match(builder,/if\(expectedLedger!==70\)/)
 assert.match(edgeHandler,/!\[67,68,69,70\]\.includes\(expectedLedger\)/)
 assert.match(netlify,/expectedLedger:70/)
 assert.match(packer,/ledger\.length!==70/)
 assert.match(packer,/requiresInstalledLedger:70/)
 assert.match(packer,/supabase\/pending-migrations\//)
 assert.match(packer,/supabase\/migrations\//)
 assert.match(packer,/BETA_MIGRATION_SOURCE_MISSING/)
 assert.match(cloud,/\[67,68,69,70\]\.includes\(ledger\)/)
 assert.match(builder,/dispatchAllowed:\$\{mode==='active'\}/)
})
