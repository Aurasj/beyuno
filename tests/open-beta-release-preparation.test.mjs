import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {checkReleasePublicConfiguration,checkReleaseFrontend} from '../scripts/open-beta/release-frontend.mjs'
import {approvedBackendLedgers,checkLedger} from '../scripts/serverless/ledger.mjs'
import {serviceLogin64Sql} from '../scripts/open-beta/service-logins64.mjs'
const sha=b=>createHash('sha256').update(b).digest('hex')
test('release rejects test configuration and server credentials without printing them',()=>{
 const env={VITE_SUPABASE_URL:'https://exampleprojectrefabc.supabase.co',VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_OFFLINE_TEST_ONLY'}
 assert.throws(()=>checkReleasePublicConfiguration(env),/RELEASE_TEST_KEY_REJECTED/)
 assert.throws(()=>checkReleasePublicConfiguration({...env,VITE_SUPABASE_PUBLISHABLE_KEY:'sb_secret_synthetic'}),/PUBLIC_KEY_REQUIRED/)
 assert.throws(()=>checkReleasePublicConfiguration({...env,VITE_SUPABASE_URL:'https://example.org'}),/CLOUD_TARGET_REQUIRED/)
 assert.throws(()=>checkReleasePublicConfiguration({...env,VITE_SERVICE_ROLE:'synthetic'}),/PUBLIC_VARIABLE_REJECTED/)
})
test('pinned migration64 and all installation/source artifacts remain unchanged',async()=>{
 const root='.local/beta-readiness/open-beta64-final-candidate-20261113'
 const bytes=await readFile(root+'/manifest.json'),m=JSON.parse(bytes)
 assert.equal(sha(bytes),'2f7d1f95a94c9766977600f68ad2d5eaa607489d991cca0e9be1eaca2e5b1195')
 for(const [p,h]of Object.entries(m.hashes))assert.equal(sha(await readFile(root+'/'+p)),h,p)
 for(const [p,h]of Object.entries(m.sourceHashes))assert.equal(sha(await readFile(p)),h,p)
 assert.equal(m.approved,false);assert.equal(m.installable,false)
})
test('pinned legal documents and review artifacts remain unchanged and unapproved',async()=>{
 const root='docs/legal-drafts/open-beta-20261112',bytes=await readFile(root+'/review-manifest.json'),m=JSON.parse(bytes)
 assert.equal(sha(bytes),'fa4964531b225db4f0aba0d2f3c804020eda1a67aac7bff9d799bcab94625da4')
 for(const doc of Object.values(m.documents))assert.equal(sha(await readFile(root+'/'+doc.path)),doc.sha256)
 for(const [p,h]of Object.entries(m.review_artifacts))assert.equal(sha(await readFile(root+'/'+p)),h,p)
 assert.equal(m.approved,false);assert.equal(m.installable,false)
})
test('new aggregate package targets69 and includes reviewed Open Beta legal versions',async()=>{
 const source=await readFile('scripts/prepare-beta-deployment.mjs','utf8')
 assert.match(source,/ledger.length!==69/)
 assert.match(source,/requiresInstalledLedger:69/)
 assert.match(source,/checkReleaseFrontend\(resolve\(frontendDirectory\),publicEnvironment\)/)
 assert.match(source,/docs\/legal-drafts\/open-beta-20261112\//)
})
test('release checks actual build key, rejects offline dist and mismatched environment',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'beyuno-release-guard-'))
 const env={VITE_SUPABASE_URL:'https://exampleprojectrefabc.supabase.co',VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_ReleaseFixtureBoundary'}
 try{
  for(const name of ['index.html','sw.js','manifest.webmanifest','favicon.svg','apple-touch-icon.png','pwa-192.png','pwa-512.png','pwa-maskable-512.png','api-unavailable.json','registration-release.json'])await writeFile(join(dir,name),'{}')
  await mkdir(join(dir,'assets'))
  const file=join(dir,'assets/app.js')
  await writeFile(file,JSON.stringify([env.VITE_SUPABASE_URL,'sb_publishable_OFFLINE_TEST_ONLY']))
  assert.throws(()=>checkReleaseFrontend(dir,env),/RELEASE_TEST_DIST_REJECTED/)
  await writeFile(file,JSON.stringify([env.VITE_SUPABASE_URL,'sb_publishable_AnotherFixtureBoundary']))
  assert.throws(()=>checkReleaseFrontend(dir,env),/RELEASE_BUILD_KEY_MISMATCH/)
  await writeFile(file,JSON.stringify(Object.values(env)))
  assert.ok(checkReleaseFrontend(dir,env).files>0)
 }finally{await rm(dir,{recursive:true})}
})
test('legal transition review contains no installer or approval and pins an exact64 readonly baseline',async()=>{
 const root='.local/beta-readiness/open-beta64-legal-transition-review-20261115'
 const bytes=await readFile(root+'/manifest.json'),m=JSON.parse(bytes)
 assert.equal(sha(bytes),'48af71ee27497b5a51035f10e522cb0a79fa98e01d85a4db1b7f47b98a6c7630')
 assert.equal(m.approved,false);assert.equal(m.installable,false);assert.equal(m.requiresLedger,64)
 for(const [p,h]of Object.entries(m.hashes))assert.equal(sha(await readFile(root+'/'+p)),h)
 assert.ok(!Object.keys(m.hashes).some(p=>p==='install.sql'))
 const sql=await readFile(root+'/01-legal-baseline-readonly.sql','utf8')
 assert.match(sql,/^begin read only;/);assert.match(sql,/BETA_EXACT_LEDGER_REQUIRED/)
 assert.match(sql,/OPENLEGAL_REGISTRATION_NOT_CLOSED/);assert.match(sql,/rollback;\s*$/)
 assert.doesNotMatch(sql,/\b(?:insert|update|delete|grant|revoke|create|alter|drop)\b/i)
})
test('backend ledger compatibility accepts exact64→66 prefixes and rejects unknown future history',async()=>{
 const prefix=approvedBackendLedgers().find(p=>p.length===64),rows=prefix.map(([version,name,hash])=>({version,name,hash}))
 assert.equal(await checkLedger(async()=>({rows})),64)
 for(const length of [65,66,67,68,69]){
  const expected=approvedBackendLedgers().find(p=>p.length===length)
  assert.ok(expected)
  assert.equal(await checkLedger(async()=>({rows:expected.map(([version,name,hash])=>({version,name,hash}))})),length)
 }
 const latest=approvedBackendLedgers().at(-1),latestRows=latest.map(([version,name,hash])=>({version,name,hash}))
 await assert.rejects(checkLedger(async()=>({rows:[...latestRows,{version:'20990101000000',name:'unapproved_future',hash:'a'.repeat(64)}]})),/SERVERLESS_LEDGER_REJECTED/)
 await assert.rejects(checkLedger(async()=>({rows:rows.slice(1)})),/SERVERLESS_LEDGER_REJECTED/)
 await assert.rejects(checkLedger(async()=>({rows:rows.map((r,i)=>i===63?{...r,hash:'b'.repeat(64)}:r)})),/SERVERLESS_LEDGER_REJECTED/)
})
test('separate64 service installer retains collision, role and passwordless restrictions',()=>{
 const sql=serviceLogin64Sql()
 for(const text of Object.values(sql)){
  assert.match(text,/BETA_EXACT_LEDGER_REQUIRED/);assert.match(text,/SLOGIN64_HISTORY/)
  assert.match(text,/SLOGIN64_REGISTRATION_NOT_CLOSED/);assert.match(text,/SLOGIN64_RESTRICTED_CONTRACT/)
  assert.doesNotMatch(text,/SLOGIN63_/)
 }
 assert.match(sql.install,/SLOGIN64_ROLE_COLLISION/)
 assert.equal((sql.install.match(/password null/g)||[]).length,3)
 assert.equal((sql.install.match(/with admin false,inherit false,set true/g)||[]).length,3)
 assert.doesNotMatch(sql.install,/grant\s+(?:all|usage on schema private|execute)/i)
})
