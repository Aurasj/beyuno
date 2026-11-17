import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {approvedBackendLedgers,checkLedger,currentDeploymentLedger} from '../scripts/serverless/ledger.mjs'

const installedHash='bb5cf1b681814bf0d3191f69e9c1bab6ee95166ca59092f53a3c846fcf33c253'

test('the source migration exactly matches the immutable statement installed as ledger69',async()=>{
 const sql=await readFile(new URL('../supabase/pending-migrations/20261117130000_one_time_owner_bootstrap.sql',import.meta.url))
 assert.equal(sql.length,10389)
 assert.equal(createHash('sha256').update(sql).digest('hex'),installedHash)
})

test('ledger69 is the exact newest approved prefix; source drift and unknown future migrations fail closed',async()=>{
 const latest=approvedBackendLedgers().at(-1)
 assert.equal(currentDeploymentLedger,69)
 assert.equal(latest.length,69)
 assert.deepEqual(latest.at(-1),['20261117131650','one_time_owner_bootstrap',installedHash])
 const rows=latest.map(([version,name,hash])=>({version,name,hash}))
 assert.equal(await checkLedger(async()=>({rows})),69)
 assert.equal(await checkLedger(async()=>({rows}),{requirePrivacy:true}),69)
 await assert.rejects(checkLedger(async()=>({rows:rows.map((r,i)=>i===68?{...r,hash:'a'.repeat(64)}:r)})),/SERVERLESS_LEDGER_REJECTED/)
 await assert.rejects(checkLedger(async()=>({rows:[...rows,{version:'20990101000000',name:'unreviewed_future',hash:'b'.repeat(64)}]})),/SERVERLESS_LEDGER_REJECTED/)
})

test('ledger69 privacy adapter has only the reviewed queue and managed-photo RPC allowlist',async()=>{
 const source=await readFile(new URL('../scripts/account-privacy/cloud.mjs',import.meta.url),'utf8')
 assert.match(source,/privacyRpcSignatures=ledger=>\\[67,68,69\\]\\.includes\\(ledger\\)/)
 assert.match(source,/private\\.managed_photo_command\\(text,uuid,uuid,bigint,jsonb\\)/)
 assert.match(source,/private\\.managed_photo_finish_account\\(uuid,uuid,bigint\\)/)
 assert.match(source,/!\\[63,64,66,67,68,69\\]\\.includes\\(ledger\\)/)
})

test('Edge, privacy and Netlify builders target exact ledger69; dispatch remains owner-gated',async()=>{
 const builder=await readFile(new URL('../scripts/supabase-edge/build.mjs',import.meta.url),'utf8')
 const edgeHandler=await readFile(new URL('../scripts/supabase-edge/handlers.mjs',import.meta.url),'utf8')
 const netlify=await readFile(new URL('../scripts/prepare-netlify-compute.mjs',import.meta.url),'utf8')
 const packer=await readFile(new URL('../scripts/prepare-beta-deployment.mjs',import.meta.url),'utf8')
 const cloud=await readFile(new URL('../scripts/account-privacy/cloud.mjs',import.meta.url),'utf8')
 assert.match(builder,/expectedLedger=69/)
 assert.match(builder,/if\(expectedLedger!==69\)/)
 assert.match(edgeHandler,/!\[67,68,69\]\.includes\(expectedLedger\)/)
 assert.match(netlify,/expectedLedger:69/)
 assert.match(packer,/ledger\.length!==69/)
 assert.match(packer,/requiresInstalledLedger:69/)
 assert.match(cloud,/\[67,68,69\]\.includes\(ledger\)/)
 assert.match(builder,/dispatchAllowed:\$\{mode==='active'\}/)
})
