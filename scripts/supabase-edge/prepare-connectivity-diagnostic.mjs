// Local artifact preparation only. No Cloud/CLI/credentials/controls access.
import {readFile,writeFile,mkdir,lstat} from 'node:fs/promises'
import {resolve,join,dirname} from 'node:path'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
export const parentPin='4ba87591421f152c2ed966bbcea04878bf22bc11fa5938ac3cab7f90193d09d0'
const parent='.local/beta-readiness/matching-connectivity-current-reviewed-20261110'
const session='/home/developer/.beyuno-credentials/matching-edge-readiness-diagnostic-20261111.json'
const hash=b=>createHash('sha256').update(b).digest('hex')
export async function prepareConnectivityDiagnostic(output){
 const root=resolve(output),raw=await readFile(join(parent,'manifest.json'))
 if(hash(raw)!==parentPin)throw Error('MATCHING_PARENT_MANIFEST_REJECTED')
 const original=JSON.parse(raw),files=new Map()
 for(const [p,h]of Object.entries(original.files)){
  if(!/^(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+$/.test(p)||p.split('/').includes('..'))throw Error('MATCHING_PARENT_PATH_REJECTED')
  const b=await readFile(join(parent,p));if(hash(b)!==h)throw Error('MATCHING_PARENT_SOURCE_REJECTED');files.set(p,b)
 }
 try{await lstat(root);throw Error('MATCHING_OUTPUT_EXISTS')}catch(e){if(e.code!=='ENOENT')throw e}
 const oldSession='/home/developer/.beyuno-credentials/matching-edge-readiness-current-20261110.json'
 const probe=files.get('owner-probe.mjs').toString()
 if(probe.split(oldSession).length!==2)throw Error('MATCHING_PARENT_SESSION_REJECTED')
 files.set('owner-probe.mjs',probe.replace(oldSession,session))
 for(const name of ['connectivity-http.mjs','matching-session-check.mjs'])files.set(name,await readFile('scripts/supabase-edge/'+name))
 const operations=JSON.parse(files.get('operations.json'))
 operations.sessionFile=session;operations.authorizedHttpProbes=1
 operations.httpChecks={runner:'matching-session-check.mjs',deadlineMs:20000,responseLimitBytes:16384,automaticRetries:0,authenticationGate:'one_exact_403_required_before_authenticated_probe',receipts:'exclusive_before_each_request_preserved_on_failure',authPrerequisites:['health','unauthenticated_readiness','disabled_dispatch']}
 operations.failurePolicy='stop_no_retry_then_explicitly_authorized_restoration_only_after_confirmed_matching_identity_and_source'
 files.set('operations.json',JSON.stringify(operations,null,2)+'\n')
 files.set('incident-evidence.json',JSON.stringify({kind:'sanitized_local_transcript_evidence',date:'2026-11-11',requestBatchStartedAt:'2026-11-11T11:23:09.575Z',uncertainReportedAt:'2026-11-11T11:23:21.110Z',health:{http:200,code:'EDGE_HANDLER_READY'},unauthenticatedReadiness:{result:'HTTP_CHECK_UNCERTAIN',deadlineMs:10000,recordedHttpStatus:null,recordedExceptionKind:null,recordedRequestId:null},authenticatedProbe:'not_attempted',confirmedDefect:'client_catch_discarded_error_stage_and_http_metadata',timeoutHypothesis:'consistent_with_timing_not_proven',handlerBug:'not_demonstrated',cloudEvidenceCollectedThisPreparation:false},null,2)+'\n')
 files.set('README.md',await readFile('docs/beyuno-matching-connectivity-diagnostic.md'))
 const inputs=JSON.parse(files.get('source-inputs.json'))
 for(const p of ['scripts/supabase-edge/connectivity-http.mjs','scripts/supabase-edge/matching-session-check.mjs','scripts/supabase-edge/prepare-connectivity-diagnostic.mjs','docs/beyuno-matching-connectivity-diagnostic.md','tests/matching-connectivity-diagnostic.test.mjs'])inputs[p]=hash(await readFile(p))
 files.set('source-inputs.json',JSON.stringify(inputs,null,2)+'\n')
 const pins={};await mkdir(root,{recursive:true,mode:0o700})
 for(const [p,b]of files){await mkdir(dirname(join(root,p)),{recursive:true,mode:0o700});await writeFile(join(root,p),b,{flag:'wx',mode:0o600});pins[p]=hash(b)}
 const manifest=JSON.stringify({...original,kind:'beyuno-matching-connectivity-diagnostic-v3',parentManifest:parentPin,files:pins},null,2)+'\n'
 await writeFile(join(root,'manifest.json'),manifest,{flag:'wx',mode:0o600})
 return {root,manifestSha256:hash(manifest),hostedOperations:'not_executed',controlsGenerated:false,credentialsIncluded:false,deployedPayloads:'byte_for_byte_unchanged'}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{if(process.argv.length!==3)throw Error();console.log(JSON.stringify(await prepareConnectivityDiagnostic(process.argv[2])))}catch{console.log('MATCHING_DIAGNOSTIC_PREPARATION_REJECTED');process.exitCode=1}
}
