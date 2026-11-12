import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,rm,lstat} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createHash} from 'node:crypto'
import {preparePrivacyReview} from '../scripts/privacy-release/review.mjs'
import {privacyDatabase} from './fixtures/privacy-release-db.mjs'
test('unapproved review artifacts independently verify exact SQL function bodies, ACLs and preservation',{skip:process.env.RUN_PRIVACY_RELEASE_SQL!=='1',timeout:60000},async t=>{
 const parent=await mkdtemp(join(tmpdir(),'beyuno-privacy-artifact-')),db=await privacyDatabase()
 try{
 const result=await preparePrivacyReview(join(parent,'bundle')),m=JSON.parse(await readFile(join(result.root,'manifest.json')))
 assert.equal(m.approved,false);assert.equal(m.installable,false);assert.equal(result.installable,false);assert.equal((await lstat(result.root)).mode&0o777,0o700)
 assert.equal(createHash('sha256').update(await readFile(join(result.root,'manifest.json'))).digest('hex'),result.manifestSha256)
 for(const [p,h]of Object.entries(m.hashes))assert.equal(createHash('sha256').update(await readFile(join(result.root,p))).digest('hex'),h)
 const baselineHash=(await db.query("select encode(sha256(convert_to(jsonb_agg(to_jsonb(m) order by version)::text,'UTF8')),'hex') as hash from supabase_migrations.schema_migrations m where version<'20261104133748'")).rows[0].hash
 const verifier=(await readFile(join(result.root,'90-verify-after61.sql'),'utf8')).replaceAll("current_database()<>'postgres'","current_database()<>'template1'").replaceAll('8736f198114f15ac1974e7ee95416b49769f10c9f53ffa2d3187073d4a3b98da',baselineHash)
 await t.test('read-only verifier passes exact61 inert fixture',async()=>{const r=await db.exec(verifier);assert.ok(r.some(s=>s.rows?.some(r=>r.code==='PRIVACY61_READONLY_VERIFIED'&&r.ledger===61)))})
 await t.test('privilege drift is rejected without removing checks',async()=>{await db.exec('grant execute on function private.preference_consent_active(uuid,timestamptz) to authenticated');await assert.rejects(db.exec(verifier),/PRIVACY61_FUNCTION_ACL/);await db.exec('rollback;revoke execute on function private.preference_consent_active(uuid,timestamptz) from authenticated')})
 await t.test('restored direct preference column writes are rejected',async()=>{await db.exec('grant update(min_age) on public.dating_preferences to authenticated');await assert.rejects(db.exec(verifier),/PRIVACY61_DIRECT_PREFERENCE_WRITE/);await db.exec('rollback;revoke update(min_age) on public.dating_preferences from authenticated')})
 await t.test('disabled consent snapshot trigger is rejected',async()=>{await db.exec('alter table private.matching_round_participants disable trigger sensitive_snapshot_consent');await assert.rejects(db.exec(verifier),/PRIVACY61_CONSENT_TRIGGER/);await db.exec('rollback;alter table private.matching_round_participants enable trigger sensitive_snapshot_consent')})
 await t.test('changed function comments are detected verbatim',async()=>{
  await db.exec('begin');const before=(await db.query("select pg_get_functiondef('public.get_dating_preference_consent()'::regprocedure) as def")).rows[0].def
  await db.exec(before.replace('declare u uuid','-- changed test-only comment\ndeclare u uuid'))
  // Verifier transaction must start after this test-only committed change.
  await db.exec('commit');await assert.rejects(db.exec(verifier),/PRIVACY61_FUNCTION_CONTRACT/);await db.exec('rollback');await db.exec(before)
 })
 await assert.rejects(preparePrivacyReview(result.root),/OUTPUT_EXISTS/)
 }finally{await db.close();await rm(parent,{recursive:true})}
})
