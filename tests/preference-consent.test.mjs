import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {loadTs} from './load-ts.mjs'
import {checkLedger,serverlessLedgers,privacyReleaseLedgers} from '../scripts/serverless/ledger.mjs'
const {SENSITIVE_PREFERENCE_NOTICE:notice,SENSITIVE_PREFERENCE_VERSION:version,SENSITIVE_PREFERENCE_PURPOSE:purpose}=await loadTs('../src/privacy/sensitive-preference-notice.ts')
const {createPreferenceConsentService,readPreferenceConsent}=await loadTs('../src/privacy/preference-consent-service.ts')
const {createPreferencesService}=await loadTs('../src/preferences/preferences-service.ts')
const status=(active=false,revision=active?1:0)=>({version,purpose,notice,notice_digest:'a'.repeat(64),active,revision,action:revision===0?null:active?'grant':'withdraw',recorded_at:revision===0?null:'2026-11-11T12:00:00Z'})
function client(value=status()){
 const calls=[],state={id:'self',value,fail:false}
 const api={auth:{async getUser(){return{data:{user:{id:state.id}},error:null}}},rpc(name,args){calls.push([name,args]);return{async abortSignal(){return{data:state.value,error:state.fail?{message:'PRIVATE SQL'}:null}}}},from(){calls.push(['FROM']);throw Error('Preference read must not occur without consent')}}
 return{api,state,calls}
}
test('purpose-specific bilingual notice is a separate current contract, not blanket consent',()=>{
 assert.equal(version,'dating-preferences-consent-v1');assert.equal(purpose,'dating-preferences-matching')
 assert.match(notice.en.choice,/explicitly consent/);assert.match(notice.ro.choice,/Consimt explicit/)
 assert.match(notice.en.separate,/Terms/);assert.match(notice.en.separate,/does not authorize unrelated/)
 const copy=readPreferenceConsent({...status(),session_secret:'must not escape'});assert.doesNotMatch(JSON.stringify(copy),/secret|escape/)
})
test('the server and client serve the exact same versioned English/Romanian preference notice',async()=>{
 const config=JSON.parse(await readFile('scripts/privacy-release/candidates.json'))
 const sql=await readFile(config.consent,'utf8'),stored=JSON.parse(sql.match(/\$notice\$([^]*?)\$notice\$/)[1])
 assert.deepEqual(stored,{version,purpose,notice})
})
test('missing or altered purpose/version/notices and malformed audit state fail closed',()=>{
 for(const v of [null,{}, {...status(),purpose:'marketing'},{...status(),version:'old'},{...status(),notice:{en:notice.en}},{...status(),notice:{...notice,ro:{...notice.ro,choice:'different'}}},{...status(),active:true},{...status(true),recorded_at:null},{...status(),revision:-1},{...status(),notice_digest:'not-a-digest'}])assert.throws(()=>readPreferenceConsent(v))
})
test('absence of consent prevents both preference reads and direct service saves',async()=>{
 const c=client(),service=createPreferencesService(c.api,'self');assert.equal(await service.load(),null)
 await assert.rejects(service.save({preferred_genders:['woman'],min_age:18,max_age:40,relationship_intention:'long_term'}),/consent/)
 assert.equal(c.calls.some(([n])=>n==='FROM'),false)
})
test('late preference read after withdrawal or regrant cannot return an old private payload',async()=>{
 for(const next of [status(false,2),status(true,3)]){
  const c=client(status(true)),service=createPreferencesService(c.api,'self')
  c.api.from=()=>{const query={select(){return query},eq(){return query},async maybeSingle(){c.state.value=next;return{data:{preferred_genders:['woman'],min_age:18,max_age:40,relationship_intention:'long_term'},error:null}}};return query}
  if(next.active)await assert.rejects(service.load(),/changed/);else assert.equal(await service.load(),null)
 }
})
test('grant sends only the explicit purpose contract, revision and request id; receipt is not current status',async()=>{
 const c=client(),service=createPreferenceConsentService(c.api,'self'),s=await service.load(),request='00000000-0000-4000-8000-000000000001'
 await assert.rejects(service.choose(s,'grant',request,false));assert.equal(c.calls.length,1)
 await service.choose(s,'grant',request,true)
 assert.deepEqual(c.calls[1],['set_dating_preference_consent',{p_action:'grant',p_version:version,p_notice_digest:s.notice_digest,p_expected_revision:0,p_request_id:request,p_confirm:true}])
 assert.equal((await service.load()).active,false);assert.doesNotMatch(JSON.stringify(c.calls),/terms_accepted|user_id|photo_approve/)
})
test('session change, RPC failure and repeated active grant do not become successful consent',async()=>{
 const c=client(),service=createPreferenceConsentService(c.api,'self');c.state.id='other';await assert.rejects(service.load());assert.equal(c.calls.length,0)
 c.state.id='self';c.state.fail=true;await assert.rejects(service.load(),e=>!e.message.includes('PRIVATE SQL'))
 c.state.fail=false;await assert.rejects(service.choose(readPreferenceConsent(status(true)),'grant','00000000-0000-4000-8000-000000000001',true));assert.equal(c.calls.length,1)
})
test('production matching rejects58/59 prefixes and requires exact62 consent/retention/erasure pins',async()=>{
 const query=p=>async()=>({rows:p.map(([version,name,hash])=>({version,name,hash}))})
 for(const p of serverlessLedgers())await assert.rejects(checkLedger(query(p),{requirePrivacy:true}))
 const [consent,retention,ready]=privacyReleaseLedgers();assert.equal(consent.length,60);assert.equal(retention.length,61);assert.equal(ready.length,62);await assert.rejects(checkLedger(query(retention),{requirePrivacy:true}))
 assert.equal(await checkLedger(query(consent)),60);await assert.rejects(checkLedger(query(consent),{requirePrivacy:true}))
 assert.equal(await checkLedger(query(ready),{requirePrivacy:true}),62)
 const bad=structuredClone(ready);bad.at(-1)[2]='0'.repeat(64);await assert.rejects(checkLedger(query(bad),{requirePrivacy:true}))
})
test('candidate source hashes, dependency ordering and the installed58/planned59 source pins remain exact',async()=>{
 const c=JSON.parse(await readFile('scripts/privacy-release/candidates.json')),hash=b=>createHash('sha256').update(b).digest('hex')
 assert.equal(c.approved,false);assert.equal(c.installable,false)
 assert.ok(c.pins.consent.version>'20261110212246');assert.ok(c.pins.retention.version>c.pins.consent.version)
 for(const key of ['consent','retention','erasure'])assert.equal(hash(await readFile(c[key])),c.pins[key].sha256)
 assert.equal(hash(await readFile('supabase/pending-migrations/20261110212246_matching_beta_release.sql')),'f7e8a020f0acde795c92779a88767b98800ddddd8b696b355f7d5b91c91376f0')
 assert.equal(hash(await readFile('supabase/pending-migrations/20261104133748_restricted_push_execution.sql')),'c58c5673e76c3de33bb7c9f7c4570865dd9087588c0db7b16b0bafa0c9685b0c')
 assert.equal(hash(await readFile('supabase/pending-migrations/20261110145543_safety_email_attempt_fence.sql')),'48235350e47c6b4013fc9f251706e54e1955f6ab2ebcd10a0686e98e7f0bd1dd')
})
