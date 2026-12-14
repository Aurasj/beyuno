// Pure response validation only: no API client, mutations, credentials or retry.
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const id=v=>typeof v==='string'&&/^[a-f0-9]{24}$/.test(v)
const siteId='00000000-0000-4000-8000-000000000017'
const knownStates=new Set(['uploading','ready','error','canceled','cancelled'])
export function assertUnpublishedDeploy(deploy,site,expected,{states=['uploading','ready']}={}){
 try{
  if(!object(deploy)||!object(site)||!object(expected)||expected.siteId!==siteId||expected.siteName!=='beyuno'||!id(expected.productionId)||!Array.isArray(states)||states.length===0||states.some(v=>!knownStates.has(v)))throw Error()
  if(site.id!==expected.siteId||site.name!==expected.siteName||site.published_deploy?.id!==expected.productionId
   ||!id(deploy.id)||(expected.deployId!==undefined&&deploy.id!==expected.deployId)||deploy.site_id!==expected.siteId
   ||deploy.id===expected.productionId||deploy.context!=='deploy-preview'
   ||!Object.hasOwn(deploy,'published_at')||deploy.published_at!==null||!states.includes(deploy.state)
   ||(Object.hasOwn(deploy,'draft')&&deploy.draft!==true))throw Error()
  return {id:deploy.id,site_id:deploy.site_id,state:deploy.state,unpublished:true,production_unchanged:true}
 }catch{throw Error('CANARY_DRAFT_IDENTITY_REJECTED')}
}
export function assertCancellationConfirmed(status,deploy,site,expected){
 try{
  if(status!==200&&status!==201)throw Error()
  const result=assertUnpublishedDeploy(deploy,site,expected,{states:['error','canceled','cancelled']})
  if(deploy.state==='error'&&(typeof deploy.error_message!=='string'||!/cancel/i.test(deploy.error_message)))throw Error()
  return {...result,cancellation_confirmed:true}
 }catch{throw Error('CANARY_CANCELLATION_NOT_CONFIRMED')}
}

// Acceptance only, never an authorization to deploy. A submitted request's flags
// are not effective policy readback. Unknown evidence cannot become a pass.
export function assessCanaryIsolation(evidence){
 const e=evidence&&typeof evidence==='object'?evidence:{}
 const checks={
  CANARY_RUNTIME:e.markerReceived===true&&typeof e.runtime==='string'&&/^v24\.\d+\.\d+$/.test(e.runtime),
  CANARY_POLICY_READBACK:e.policyEvidenceSource==='supported_api_readback',
  CANARY_EFFECTIVE_SCOPE:Array.isArray(e.effectiveScopes)&&e.effectiveScopes.length===1&&e.effectiveScopes[0]==='functions',
  CANARY_SECRET_MASKING:e.isSecret===true&&e.maskedReadback===true,
  CANARY_ARTIFACT_ABSENCE:e.publicAndBuildMarkerAbsent===true,
  CANARY_METADATA_ABSENCE:e.apiPlaintextAbsent===true,
  CANARY_DEPLOY_ISOLATION:e.siteAndTeamUnchanged===true&&e.productionUnchanged===true,
  CANARY_CLEANUP:e.deleted===true,
 }
 const blocked=Object.entries(checks).filter(([,ok])=>!ok).map(([code])=>code)
 return {code:blocked.length?'CANARY_ISOLATION_NOT_PROVEN':'CANARY_ISOLATION_VERIFIED',credential_deployment:'requires_separate_approval',blocked}
}
