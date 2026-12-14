import test from 'node:test'
import assert from 'node:assert/strict'
import {assertUnpublishedDeploy,assertCancellationConfirmed,assessCanaryIsolation} from '../scripts/login-diagnostic/deploy-contract.mjs'
const expected={siteId:'00000000-0000-4000-8000-000000000017',siteName:'beyuno',deployId:'000000000000000000000002',productionId:'000000000000000000000001'}
const site={id:expected.siteId,name:'beyuno',published_deploy:{id:expected.productionId}}
const deploy={id:expected.deployId,site_id:expected.siteId,context:'deploy-preview',published_at:null,state:'ready'}
test('the observed API response need not include draft, but all independent publication guards remain',()=>{
 assert.equal(assertUnpublishedDeploy(deploy,site,expected).unpublished,true)
 for(const patch of [{draft:false},{published_at:undefined},{context:'production'},{site_id:'foreign'},{id:expected.productionId}])assert.throws(()=>assertUnpublishedDeploy({...deploy,...patch},site,expected))
 assert.throws(()=>assertUnpublishedDeploy(deploy,{...site,published_deploy:{id:'a'.repeat(24)}},expected))
})
test('actual HTTP 200 cancellation is accepted only with independently verified cancellation evidence',()=>{
 assert.equal(assertCancellationConfirmed(200,{...deploy,state:'error',error_message:'Deploy canceled'},site,expected).cancellation_confirmed,true)
 for(const record of [deploy,{...deploy,state:'error',error_message:'Unrelated error'}])assert.throws(()=>assertCancellationConfirmed(200,record,site,expected))
})
const observed={markerReceived:true,runtime:'v24.22.2',publicAndBuildMarkerAbsent:true,apiPlaintextAbsent:true,siteAndTeamUnchanged:true,productionUnchanged:true,deleted:true}
test('actual runtime success and safe cleanup cannot substitute for unavailable policy evidence',()=>{
 const result=assessCanaryIsolation(observed)
 assert.equal(result.code,'CANARY_ISOLATION_NOT_PROVEN')
 assert.deepEqual(result.blocked,['CANARY_POLICY_READBACK','CANARY_EFFECTIVE_SCOPE','CANARY_SECRET_MASKING'])
 assert.equal(assessCanaryIsolation({...observed,policyEvidenceSource:'submitted_request',effectiveScopes:['functions'],isSecret:true,maskedReadback:true}).code,'CANARY_ISOLATION_NOT_PROVEN')
})
test('supported policy evidence is explicit and cannot accept broad scopes, false flags or missing facts',()=>{
 const complete={...observed,policyEvidenceSource:'supported_api_readback',effectiveScopes:['functions'],isSecret:true,maskedReadback:true}
 assert.equal(assessCanaryIsolation(complete).code,'CANARY_ISOLATION_VERIFIED')
 for(const patch of [{effectiveScopes:['functions','builds']},{effectiveScopes:['all']},{maskedReadback:false},{isSecret:false},{deleted:false},{productionUnchanged:false},{runtime:'v26.0.0'},{runtime:{toString:()=> 'v24.22.2'}}])assert.equal(assessCanaryIsolation({...complete,...patch}).code,'CANARY_ISOLATION_NOT_PROVEN')
 assert.equal(assessCanaryIsolation(null).code,'CANARY_ISOLATION_NOT_PROVEN')
})
test('acceptance output contains no caller-provided marker or secret fields',()=>{
 assert.doesNotMatch(JSON.stringify(assessCanaryIsolation({...observed,marker:'SENSITIVE',password:'SENSITIVE'})),/SENSITIVE|password/)
})
