// Local-only correction packaging. No provider API, CLI, SQL or credential read.
import {readFile,writeFile,mkdir,lstat} from 'node:fs/promises'
import {resolve,join,dirname} from 'node:path'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
const sha=b=>createHash('sha256').update(b).digest('hex')
const original=resolve('.local/beta-readiness/free-smoke-reviewed-20261110')
const originalHash='50f9d180c1c48d92fb190c64d328585040229ea8eb8f191763f4dee49a8993d0'
const project='exampleprojectrefabc'
const kinds=['matching','gallery','cleanup','push','privacy']
export async function prepareOriginFix(output){
 const bytes=await readFile(join(original,'manifest.json'))
 if(sha(bytes)!==originalHash)throw Error('ORIGIN_FIX_ORIGINAL_MANIFEST_CHANGED')
 for(const [p,h]of Object.entries(JSON.parse(bytes).hashes))if(sha(await readFile(join(original,p)))!==h)throw Error('ORIGIN_FIX_ORIGINAL_ARTIFACT_CHANGED')
 const oldSmoke=await readFile(join(original,'supabase/functions/_shared/smoke.mjs'),'utf8')
 const smoke=await readFile('scripts/supabase-edge/smoke.mjs','utf8'),marker='export function createSolverSmoke('
 if(!oldSmoke.includes(marker)||oldSmoke.slice(oldSmoke.indexOf(marker))!==smoke.slice(smoke.indexOf(marker)))throw Error('ORIGIN_FIX_NETLIFY_SCOPE_CHANGED')
 const priorSources=JSON.parse(await readFile(join(original,'source-inputs.json')))
 for(const [p,h]of Object.entries(priorSources)){
  const content=p==='scripts/supabase-edge/smoke.mjs'?oldSmoke:await readFile(p)
  if(sha(content)!==h)throw Error('ORIGIN_FIX_PRIOR_SOURCE_CHANGED')
 }
 const root=resolve(output)
 try{await lstat(root);throw Error('ORIGIN_FIX_OUTPUT_EXISTS')}catch(e){if(e.code!=='ENOENT')throw e}
 await mkdir(root,{recursive:true,mode:0o700})
 const hashes={}
 const put=async(p,b)=>{await mkdir(dirname(join(root,p)),{recursive:true});await writeFile(join(root,p),b,{mode:0o600});hashes[p]=sha(b)}
 const operations=[]
 let config='project_id="beyuno-smoke-origin-fix-only"\n'
 for(const kind of kinds){
  const name='beyuno-smoke-'+kind
  const payload=JSON.parse(await readFile(join(original,'requests',name+'.json')))
  if(payload.project_id!==project||payload.name!==name||payload.verify_jwt!==false||payload.files.length!==5)throw Error('ORIGIN_FIX_PAYLOAD_SCOPE')
  for(const file of payload.files){
   if(file.name==='_shared/smoke.mjs')file.content=smoke
   await put('supabase/functions/'+file.name,file.content)
  }
  const path='requests/'+name+'.json';await put(path,JSON.stringify(payload)+'\n')
  operations.push({name,payload:path,authorization:kind==='matching'?'separate_matching_only_approval_required':'not_authorized_until_matching_passes_and_owner_approves',
   expectedExisting:kind==='matching'?{id:'00000000-0000-4000-8000-000000000008',version:1,status:'ACTIVE'}:'absent',
   expectedDeployed:kind==='matching'?{id:'00000000-0000-4000-8000-000000000008',version:2,status:'ACTIVE'}:{version:1,status:'ACTIVE'},
   checks:[{method:'GET',path:'/functions/v1/'+name+'/health',status:200,code:'FREE_EDGE_SMOKE_READY'},
    {method:'POST',path:'/functions/v1/'+name,body:'{}',status:503,code:'EDGE_DISABLED'}]})
  config+=`\n[functions.${name}]\nverify_jwt=false\n`
 }
 await put('supabase/config.toml',config)
 await put('checks/preservation.sql',await readFile('scripts/login-diagnostic/cloud-preflight.sql'))
 await put('operations.json',JSON.stringify({project,originalManifest:originalHash,activation:'hard_disabled',netlifyOperations:0,secretChanges:0,schemaChanges:0,schedules:0,
  automaticRetry:false,initialApprovalScope:['matching_redeploy_once','matching_health_get_once','matching_disabled_post_once','fresh_readonly_preservation'],
  preconditions:['project_identity_and_free_plan','ledger56_and_preservation','auth_closed_and_seals_disabled','original_matching_id_version1_active','other_four_names_absent','manifest_and_hashes'],
  operations},null,2)+'\n')
 const inputs=['scripts/supabase-edge/smoke.mjs','scripts/supabase-edge/prepare-origin-fix.mjs','scripts/login-diagnostic/cloud-preflight.sql']
 await put('source-inputs.json',JSON.stringify(Object.fromEntries(await Promise.all(inputs.map(async p=>[p,sha(await readFile(p))]))),null,2)+'\n')
 const manifest=JSON.stringify({project,originalManifest:originalHash,activation:'hard_disabled',netlifyIncluded:false,hashes},null,2)+'\n'
 await writeFile(join(root,'manifest.json'),manifest,{mode:0o600})
 return {root,manifestSha256:sha(manifest),functions:kinds.map(k=>'beyuno-smoke-'+k),hostedOperations:'not_executed'}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(process.argv.length!==3)throw Error('ORIGIN_FIX_PRIVATE_OUTPUT_REQUIRED')
 prepareOriginFix(process.argv[2]).then(r=>console.log(JSON.stringify(r))).catch(()=>{console.error('ORIGIN_FIX_PREPARATION_FAILED');process.exitCode=1})
}
