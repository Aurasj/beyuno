import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,mkdtemp,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createHash} from 'node:crypto'
import {prepareOpenBetaInstallation,baselineFingerprint} from '../scripts/open-beta/installation.mjs'
import {openBetaDatabase,id} from './fixtures/open-beta-db.mjs'
const sha=b=>createHash('sha256').update(b).digest('hex')
test('EXACT generated64 installer and independent verification execute in disposable postgres17',{timeout:120000},async t=>{
 const temp=await mkdtemp(join(tmpdir(),'beyuno-open64-package-'));t.after(()=>rm(temp,{recursive:true}));const bundle=await prepareOpenBetaInstallation(join(temp,'bundle')),manifest=JSON.parse(await readFile(join(bundle.root,'manifest.json')))
 assert.equal(manifest.approved,false);assert.equal(manifest.installable,false);assert.equal(manifest.requiresLedger,63)
 for(const [p,h]of Object.entries(manifest.hashes))assert.equal(sha(await readFile(join(bundle.root,p))),h)
 const db=await openBetaDatabase();t.after(()=>db.close())
 // The current cloud has two old active legal rows; no new draft metadata is required.
 await db.query("insert into public.legal_documents values($1,'terms','old-terms',true),($2,'privacy','old-privacy',true)",[id(900),id(901)])
 const fingerprint=(await db.query("select encode(sha256(convert_to(jsonb_agg(to_jsonb(m) order by version)::text,'UTF8')),'hex') as hash from supabase_migrations.schema_migrations m")).rows[0].hash
 assert.equal(fingerprint,baselineFingerprint)
 for(const p of ['00-activity.sql','01-preflight.sql','install.sql','90-verify.sql']){
  const r=await db.exec(await readFile(join(bundle.root,p),'utf8'));const markers=r.flatMap(x=>x.rows??[]).filter(x=>x.code);assert.equal(markers.length,1);assert.match(markers[0].code,/^OPEN64_/)
 }
 assert.equal((await db.query('select count(*)::int as n from supabase_migrations.schema_migrations')).rows[0].n,64)
 assert.equal((await db.query("select count(*)::int as n from public.legal_documents where version like 'old-%' and is_active")).rows[0].n,2)
 assert.equal((await db.query('select count(*)::int as n from auth.users')).rows[0].n,0)
 await assert.rejects(db.exec(await readFile(join(bundle.root,'install.sql'),'utf8')),/OPEN64_PREFIX/);await db.exec('rollback')
 assert.equal((await db.query('select count(*)::int as n from supabase_migrations.schema_migrations')).rows[0].n,64)
 const changed=await readFile(join(bundle.root,'90-verify.sql'),'utf8');await db.exec('grant execute on function private.public_registration_owner() to anon')
 await assert.rejects(db.exec(changed),/OPEN64_FUNCTION_ACL/);await db.exec('rollback')
})
