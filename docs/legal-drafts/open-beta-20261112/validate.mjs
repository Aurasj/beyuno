// Offline document integrity/preservation checks. No approval, Cloud or private input.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
const base=new URL('./',import.meta.url),root=new URL('../../../',base)
const read=p=>readFile(new URL(p,base),'utf8'),sha=s=>createHash('sha256').update(s).digest('hex')
const manifest=JSON.parse(await read('review-manifest.json'))
let checks=0
const check=(condition,message)=>{assert.ok(condition,message);checks++}
check(manifest.approved===false&&manifest.installable===false&&manifest.publication_authorized===false,'must remain unapproved')
const texts={}
for(const [kind,d] of Object.entries(manifest.documents)){
 const text=await read(d.path);texts[kind]=text
 check(sha(text)===d.sha256,'exact document hash')
 check(Buffer.byteLength(text)===d.bytes,'exact document byte count')
 check(/^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/.test(d.version)&&text.includes(d.version),'valid distinct version')
 check(!/invitation-only|valid invitation|numai pe bază de invitație|invitație valabilă/.test(text),'no outdated invitation requirement')
 check(/(?:public Open Beta|beta publică)/.test(text)&&text.includes('18'),'adult public beta')
 check(text.includes('Google')&&/(?:registration-pending|unfinished Google registrations|înregistrarea în așteptare|înregistrări Google nefinalizate)/.test(text),'pending Google enrollment disclosed')
}
for(const [path,hash]of Object.entries(manifest.preserved_sources))check(sha(await readFile(new URL(path,root),'utf8'))===hash,'prior source unchanged')
for(const locale of ['en','ro']){
 const terms=texts['terms.'+locale],privacy=texts['privacy.'+locale]
 const oldTerms=await readFile(new URL(locale==='en'?'docs/legal-drafts/en/terms-of-service.txt':'docs/legal-drafts/ro/termeni-utilizare-v2.txt',root),'utf8')
 const marker=locale==='en'?'\n2. Matching and conversations':'\n2. Potriviri și conversații'
 check(terms.slice(terms.indexOf(marker))===oldTerms.slice(oldTerms.indexOf(marker)),'all existing Terms2–5 preserved verbatim')
 const oldPrivacy=await readFile(new URL(locale==='en'?'docs/legal-drafts/en/privacy-policy.txt':'docs/legal-drafts/ro/politica-confidentialitate-v2.txt',root),'utf8')
 const marker5=locale==='en'?'\n5. Security and your rights':'\n5. Securitate și drepturile tale'
 check(privacy.slice(privacy.indexOf(marker5))===oldPrivacy.slice(oldPrivacy.indexOf(marker5)),'existing rights/security unchanged')
 for(const prefix of locale==='en'?['Preferences that may reveal','Withdrawing preference consent','Security, abuse prevention','An account-deletion request','Application-level photo deletion','Unconfirmed deletion']:['Preferințele care pot dezvălui','Retragerea consimțământului pentru preferințe','Securitatea, prevenirea abuzului','Cererea de ștergere a contului','Ștergerea fotografiilor la nivelul aplicației','Ștergerea neconfirmată']){
  const line=oldPrivacy.split('\n').find(x=>x.startsWith(prefix));check(line&&privacy.includes(line),'sensitive/safety/photo safeguards unchanged')
 }
 check(privacy.includes('Gmail')&&privacy.includes('Google Photos')&&privacy.includes('https://policies.google.com/privacy'),'Google purpose/scope/provider disclosure')
 check(privacy.includes('7 ')&&privacy.includes('30 ')&&privacy.includes('90 ')&&privacy.includes('180 '),'existing review periods retained')
}
const config=JSON.parse(await read('legal-review.config.json'))
check(config.approved===false&&config.installable===false,'review config stays closed')
console.log(JSON.stringify({code:'OPEN_BETA_LEGAL_DRAFTS_OFFLINE_VERIFIED',checks,approved:false,installable:false,published:false,source_documents_preserved:4,translation_review:'manual_clause_alignment_not_certified_translation',cloud:'not_reached'}))
