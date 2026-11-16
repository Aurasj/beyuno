import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {preparePrivacyQueueInstallation} from '../scripts/privacy-release/queue-installation.mjs'
import {sqlStatements,transactionBody} from '../scripts/schema-installation/sql-boundaries.mjs'

const sha=bytes=>createHash('sha256').update(bytes).digest('hex')

test('ledger-67 queue installer pins parent/source, wraps exact migration, and remains non-installable pending exact qualification',async()=>{
 const temp=await mkdtemp(join(tmpdir(),'beyuno-privacy67-'))
 const output=join(temp,'bundle')
 try{
  const result=await preparePrivacyQueueInstallation(output)
  const manifest=JSON.parse(await readFile(join(output,'manifest.json'),'utf8'))
  assert.equal(result.installable,false)
  assert.equal(manifest.requiresLedger,66)
  assert.equal(manifest.installsLedger,67)
  assert.equal(manifest.qualification,'pending')
  assert.equal(manifest.ownerAuthorization.recorded,true)
  assert.equal(manifest.ownerAuthorization.independentReview,'not_claimed')
  assert.equal(manifest.legalApproval,false)
  assert.equal(manifest.activation,'none')
  const source=await readFile('supabase/pending-migrations/20261116190000_privacy_deletion_queue.sql','utf8')
  assert.equal(manifest.sourceHashes['supabase/pending-migrations/20261116190000_privacy_deletion_queue.sql'],sha(source))
  const install=await readFile(join(output,'01-install.sql'),'utf8')
  assert.ok(install.includes(transactionBody(source)))
  assert.match(install,/PRIVACY67_COMMITTED/)
  const preflight=await readFile(join(output,'00-preflight.sql'),'utf8')
  assert.match(preflight,/PRIVACY67_PREFLIGHT_VERIFIED/)
  assert.match(preflight,/PRIVACY67_ACTIVITY_UNCONFIRMED/)
  const verifier=await readFile(join(output,'90-verify.sql'),'utf8')
  assert.match(verifier,/PRIVACY67_READONLY_VERIFIED/)
  assert.match(verifier,/PRIVATE\.ACCOUNT_DELETION_QUEUE/i)
  for(const path of Object.keys(manifest.hashes)){
   const bytes=await readFile(join(output,path))
   assert.equal(sha(bytes),manifest.hashes[path],`pinned artifact ${path}`)
   if(path.endsWith('.sql'))assert.ok(sqlStatements(bytes.toString()).length>0,`SQL boundaries ${path}`)
  }
 }finally{await rm(temp,{recursive:true,force:true})}
})
