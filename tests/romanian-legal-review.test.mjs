// Documents and consent-contract checks only; no network, Cloud, users or approval.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,mkdtemp,rm,lstat} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createHash} from 'node:crypto'
import {loadTs} from './load-ts.mjs'
import {prepareRegistrationRelease} from '../scripts/registration-release.mjs'
import {serverlessLedgers} from '../scripts/serverless/ledger.mjs'
const root='docs/legal-drafts',hash=b=>createHash('sha256').update(b).digest('hex')
const {validateRegistrationRelease,sameRegistrationRelease}=await loadTs('../src/auth/registration-release.ts')
const config=JSON.parse(await readFile(root+'/romanian-v1-review.config.json'))
const manifest=JSON.parse(await readFile(root+'/review-manifest.json'))
const documents={}
for(const kind of ['terms','privacy']){const spec=config[kind],bytes=await readFile(join(root,spec.path));documents[kind]={version:spec.version,sha256:spec.sha256,text:new TextDecoder('utf-8',{fatal:true}).decode(bytes)}}
const proposal={schema_version:1,enabled:true,origin:'https://beyuno.example.invalid',supabase_url:'https://exampleprojectrefabc.supabase.co',...documents}
test('Romanian drafts have exact UTF8 hashes and remain explicitly unapproved',async()=>{
 assert.equal(config.approved,false);assert.equal(manifest.installable,false);assert.equal(manifest.approval_status,'awaiting_owner');assert.equal(manifest.requires_cloud_ledger,58)
 for(const kind of ['terms','privacy']){const d=documents[kind];assert.equal(hash(d.text),d.sha256);assert.match(d.text,/PROIECT NEAPROBAT/);assert.match(d.text,/România/);assert.match(d.text,/18 ani/);assert.match(d.text,/NUMELE COMPLET AL OPERATORULUI/);assert.match(d.text,/ADRESĂ DE EMAIL CU PRIMIRE VERIFICATĂ/);assert.doesNotMatch(d.text,/Terms of Service|Privacy Policy|I agree to/)}
 for(const [p,h]of Object.entries(manifest.hashes))assert.equal(hash(await readFile(join(root,p))),h)
 for(const [p,h]of Object.entries(manifest.source_inputs))assert.equal(hash(await readFile(p)),h)
})
test('proposed Romanian versions and exact text pass only structural registration validation, not approval',async()=>{
 const value=await validateRegistrationRelease(proposal)
 assert.equal(value.terms.version,'beyuno-terms-ro-beta-v1');assert.equal(value.privacy.version,'beyuno-privacy-ro-beta-v1')
 assert.equal(value.terms.text,documents.terms.text);assert.equal(value.privacy.text,documents.privacy.text)
 assert.deepEqual(manifest.proposed_metadata_rows,[{document_type:'terms',version:'beyuno-terms-en-beta-v2',is_active:true},{document_type:'privacy',version:'beyuno-privacy-en-beta-v3',is_active:true}])
 for(const [p,h]of Object.entries(manifest.legacy_romanian_drafts))assert.equal(hash(await readFile(root+'/'+p)),h)
 assert.equal(manifest.privacy_acceptance_recorded,false)
 const publicRelease=JSON.parse(await readFile('public/registration-release.json'));assert.deepEqual(publicRelease,{schema_version:1,enabled:false});assert.equal(await validateRegistrationRelease(publicRelease),null)
})
test('actual unapproved review config cannot produce executable installation or public release material',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'beyuno-romanian-review-')),output=join(dir,'must-not-exist')
 try{await assert.rejects(prepareRegistrationRelease(root+'/legal-review.config.json',output),/REGISTRATION_OWNER_REVIEW_REQUIRED/);await assert.rejects(lstat(output),{code:'ENOENT'})}finally{await rm(dir,{recursive:true})}
})
test('draft versions, edited Romanian text and changed hashes still require refusal or renewed review',async()=>{
 await assert.rejects(validateRegistrationRelease({...proposal,terms:{...documents.terms,version:'draft-ro-v1'}}),/REGISTRATION_DOCUMENT_REJECTED/)
 await assert.rejects(validateRegistrationRelease({...proposal,privacy:{...documents.privacy,text:documents.privacy.text+' Modificare.'}}),/REGISTRATION_DOCUMENT_REJECTED/)
 const changedText=documents.privacy.text+' Modificare.',changed=await validateRegistrationRelease({...proposal,privacy:{...documents.privacy,text:changedText,sha256:hash(changedText)}})
 assert.equal(sameRegistrationRelease(await validateRegistrationRelease(proposal),changed),false)
})
test('Romanian consent copy preserves thresholds, distinct actions and the existing canonical notice contract',async()=>{
 const copy=JSON.parse(await readFile(root+'/texte-consimtamant-ro.json')),{DISCLOSURE_NOTICE,DISCLOSURE_NOTICE_VERSION}=await loadTs('../src/profile/disclosure-notice.ts')
 assert.equal(copy.status,'proiect_neaprobat_nepublicabil');assert.equal(copy.language,'ro')
 assert.equal(copy.disclosure.canonical_notice_version,DISCLOSURE_NOTICE_VERSION)
 assert.deepEqual(copy.disclosure.milestones.map(({level,total,each})=>({level,total,each})),DISCLOSURE_NOTICE.milestones.map(({level,total,each})=>({level,total,each})))
 assert.equal(copy.disclosure.paragraphs.length,DISCLOSURE_NOTICE.paragraphs.length)
 assert.match(copy.disclosure.paragraphs[4],/nu le dezvăluie automat/);assert.match(copy.disclosure.choice,/aleg divulgarea automată/)
 assert.equal(copy.privacy_controls.confirmation_literal,'DELETE')
 const pin=serverlessLedgers()[0].find(([v])=>v==='20261022020000')[2]
 assert.equal(hash(await readFile('supabase/pending-migrations/20261022020000_disclosure_photo_notice.sql')),pin)
 const signup=await readFile('src/pages/SignupPage.tsx','utf8'),schema=await readFile('supabase/migrations/20261008202715_secure_signup.sql','utf8')
 assert.match(signup,/terms_version: termsVersion/);assert.match(schema,/constraint acceptance_terms_only check\s*\(\s*document_type = 'terms'/)
})
test('Romanian presentation refuses changed canonical notice content or version without mutating it',async()=>{
 const {DISCLOSURE_NOTICE,DISCLOSURE_NOTICE_VERSION}=await loadTs('../src/profile/disclosure-notice.ts')
 const {romanianDisclosureNotice,DISCLOSURE_TRANSLATION_VERSION}=await loadTs('../src/profile/disclosure-notice-ro.ts')
 const original=JSON.stringify(DISCLOSURE_NOTICE),bundle={notice_version:DISCLOSURE_NOTICE_VERSION,notice:structuredClone(DISCLOSURE_NOTICE)}
 const translated=romanianDisclosureNotice(bundle),copy=JSON.parse(await readFile(root+'/texte-consimtamant-ro.json'))
 for(const key of ['title','paragraphs','milestones','choice','pause'])assert.deepEqual(translated[key],copy.disclosure[key])
 assert.equal(DISCLOSURE_TRANSLATION_VERSION,'profile-disclosure-notice-v2-ro-1')
 assert.equal(JSON.stringify(DISCLOSURE_NOTICE),original);assert.deepEqual(bundle.notice,DISCLOSURE_NOTICE)
 assert.throws(()=>romanianDisclosureNotice({...bundle,notice_version:'profile-disclosure-notice-v3'}))
 assert.throws(()=>romanianDisclosureNotice({...bundle,notice:translated}))
 for(let i=0;i<6;i++){const notice=structuredClone(DISCLOSURE_NOTICE);notice.paragraphs[i]+=' changed';assert.throws(()=>romanianDisclosureNotice({...bundle,notice}))}
 for(let i=0;i<4;i++)for(const key of ['total','each']){const notice=structuredClone(DISCLOSURE_NOTICE);notice.milestones[i][key]++;assert.throws(()=>romanianDisclosureNotice({...bundle,notice}))}
 // JSON key order is not legal notice content; exact values still must match.
 assert.equal(romanianDisclosureNotice({...bundle,notice:Object.fromEntries(Object.entries(bundle.notice).reverse())}),translated)
})
test('translated disclosure still submits the original canonical version, one-use token and revision',async()=>{
 const {DISCLOSURE_NOTICE:notice,DISCLOSURE_NOTICE_VERSION:version}=await loadTs('../src/profile/disclosure-notice.ts')
 const {createDisclosureEnrollmentService}=await loadTs('../src/profile/disclosure-enrollment-service.ts')
 const {romanianDisclosureNotice}=await loadTs('../src/profile/disclosure-notice-ro.ts')
 const status={notice_version:version,active:false,revision:4,accepted_at:null,revoked_at:null}
 const bundle={notice_version:version,notice,preview:{interests:['reading'],first_name:'Test',age:30,bio:'Exemplu fictiv.'},eligible:true,token:'00000000-0000-4000-8000-000000000001',expires_at:'2099-01-01T00:00:00Z',enrollment:status},calls=[]
 const client={auth:{async getUser(){return{data:{user:{id:'self'}},error:null}}},rpc(name,args){calls.push([name,args]);return{async abortSignal(){return{data:name==='get_profile_disclosure_notice'?bundle:{...status,active:true,revision:5},error:null}}}}}
 const service=createDisclosureEnrollmentService(client,'self'),loaded=await service.load();romanianDisclosureNotice(loaded)
 await service.enroll(loaded,'same-request')
 assert.deepEqual(calls[1],['enroll_profile_disclosure',{p_notice_version:version,p_notice_token:bundle.token,p_expected_revision:4,p_request_id:'same-request',p_confirm:true}])
 assert.doesNotMatch(JSON.stringify(calls),/profile-disclosure-notice-v2-ro-1|sensitive_consent|special_category/)
})
test('retention and separate sensitive-preference consent remain proposals with no false durable consent claim',async()=>{
 const copy=JSON.parse(await readFile(root+'/texte-consimtamant-ro.json')),special=copy.special_category_preferences
 assert.equal(special.status,'implemented_local_candidate_not_installed');assert.equal(special.preselected,false);assert.equal(special.durable_server_record_required,true)
 assert.equal(special.not_covered_by.length,4);assert.match(special.choice,/Consimt explicit/)
 const privacy=documents.privacy.text,terms=documents.terms.text,retention=await readFile(root+'/pastrare-date-propunere-ro.md','utf8')
 for(const text of [privacy,terms]){assert.match(text,/trei luni/);assert.match(text,/nu (?:implică|o dată automată de|închide și nu).*ștergere|nu o dată automată de ștergere/);assert.match(text,/nu (?:reprezintă|dovedește).*ștergere|nu ștergerea fizică/)}
 assert.match(retention,/Nu există astăzi un cron de/);assert.match(retention,/Consimțământul distinct pentru preferințe sensibile încă lipsește/)
 assert.match(privacy,/erasure_complete:false/);assert.match(privacy,/neaprobată și neimplementată/)
 const signup=await readFile('src/pages/SignupPage.tsx','utf8')
 assert.doesNotMatch(signup,/special_category_consent|privacy_accepted|sensitive_consent/)
 assert.match(signup,/terms_accepted: values.termsAccepted/)
})
