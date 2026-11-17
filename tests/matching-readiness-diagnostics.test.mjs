import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {edgeReadiness,readinessFailureStages} from '../scripts/supabase-edge/readiness.mjs'
import {predicates} from '../scripts/login-diagnostic/identity.mjs'
import {approvedBackendLedgers} from '../scripts/serverless/ledger.mjs'
import {checkHttpOnce} from '../scripts/supabase-edge/connectivity-http.mjs'
const ca=await readFile('netlify/certs/supabase-prod-ca.pem','utf8'),token='a'.repeat(64),now=100000
const env={BEYUNO_EDGE_MATCHING_READONLY_TOKEN:token,BEYUNO_EDGE_MATCHING_READONLY_EXPIRES_AT:String(now+10000),BEYUNO_MATCHING_HOST:'aws-1-eu-central-1.pooler.supabase.com',BEYUNO_MATCHING_USER:'beyuno_matching_edge_login.exampleprojectrefabc',BEYUNO_MATCHING_PASSWORD:'SYNTHETIC_PRIVATE_PASSWORD_VALUE',BEYUNO_MATCHING_CONNECTION_MODE:'session',BEYUNO_MATCHING_PORT:'5432'}
async function attempt(stage,{cleanupFailure=false,assertion=false,capabilityMode='contract'}={}){
 const calls=[]
 class Client{
  on(){}transportStage(){return stage}async connect(){calls.push('connect');if(['dns','connectivity','tls','authentication'].includes(stage))throw Error('RAW_PRIVATE_ERROR '+env.BEYUNO_MATCHING_PASSWORD)}
  async query(sql){calls.push(sql)
   if((stage==='transaction'&&sql.startsWith('BEGIN'))||(stage==='role'&&sql.startsWith('SET LOCAL ROLE'))||((stage==='rollback'||cleanupFailure)&&sql==='ROLLBACK'))throw Error('RAW_PRIVATE_ERROR')
   if(sql.startsWith('SELECT (')){if(stage==='identity'&&!assertion)throw Error('RAW_PRIVATE_ERROR');return {rows:[Object.fromEntries(Object.keys(predicates).map(k=>[k,!(assertion&&k==='database_identity')]))]}}
   if(sql.includes('order by version')){if(stage==='ledger')throw Error('RAW_PRIVATE_ERROR');return {rows:approvedBackendLedgers().find(p=>p.length===63).map(([version,name,hash])=>({version,name,hash}))}}
   if(stage==='capability'&&sql.includes('pg_auth_members')){
    if(capabilityMode==='query')throw Error('RAW_PRIVATE_ERROR')
    if(capabilityMode==='result_shape')return {rows:[{verified:'true'}]}
    return {rows:[{verified:false}]}
   }
   return {rows:[{verified:true}]}
  }
  async end(){calls.push('end');if(stage==='disconnect')throw Error('RAW_PRIVATE_ERROR')}
 }
 const req=new Request('https://exampleprojectrefabc.supabase.co/functions/v1/beyuno-matching/readiness',{method:'POST',headers:{Authorization:'Bearer '+token},body:'{}'})
 const response=await edgeReadiness(req,'matching',{get:k=>stage==='configuration'&&k==='BEYUNO_MATCHING_CONNECTION_MODE'?'transaction':env[k],ca,ClientClass:Client,expectedLedger:63,now:()=>now})
 return {response,value:await response.json(),calls}
}
for(const stage of readinessFailureStages)test('sanitized readiness stage '+stage,async()=>{
 const {response,value,calls}=await attempt(stage);assert.equal(response.status,503);assert.equal(value.failure_stage,stage);assert.doesNotMatch(JSON.stringify(value),/RAW_PRIVATE|SYNTHETIC_PRIVATE|postgres:\/\/|password|host|token/i);assert.ok(calls.filter(v=>v==='ROLLBACK').length<=1);assert.ok(calls.filter(v=>v==='end').length<=1)
 if(['rollback','disconnect'].includes(stage))assert.equal(value.cleanup,'unconfirmed')
})
test('cleanup failure overrides identity failure and cannot yield success',async()=>{const {value}=await attempt('identity',{assertion:true,cleanupFailure:true});assert.equal(value.failure_stage,'rollback');assert.equal(value.cleanup,'unconfirmed');assert.equal(value.code,'EDGE_READINESS_UNCONFIRMED')})
for(const mode of ['query','result_shape','contract'])test('capability sub-stage '+mode+' is fixed and sanitized',async()=>{
 const {value,calls}=await attempt('capability',{capabilityMode:mode});assert.equal(value.failure_stage,'capability');assert.equal(value.capability_check,mode);assert.equal(value.cleanup,'complete');assert.doesNotMatch(JSON.stringify(value),/RAW_PRIVATE|SYNTHETIC_PRIVATE/);assert.equal(calls.filter(x=>x==='ROLLBACK').length,1);assert.equal(calls.filter(x=>x==='end').length,1);assert.ok(!calls.some(x=>x.startsWith('SET LOCAL ROLE')))
})
test('HTTP evidence retains only fixed diagnostic enums and drops raw provider material',async()=>{
 const raw={code:'EDGE_READINESS_UNCONFIRMED',business_dispatch:'not_reached',read_only:true,failure_stage:'capability',capability_check:'query',cleanup:'complete',error:'SYNTHETIC_PRIVATE_PASSWORD_VALUE',host:'sensitive'}
 const result=await checkHttpOnce('authenticated_readiness',{token,env:{},record:async()=>{},request:async()=>Response.json(raw,{status:503})});assert.equal(result.failure_stage,'capability');assert.equal(result.capability_check,'query');assert.equal(result.cleanup,'complete');assert.doesNotMatch(JSON.stringify(result),/SYNTHETIC_PRIVATE|sensitive/)
 const rejected=await checkHttpOnce('authenticated_readiness',{token,env:{},record:async()=>{},request:async()=>Response.json({...raw,failure_stage:'SYNTHETIC_PRIVATE_PASSWORD_VALUE',capability_check:'SYNTHETIC_PRIVATE_PASSWORD_VALUE',cleanup:'raw error'},{status:503})});assert.equal(rejected.failure_stage,undefined);assert.equal(rejected.cleanup,undefined);assert.equal(rejected.capability_check,undefined)
})
