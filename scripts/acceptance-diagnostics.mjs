// Output is constructed only from fixed labels and booleans. Original errors,
// including assertion payloads and Playwright call logs, remain in memory only.
import {isDeepStrictEqual} from 'node:util'
const metadata=new WeakMap()
const stages=new Set(['setup','browser','ui_assertions','preservation','cleanup','shutdown'])
const checks=new Set(['protected_cohort','global_protected','post_cleanup_snapshot'])
const categories=new Set(['assertion_failed','timeout','operation_failed','protected_account_equality_failed','fingerprint_read_failed','fixture_cleanup_failed','fixture_postcondition_failed','browser_login_failed','browser_shutdown_failed','server_shutdown_failed','synthetic_signout_failed'])
const groups=['users','auth_identity','auth_full','auth_stable','auth_activity','profiles','preferences','legal','legal_documents','legal_acceptances','safety','participation','heads','versions','history.heads','history.versions','history.epoch','history.blocks']
const at=(value,path)=>path.split('.').reduce((v,key)=>v?.[key],value)
const fingerprint=v=>v&&Number.isInteger(v.count)&&typeof v.hash==='string'
export function fingerprintDifference(before,after,check){
 const different=groups.filter(key=>!isDeepStrictEqual(at(before,key),at(after,key)))
 const equal=isDeepStrictEqual(before,after)
 // Never echo an unknown key: it could contain an identifier or private value.
 const known=new Set(groups.map(key=>key.split('.')[0]))
 if(!equal&&(!different.length||[before,after].some(v=>v&&Object.keys(v).some(k=>!known.has(k)))))different.push('other_fingerprint_groups')
 const full=before?.auth_full!==undefined||after?.auth_full!==undefined?'auth_full':'users'
 const stable=full==='auth_full'?'auth_stable':'auth_identity'
 let auth='unknown'
 if(fingerprint(before?.[full])&&fingerprint(after?.[full])&&fingerprint(before?.[stable])&&fingerprint(after?.[stable])){
  auth=!isDeepStrictEqual(before[stable],after[stable])?'stable_fields_changed':!isDeepStrictEqual(before[full],after[full])?'activity_timestamps_only':'unchanged'
 }
 return {check:checks.has(check)?check:'global_protected',equal,different_groups:different,auth_difference:auth}
}
export function markAcceptanceFailure(error,stage,category,comparison){
 const result=error instanceof Error?error:new Error('acceptance_operation_failed',{cause:error})
 if(info(result))return result
 const safe={stage:stages.has(stage)?stage:'setup',category:categories.has(category)?category:'operation_failed'}
 // Comparisons must be generated here; callers cannot supply arbitrary output.
 if(comparisons.has(comparison))safe.comparison=comparison
 metadata.set(result,safe);return result
}
const comparisons=new WeakSet()
function safeComparison(before,after,check){const value=fingerprintDifference(before,after,check);Object.freeze(value.different_groups);Object.freeze(value);comparisons.add(value);return value}
// Use this at the actual strict assertion, without replacing that assertion.
export function markEqualityFailure(error,before,after,check){
 return markAcceptanceFailure(error,'preservation','protected_account_equality_failed',safeComparison(before,after,check))
}
function info(error){
 const seen=new Set();let current=error
 while(current&&typeof current==='object'&&!seen.has(current)){
  seen.add(current);if(metadata.has(current))return {source:current,...metadata.get(current)};current=current.cause
 }
 return null
}
export function createAcceptanceDiagnostics(emit=value=>console.error(JSON.stringify(value))){
 let stage='setup';const failures=[],equality=[],seen=new Set()
 function capture(error,fallback=stage,category){
  const tagged=info(error),source=tagged?.source??error
  if(!seen.has(source)){
   seen.add(source)
   const failure=tagged?{stage:tagged.stage,category:tagged.category,...(tagged.comparison?{comparison:tagged.comparison}:{})}:{stage:stages.has(fallback)?fallback:'setup',category:categories.has(category)?category:error?.code==='ERR_ASSERTION'?'assertion_failed':error?.name==='TimeoutError'?'timeout':'operation_failed'}
   failures.push(failure);if(failure.comparison)equality.push(failure.comparison)
   emit({acceptance_diagnostic:'failure',...failure})
  }
 }
 return {
  stage(value){stage=stages.has(value)?value:'setup'},
  capture,
  equality(before,after,check){equality.push(safeComparison(before,after,check))},
  async run(stage,category,work){try{return await work()}catch(error){const marked=markAcceptanceFailure(error,stage,category);capture(marked);throw marked}},
  report(){return {acceptance_diagnostic:'summary',failed:failures.length>0,failures:[...failures],protected_account_equality_failed:equality.length?equality.some(v=>!v.equal):null,equality_checks:[...equality]}},
 }
}
