import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {validateProductionRegistrationRelease} from '../scripts/open-beta/build-production-frontend.mjs'
const sha=text=>createHash('sha256').update(text).digest('hex')
const config={VITE_SUPABASE_URL:'https://exampleprojectrefabc.supabase.co'}
const doc=(version,text)=>({version,text,sha256:sha(text)})
const legalText='Reviewed Beyuno beta legal document. '.repeat(8)
const enabled=()=>({schema_version:1,enabled:true,origin:'https://beyuno.example.invalid',
 supabase_url:config.VITE_SUPABASE_URL,terms:doc('terms-v2',legalText),privacy:doc('privacy-v2',legalText),
 translations:{ro:{terms:doc('terms-ro-v2',legalText),privacy:doc('privacy-ro-v2',legalText)}}})
test('production release accepts explicitly enabled registration with intact legal documents',()=>{
 assert.equal(validateProductionRegistrationRelease(enabled(),config),'enabled')
})
test('production release accepts the exact fail-closed registration document',()=>{
 assert.equal(validateProductionRegistrationRelease({schema_version:1,enabled:false},config),'closed')
})
test('production release rejects changed legal text, wrong project and unexpected fields',()=>{
 const changed=enabled();changed.terms.text+='tampered'
 assert.throws(()=>validateProductionRegistrationRelease(changed,config),/PRODUCTION_REGISTRATION_DOCUMENT_REJECTED/)
 assert.throws(()=>validateProductionRegistrationRelease(enabled(),{VITE_SUPABASE_URL:'https://example.org'}),/PRODUCTION_REGISTRATION_RELEASE_REJECTED/)
 assert.throws(()=>validateProductionRegistrationRelease({schema_version:1,enabled:false,extra:true},config),/PRODUCTION_REGISTRATION_RELEASE_REJECTED/)
})
test('production release rejects malformed Romanian legal translations',()=>{
 const release=enabled();release.translations.ro.extra={}
 assert.throws(()=>validateProductionRegistrationRelease(release,config),/PRODUCTION_REGISTRATION_TRANSLATION_REJECTED/)
})
