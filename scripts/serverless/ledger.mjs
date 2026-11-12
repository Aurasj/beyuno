import historical from '../photo-ingress/ledger.json' with {type:'json'}
import {version,filename,sha256} from '../photo-ingress/candidate.mjs'
import * as pushRole from '../push/restricted-candidate.mjs'
import * as emailFence from '../email/fence-candidate.mjs'
import * as matchingRelease from '../matching-release/candidate.mjs'
import managedCandidate from '../managed-photo/candidate.json' with {type:'json'}
import privacyCandidates from '../privacy-release/candidates.json' with {type:'json'}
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
export function approvedBackendLedgers(){return [...serverlessLedgers(),...privacyReleaseLedgers(),[...privacyReleaseLedgers().at(-1),[managedCandidate.version,managedCandidate.name,managedCandidate.sha256]]]}
export const currentDeploymentLedger=63
export async function checkLedger(query,{requirePrivacy=false}={}){
  const {rows}=await query("select version,name,case when cardinality(statements)=1 and array_lower(statements,1)=1 then encode(sha256(convert_to(statements[1],'UTF8')),'hex') end as hash from supabase_migrations.schema_migrations order by version")
  const prefixes=approvedBackendLedgers()
  const matched=prefixes.find(expected=>JSON.stringify(rows.map((r,i)=>[r.version,r.name,expected[i]?.[2]?r.hash:null]))===JSON.stringify(expected))
  if(!matched||requirePrivacy&&![62,63].includes(matched.length))throw Error('SERVERLESS_LEDGER_REJECTED')
  return matched.length
}
