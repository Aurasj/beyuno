import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,mkdtemp,writeFile,rm,lstat} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createHash} from 'node:crypto'
import {loadTs} from './load-ts.mjs'
import {prepareRegistrationRelease} from '../scripts/registration-release.mjs'
const {validateRegistrationRelease,sameRegistrationRelease}=await loadTs('../src/auth/registration-release.ts')
const hash=s=>createHash('sha256').update(s).digest('hex'),root='docs/legal-drafts'
async function proposed(){const c=JSON.parse(await readFile(root+'/legal-review.config.json'));const doc=async s=>({...s,text:await readFile(root+'/'+s.path,'utf8')});const clean=async s=>{const d=await doc(s);delete d.path;return d};return {schema_version:1,enabled:true,origin:'https://beyuno.example.invalid',supabase_url:'https://exampleprojectrefabc.supabase.co',terms:await clean(c.terms),privacy:await clean(c.privacy),translations:{ro:{terms:await clean(c.translations.ro.terms),privacy:await clean(c.translations.ro.privacy)}}}}
test('English primary and Romanian translations hash exact text but remain unapproved',async()=>{
 const c=JSON.parse(await readFile(root+'/legal-review.config.json')),m=JSON.parse(await readFile(root+'/review-manifest.json')),r=await validateRegistrationRelease(await proposed())
 assert.equal(c.approved,false);assert.equal(m.installable,false);assert.equal(m.primary_language,'en');assert.equal(r.terms.version,'beyuno-terms-en-beta-v2');assert.equal(r.translations.ro.privacy.version,'beyuno-privacy-ro-beta-v4')
 for(const kind of ['terms','privacy']){assert.match(r[kind].text,/UNAPPROVED DRAFT/);assert.match(r[kind].text,/contact@example.invalid/);assert.match(r.translations.ro[kind].text,/contact@example.invalid/);assert.match(r[kind].text,/18/);assert.match(r.translations.ro[kind].text,/18/);assert.equal(hash(r[kind].text),r[kind].sha256);assert.equal(hash(r.translations.ro[kind].text),r.translations.ro[kind].sha256)}
 assert.equal(m.translation_metadata_rows,0);assert.equal(m.proposed_metadata_rows.length,2)
})
test('a changed, added or removed Romanian translation requires renewed legal review',async()=>{
 const source=await proposed(),original=await validateRegistrationRelease(source)
 const changed=structuredClone(source);changed.translations.ro.terms.text+=' Modificare.'
 await assert.rejects(validateRegistrationRelease(changed))
 changed.translations.ro.terms.sha256=hash(changed.translations.ro.terms.text);assert.equal(sameRegistrationRelease(original,await validateRegistrationRelease(changed)),false)
 const without=structuredClone(source);delete without.translations;assert.equal(sameRegistrationRelease(original,await validateRegistrationRelease(without)),false)
 for(const translations of [{de:source.translations.ro},{ro:{...source.translations.ro,untrusted:'extra'}},null])await assert.rejects(validateRegistrationRelease({...source,translations}))
})
test('bilingual preparer validates translations and still prepares only two primary metadata rows',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'beyuno-bilingual-fixture-'))
 try{
 const c={approved:true},text='OFFLINE FICTIONAL LEGAL CONTENT. Not approved for real users. '.repeat(5)
 for(const [file,spec]of [['en.txt',{version:'offline-en-v1'}],['ro.txt',{version:'offline-ro-v1'}]]){await writeFile(join(dir,file),text+file);spec.path=file;spec.sha256=hash(text+file);if(file==='en.txt'){c.terms=spec;c.privacy=spec}else c.translations={ro:{terms:spec,privacy:spec}}}
 await writeFile(join(dir,'fixture.json'),JSON.stringify(c));const result=await prepareRegistrationRelease(join(dir,'fixture.json'),join(dir,'bundle'))
 const release=await validateRegistrationRelease(JSON.parse(await readFile(join(result.root,'registration-release.json'))));assert.equal(release.translations.ro.terms.version,'offline-ro-v1')
 const sql=await readFile(join(result.root,'01-register-legal.sql'),'utf8');assert.ok(sql.includes('offline-en-v1'));assert.ok(!sql.includes('offline-ro-v1'));assert.ok(sql.includes('REGISTRATION_LEGAL_REGISTERED'))
 c.approved=false;await writeFile(join(dir,'fixture.json'),JSON.stringify(c));await assert.rejects(prepareRegistrationRelease(join(dir,'fixture.json'),join(dir,'denied')),/OWNER_REVIEW_REQUIRED/);await assert.rejects(lstat(join(dir,'denied')),{code:'ENOENT'})
 }finally{await rm(dir,{recursive:true})}
})
test('both current policies disclose real consent and cleanup limitations instead of promising complete erasure',async()=>{
 const r=await proposed();for(const text of [r.privacy.text,r.translations.ro.privacy.text]){
  for(const number of ['7','30','90','180'])assert.ok(text.includes(number))
  assert.match(text,/Article 9|Articles 6|art\. 9|art\. 6/);assert.doesNotMatch(text,/retention_review|erasure_complete|SECURITY DEFINER|ledger|migration/i)
 }
 assert.match(r.privacy.text,/message\/snapshot cleanup is not yet operational/);assert.match(r.privacy.text,/not an independently verified physical-erasure certificate/);assert.match(r.translations.ro.privacy.text,/nu reprezintă un certificat independent de ștergere fizică/)
 const publicConfig=JSON.parse(await readFile('public/registration-release.json'));assert.deepEqual(publicConfig,{schema_version:1,enabled:false})
})
test('changing only approved:true cannot publish drafts or unresolved controller/contact placeholders',async()=>{
 const parent=await mkdtemp(join(tmpdir(),'beyuno-unapproved-policy-'))
 try {
  const c=JSON.parse(await readFile(root+'/legal-review.config.json'));c.approved=true
  for(const spec of [c.terms,c.privacy,c.translations.ro.terms,c.translations.ro.privacy])spec.path=join(process.cwd(),root,spec.path)
  await writeFile(join(parent,'config.json'),JSON.stringify(c))
  await assert.rejects(prepareRegistrationRelease(join(parent,'config.json'),join(parent,'denied')),/REGISTRATION_DOCUMENT_REVIEW_BLOCKED/)
  await assert.rejects(lstat(join(parent,'denied')),{code:'ENOENT'})
 }finally{await rm(parent,{recursive:true})}
})
