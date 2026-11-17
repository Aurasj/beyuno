import historical from '../photo-ingress/ledger.json' with {type:'json'}
import {version,filename,sha256} from '../photo-ingress/candidate.mjs'
import * as pushRole from '../push/restricted-candidate.mjs'
import * as emailFence from '../email/fence-candidate.mjs'
import * as matchingRelease from '../matching-release/candidate.mjs'
import managedCandidate from '../managed-photo/candidate.json' with {type:'json'}
import publicRegistrationCandidate from '../open-beta/candidate.json' with {type:'json'}
import admissionCandidate from '../open-beta/admission-candidate.json' with {type:'json'}
import privacyCandidates from '../privacy-release/candidates.json' with {type:'json'}
import privacyQueueCandidate from '../privacy-release/queue-candidate.json' with {type:'json'}
const safetyShutdown=['20261116215744','open_beta_disable_reports_appeals','8f2f9af4f3600f0badbe876c44958fdd3c8b6992ba25104037c42d5148865b01']
const ownerBootstrap=['20261117131650','one_time_owner_bootstrap','bb5cf1b681814bf0d3191f69e9c1bab6ee95166ca59092f53a3c846fcf33c253']
const matchingEdgeRuntime=['20261117161658','matching_edge_runtime','d5e4afafe4910a8e566b5694873dc715785dfd18e40b427c7a0a976336b78f31']
export function serverlessLedgers(){
  const current=[...historical,[version,filename.slice(15,-4),sha256]]
  const patched=[...current,[pushRole.version,pushRole.filename.slice(15,-4),pushRole.sha256]]
  const emailed=[...patched,[emailFence.version,emailFence.filename.slice(15,-4),emailFence.sha256]]
  return [current,patched,emailed,[...emailed,[matchingRelease.version,matchingRelease.filename.slice(15,-4),matchingRelease.sha256]]]
}
export function privacyReleaseLedgers(){
 const base=serverlessLedgers().at(-1),row=kind=>{const p=privacyCandidates.pins[kind];return [p.version,p.name,p.sha256]}
 const consent=[...base,row('consent')],retention=[...consent,row('retention')];return [consent,retention,[...retention,row('erasure')]]
}
export function approvedBackendLedgers(){
 const managed=[...privacyReleaseLedgers().at(-1),[managedCandidate.version,managedCandidate.name,managedCandidate.sha256]]
 const openBeta=[...managed,[publicRegistrationCandidate.version,publicRegistrationCandidate.name,publicRegistrationCandidate.sha256]]
 const admitted=[...openBeta,...admissionCandidate.migrations.slice(0,1).map(m=>[m.version,m.name,m.sha256])]
 const preferenceQualified=[...admitted,...admissionCandidate.migrations.slice(1).map(m=>[m.version,m.name,m.sha256])]
 const queue=[...preferenceQualified,[privacyQueueCandidate.version,privacyQueueCandidate.name,privacyQueueCandidate.sha256]]
 const reportsDisabled=[...queue,safetyShutdown]
 const ownerBootstrapped=[...reportsDisabled,ownerBootstrap]
 const matchingRuntime=[...ownerBootstrapped,matchingEdgeRuntime]
 return [...serverlessLedgers(),...privacyReleaseLedgers(),managed,openBeta,admitted,preferenceQualified,queue,reportsDisabled,ownerBootstrapped,matchingRuntime]
}
// New packages require68; frozen earlier deployments retain their exact guards.
export const currentDeploymentLedger=70
export async function checkLedger(query,{requirePrivacy=false}={}){
  const {rows}=await query("select version,name,case when cardinality(statements)=1 and array_lower(statements,1)=1 then encode(sha256(convert_to(statements[1],'UTF8')),'hex') end as hash from supabase_migrations.schema_migrations order by version")
  const prefixes=approvedBackendLedgers()
  const matched=prefixes.find(expected=>JSON.stringify(rows.map((r,i)=>[r.version,r.name,expected[i]?.[2]?r.hash:null]))===JSON.stringify(expected))
  if(!matched||requirePrivacy&&![62,63,64,65,66,67,68,69,70].includes(matched.length))throw Error('SERVERLESS_LEDGER_REJECTED')
  return matched.length
}
