// Pure mocked verification. Never connect to Docker/Auth or invoke acceptance.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {runInNewContext} from 'node:vm'
import ts from 'typescript'
import {createAcceptanceDiagnostics,fingerprintDifference,markEqualityFailure,markAcceptanceFailure} from '../scripts/acceptance-diagnostics.mjs'
import * as diagnosticsModule from '../scripts/acceptance-diagnostics.mjs'

const fp=hash=>({count:6,hash})
const cohort=()=>({auth_full:fp('full'),auth_stable:fp('stable'),auth_activity:fp('activity'),profiles:fp('profiles')})
const global=()=>({users:fp('full'),auth_identity:fp('stable'),profiles:fp('profiles'),history:{heads:fp('heads'),versions:fp('versions'),epoch:fp('epoch'),blocks:fp('blocks')}})
const secret='DO_NOT_PRINT_password_token_email_profile_SQL_uuid'
const recorder=()=>{const emitted=[];return {emitted,diagnostics:createAcceptanceDiagnostics(value=>emitted.push(value))}}
function assertion(before,after){try{assert.deepEqual(after,before)}catch(error){return error}throw Error('expected_strict_assertion')}

test('equal fingerprints produce no invented differences or Auth activity',()=>{
 const value=cohort();assert.deepEqual(fingerprintDifference(value,structuredClone(value),'protected_cohort'),{check:'protected_cohort',equal:true,different_groups:[],auth_difference:'unchanged'})
 assert.equal(recorder().diagnostics.report().protected_account_equality_failed,null)
})
test('timestamp-only changes still fail strict equality and disclose only fixed group labels',()=>{
 const before=cohort(),after=cohort();after.auth_full=fp(secret);after.auth_activity=fp(secret)
 const original=assertion(before,after),marked=markEqualityFailure(original,before,after,'protected_cohort')
 assert.equal(marked,original);assert.equal(marked.code,'ERR_ASSERTION')
 const {diagnostics,emitted}=recorder();diagnostics.capture(marked)
 const report=diagnostics.report();assert.equal(report.protected_account_equality_failed,true)
 assert.deepEqual(report.failures[0].comparison.different_groups,['auth_full','auth_activity'])
 assert.equal(report.failures[0].comparison.auth_difference,'activity_timestamps_only')
 assert.doesNotMatch(JSON.stringify(emitted),new RegExp(secret))
})
test('stable Auth changes take precedence over an activity-only interpretation',()=>{
 const before=cohort(),after=cohort();after.auth_stable=fp('changed');after.auth_full=fp('changed')
 assert.equal(fingerprintDifference(before,after,'protected_cohort').auth_difference,'stable_fields_changed')
 after.auth_stable.count=5;assert.equal(fingerprintDifference(before,after,'protected_cohort').auth_difference,'stable_fields_changed')
})
test('global hashes distinguish activity and stable fields; missing evidence remains unknown',()=>{
 const before=global(),after=global();after.users=fp('changed')
 assert.equal(fingerprintDifference(before,after,'global_protected').auth_difference,'activity_timestamps_only')
 after.auth_identity=fp('changed');assert.equal(fingerprintDifference(before,after,'global_protected').auth_difference,'stable_fields_changed')
 delete after.auth_identity;assert.equal(fingerprintDifference(before,after,'global_protected').auth_difference,'unknown')
})
test('unknown keys, nested values, error text, stacks and fake diagnostic properties never reach output',()=>{
 const before=global(),after=global();after[secret]={hash:secret};after.history.heads=fp(secret)
 const error=markEqualityFailure(new Error(secret),before,after,'global_protected');error.stage=secret;error.category=secret;error.stack=secret
 const {diagnostics,emitted}=recorder();diagnostics.capture(error)
 const comparison=diagnostics.report().failures[0].comparison
 assert.deepEqual(comparison.different_groups,['history.heads','other_fingerprint_groups'])
 assert.doesNotMatch(JSON.stringify(emitted),new RegExp(secret))
})
test('every failure stage is fixed; unsupported stage/category input is sanitized',()=>{
 const {diagnostics}=recorder()
 for(const stage of ['setup','browser','ui_assertions','preservation','cleanup','shutdown'])diagnostics.capture(markAcceptanceFailure(new Error(secret),stage,'operation_failed'))
 diagnostics.capture(markAcceptanceFailure(new Error(secret),secret,secret))
 assert.deepEqual(diagnostics.report().failures.map(f=>f.stage),['setup','browser','ui_assertions','preservation','cleanup','shutdown','setup'])
 assert.doesNotMatch(JSON.stringify(diagnostics.report()),new RegExp(secret))
})
test('nested wrappers preserve the original assertion and diagnostic category internally',()=>{
 const before=global(),after=global();after.users=fp('changed');const original=assertion(before,after)
 const marked=markEqualityFailure(original,before,after,'global_protected'),wrapped=new Error('generic wrapper',{cause:marked})
 assert.equal(markAcceptanceFailure(wrapped,'cleanup','fixture_postcondition_failed'),wrapped)
 const {diagnostics}=recorder();diagnostics.capture(wrapped)
 assert.equal(wrapped.cause,original);assert.equal(diagnostics.report().failures[0].stage,'preservation')
 assert.equal(diagnostics.report().failures[0].category,'protected_account_equality_failed')
})
test('UI, multiple shutdown failures and subsequent cleanup failure all remain available immediately',async()=>{
 const {diagnostics,emitted}=recorder();diagnostics.stage('ui_assertions');diagnostics.capture(assertion(1,2))
 const browserError=new Error(secret)
 const tasks=await Promise.allSettled([
  diagnostics.run('shutdown','browser_shutdown_failed',()=>{throw browserError}),
  diagnostics.run('shutdown','server_shutdown_failed',()=>{throw new Error(secret)}),
  diagnostics.run('shutdown','synthetic_signout_failed',async()=>undefined),
 ])
 assert.equal(tasks[0].reason,browserError);assert.equal(emitted.length,3)
 const cleanupError=markAcceptanceFailure(new Error(secret),'cleanup','fixture_cleanup_failed')
 diagnostics.capture(cleanupError);diagnostics.capture(new Error('outer',{cause:cleanupError}))
 assert.equal(emitted.length,4);assert.deepEqual(diagnostics.report().failures.map(f=>f.category),['assertion_failed','browser_shutdown_failed','server_shutdown_failed','fixture_cleanup_failed'])
 assert.doesNotMatch(JSON.stringify(diagnostics.report()),new RegExp(secret))
})
test('plain timeouts and non-Error throws remain sanitized, with original throw retained as cause',async()=>{
 const {diagnostics}=recorder();const timeout=new Error(secret);timeout.name='TimeoutError';diagnostics.capture(timeout,'browser')
 await assert.rejects(diagnostics.run('shutdown','synthetic_signout_failed',()=>{throw secret}),error=>error.cause===secret)
 assert.equal(diagnostics.report().failures[0].category,'timeout');assert.doesNotMatch(JSON.stringify(diagnostics.report()),new RegExp(secret))
})

async function mocked(path,dependencies){
 let source=await readFile(new URL(path,import.meta.url),'utf8')
 source=source.split('\nif(process.argv[1]')[0].replaceAll('import.meta.url',JSON.stringify(new URL(path,import.meta.url).href))
 const {outputText}=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2023}}),module={exports:{}}
 runInNewContext(outputText,{exports:module.exports,Error,JSON,require:name=>{
  if(name==='node:assert/strict')return assert
  if(name==='./acceptance-diagnostics.mjs')return diagnosticsModule
  if(Object.hasOwn(dependencies,name))return dependencies[name]
  // All unused dependencies are inert; operational dependencies must be mocked.
  return new Proxy({}, {get(){return()=>{throw Error('unexpected_dependency_use')}}})
 }})
 return module.exports
}
async function fixture({changed=false,cleanupError,postError,readError}={}){
 const {diagnostics,emitted}=recorder(),before=cohort(),after=cohort(),events=[]
 if(changed){after.auth_full=fp('changed');after.auth_activity=fp('changed')}
 const run={ids:['synthetic-placeholder'],cohort:before,before:global(),f:{round:'synthetic-placeholder'},match:{conversation:'synthetic-placeholder'},diagnostics}
 const api=await mocked('../scripts/chat-local-fixture.mjs',{
  './matching-synthetic-publication-fixtures.mjs':{
   q:()=>"'mock'",owner:async()=>JSON.stringify(after),cleanupPublicationFixture:async()=>{events.push('cleanup');if(cleanupError)throw cleanupError},
   protectedData:async()=>{events.push('post-read');if(readError)throw readError;return global()},
  },
  './messaging-acceptance.mjs':{assertMessagingClean:async()=>{events.push('post-assert');if(postError)throw postError}},
 })
 return {api,run,diagnostics,emitted,events}
}
test('actual fixture finalization stays strict on Auth timestamps and still performs cleanup',async()=>{
 const f=await fixture({changed:true});await assert.rejects(f.api.finishFixture(f.run),error=>error.cause?.code==='ERR_ASSERTION')
 assert.deepEqual(f.events,['cleanup','post-read','post-assert']);assert.equal(f.diagnostics.report().protected_account_equality_failed,true)
})
test('successful fixture finalization preserves the existing result and cleanup sequence',async()=>{
 const f=await fixture(),result=await f.api.finishFixture(f.run)
 assert.equal(result.synthetic_cleanup,true);assert.equal(result.protected_full_rows_unchanged,true);assert.equal(result.production_release_enabled,false)
 assert.deepEqual(f.events,['cleanup','post-read','post-assert']);assert.equal(f.diagnostics.report().protected_account_equality_failed,false);assert.deepEqual(f.emitted,[])
})
test('preservation evidence survives an actual fixture cleanup rejection',async()=>{
 const original=new Error(secret),f=await fixture({changed:true,cleanupError:original})
 await assert.rejects(f.api.finishFixture(f.run),error=>{f.diagnostics.capture(error);return error===original})
 assert.deepEqual(f.events,['cleanup']);assert.deepEqual(f.diagnostics.report().failures.map(v=>v.stage),['preservation','cleanup'])
 assert.doesNotMatch(JSON.stringify(f.emitted),new RegExp(secret))
})
test('post-cleanup equality wrapper retains the precise global assertion and group differences',async()=>{
 const before=global(),after=global();after.users=fp('changed')
 const original=markEqualityFailure(assertion(before,after),before,after,'global_protected'),f=await fixture({postError:original})
 await assert.rejects(f.api.finishFixture(f.run),error=>{f.diagnostics.capture(error);return error.cause===original})
 assert.equal(f.diagnostics.report().failures[0].comparison.check,'global_protected')
 assert.equal(f.diagnostics.report().failures[0].stage,'preservation')
})
test('post-cleanup read and messaging postcondition failures identify distinct categories',async()=>{
 for(const [options,category]of [[{readError:new Error(secret)},'fingerprint_read_failed'],[{postError:new Error(secret)},'fixture_postcondition_failed']]){
  const f=await fixture(options);await assert.rejects(f.api.finishFixture(f.run),error=>{f.diagnostics.capture(error);return true})
  assert.equal(f.diagnostics.report().failures[0].category,category);assert.equal(f.events[0],'cleanup')
 }
})
test('actual global cleanup assertion remains strict and separates residual-fixture failure',async()=>{
 const before=global(),after=global();after.users=fp('changed');let remaining='0',current=after
 const api=await mocked('../scripts/matching-synthetic-publication-fixtures.mjs',{
  './research/matching-publication-experiments.mjs':{fingerprints:async()=>structuredClone(current)},
  './matching-precomputation-fixtures.mjs':{owner:async sql=>sql.includes('jsonb_object_agg')?JSON.stringify(current.history):remaining},
 })
 await assert.rejects(api.assertClean(before),error=>{const f=recorder();f.diagnostics.capture(error);return f.diagnostics.report().failures[0].category==='protected_account_equality_failed'})
 current=before;remaining='1'
 await assert.rejects(api.assertClean(before),error=>{const f=recorder();f.diagnostics.capture(error);return f.diagnostics.report().failures[0].category==='fixture_postcondition_failed'})
 remaining='0';await api.assertClean(before)
})
