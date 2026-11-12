import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {emailFenceBodies,emailFenceInstaller,emailFenceVerifier,emailFencePreflight} from '../scripts/email/fence-installation.mjs'
const source=await readFile('supabase/pending-migrations/20261110145543_safety_email_attempt_fence.sql','utf8'),previous=await readFile('supabase/pending-migrations/20261104133748_restricted_push_execution.sql','utf8')
test('email58 installation pins both unchanged sources and atomically records the exact original source',()=>{
 const sql=emailFenceInstaller(source,previous)
 assert.match(sql,/pg_try_advisory_xact_lock\(2101,1\)/);assert.match(sql,/insert into supabase_migrations.schema_migrations/)
 assert.ok(sql.indexOf('insert into supabase_migrations.schema_migrations')<sql.lastIndexOf('commit;'))
 assert.ok(sql.endsWith("commit;\nselect 'EMAIL58_COMMITTED' as code;\n"))
 assert.throws(()=>emailFenceInstaller(source+'\n',previous),/SOURCE_CHANGED/);assert.throws(()=>emailFenceInstaller(source,previous+'\n'),/SOURCE_CHANGED/)
})
test('all three prosrc hashes preserve comments and whitespace; verifiers remain read-only with exact ledgers',()=>{
 const bodies=emailFenceBodies(source);assert.deepEqual(Object.keys(bodies),['safety_email_claim','safety_email_attempt','safety_email_attempt_result'])
 const verify=emailFenceVerifier(source,previous)
 for(const body of Object.values(bodies))assert.ok(verify.includes(createHash('sha256').update(body).digest('hex')))
 assert.match(verify,/repeatable read read only/);assert.match(verify,/EMAIL58_READONLY_VERIFIED/);assert.match(verify,/58 as ledger/);assert.ok(verify.endsWith('rollback;\n'))
 const pre=emailFencePreflight(source,previous);assert.match(pre,/pg_stat_activity/);assert.match(pre,/57 as ledger/);assert.match(pre,/EMAIL58_PREFLIGHT_VERIFIED/)
})
