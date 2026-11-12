// Pure review helper. No Cloud calls, secrets, deployment, version override or
// activation. Dashboard secret changes can increment ALL function versions while
// leaving code unchanged; version numbers alone are not source/auth verification.
import accepted from '../../deployment/supabase-edge/accepted-disabled-functions.json' with {type:'json'}
export function matchingDeploymentPlan(snapshot,{now=Date.now,baseline=accepted}={}){
 const at=now()
 if(snapshot?.project!==baseline.project||!Number.isSafeInteger(snapshot.observedAt)||snapshot.observedAt>at||at-snapshot.observedAt>60000||!Array.isArray(snapshot.functions)||snapshot.functions.length!==baseline.functions.length)throw Error('EDGE_DEPLOYMENT_SNAPSHOT_REJECTED')
 const seen=new Set()
 for(const old of baseline.functions){
  const matches=snapshot.functions.filter(f=>f.name===old.name),f=matches[0]
  if(matches.length!==1||seen.has(old.name)||f.id!==old.id||f.status!=='ACTIVE'||f.verify_jwt!==old.verify_jwt||f.ezbr_sha256!==old.artifact_sha256||!Number.isSafeInteger(f.version)||f.version<old.version)throw Error('EDGE_DEPLOYED_SOURCE_OR_IDENTITY_CHANGED')
  seen.add(old.name)
 }
 const f=snapshot.functions.find(f=>f.name==='beyuno-matching')
 return {project:baseline.project,function:f.name,id:f.id,currentVersion:f.version,expectedNextVersion:f.version+1,
  source:'accepted_disabled_artifact_unchanged',versionRefreshes:'accepted_only_with_same_id_artifact_and_jwt_contract',
  requiresOwnerAuthorization:true,secretNames:'must_be_verified_separately',businessActivation:'not_authorized',
  afterSecretEntry:'take_another_fresh_snapshot_before_dispatch',afterRestore:'check_disabled_source_before_and_after_secret_removal_not_stale_version_counters'}
}
