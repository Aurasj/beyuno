// Local source-only packaging. No provider API, CLI, secret read or deployment.
import {readFile,writeFile,mkdir,lstat} from 'node:fs/promises'
import {join,resolve,dirname} from 'node:path'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {buildEdgeCandidate,edgeKinds} from './build.mjs'
import {edgeSecretContract} from './secrets.mjs'
import * as push from '../push/restricted-candidate.mjs'
import * as email from '../email/fence-candidate.mjs'
const hash=b=>createHash('sha256').update(b).digest('hex')
export async function prepareRealBackend(output){
 const root=resolve(output)
 try{await lstat(root);throw Error('REAL_OUTPUT_EXISTS')}catch(e){if(e.code!=='ENOENT')throw e}
 await mkdir(root,{recursive:true,mode:0o700})
 const hashes={},put=async(p,b)=>{await mkdir(dirname(join(root,p)),{recursive:true});await writeFile(join(root,p),b,{mode:0o600});hashes[p]=hash(b)}
 const candidates=[]
 for(const mode of ['disabled','readiness']){
  const c=await buildEdgeCandidate(join(root,mode),{mode,includeEmail:true});candidates.push({mode,manifestSha256:c.manifestSha256})
  const m=JSON.parse(await readFile(join(c.root,'manifest.json')))
  // Only deployment-ready file payloads, never runtime secrets. Six entries are
  // prepared; owner must approve the exact subset, never deploy the whole tree.
  for(const kind of [...edgeKinds,'email']){
   const name='beyuno-'+kind,base='supabase/functions/'
   const paths=Object.keys(m.hashes).filter(p=>p.startsWith(base)&&(p.startsWith(base+'_shared/')||p.startsWith(base+name+'/')||p===base+'deno.lock'))
   const files=await Promise.all(paths.map(async p=>({name:p.slice(base.length),content:await readFile(join(c.root,p),'utf8')})))
   await put('requests/'+mode+'/'+name+'.json',JSON.stringify({project_id:'exampleprojectrefabc',name,entrypoint_path:name+'/index.ts',verify_jwt:false,files})+'\n')
  }
  hashes[mode+'/manifest.json']=hash(await readFile(join(c.root,'manifest.json')))
 }
 const migrations=[]
 for(const [number,pin]of [[57,push],[58,email]]){
  const path='supabase/pending-migrations/'+pin.filename,bytes=await readFile(path)
  if(hash(bytes)!==pin.sha256)throw Error('REAL_MIGRATION_SOURCE_CHANGED')
  migrations.push({number,path,sha256:pin.sha256,installation:'reported_in_baseline58_verify_fresh'})
 }
 const contract=edgeSecretContract()
 await put('secret-contract.json',JSON.stringify(contract,null,2)+'\n')
 await put('dependencies.json',JSON.stringify({migrations,existingLogins:['beyuno_matching_login','beyuno_photo_login','beyuno_ingress_cleanup_login'],
  separatelyProvisionedLogins:[['beyuno_push_login','push_delivery_backend',57],['beyuno_privacy_login','account_privacy_backend',56],['beyuno_safety_email_login','safety_email_backend',58]].map(([login,capability,minimumLedger])=>({login,capability,minimumLedger,attributes:['LOGIN','NOINHERIT','NOSUPERUSER','NOCREATEDB','NOCREATEROLE','NOREPLICATION','NOBYPASSRLS'],membership:{admin:false,inherit:false,set:true},metadataOnly:['USAGE supabase_migrations','SELECT supabase_migrations.schema_migrations'],applicationTables:'none',directPrivateExecute:'none',password:'unique_owner_generated_scram_not_in_bundle'})),
  pooler:{host:'aws-1-eu-central-1.pooler.supabase.com',port:5432,mode:'session',database:'postgres',userFormat:'physical_login.exampleprojectrefabc',tls:'pinned_ca_hostname_sni_scram_and_database_hop_required'},
  publication:'exact63_current_deployment_owner_date_cohort_permit_from59_consent60_retention61_erasure62_managed_photos63_and_runtime_flags',photos:'processing_and_erasure_blocked'},null,2)+'\n')
 await put('operations.json',JSON.stringify({authorization:'separate_owner_approval_required_before_any_hosted_mutation',project:'exampleprojectrefabc',
  site:'00000000-0000-4000-8000-000000000017',productionDeploy:'000000000000000000000001',
  initialDeployment:{functions:edgeKinds.map(k=>'beyuno-'+k),payloadDirectory:'requests/disabled',requiresSecrets:false,verifyJwt:false,handlerAuthentication:'compiled_disabled_before_credentials',checks:edgeKinds.map(k=>({name:'beyuno-'+k,health:{method:'GET',path:'/functions/v1/beyuno-'+k+'/health',status:200,code:'EDGE_HANDLER_READY'},dispatch:{method:'POST',path:'/functions/v1/beyuno-'+k,body:'{}',status:503,code:'EDGE_DISABLED'}}))},
  secondStage:{requiresNewApproval:true,mode:'readiness',businessDispatch:'compiled_disabled',components:['matching','gallery','cleanup'],secretBoundary:'project_wide_trust_requires_owner_approval',endpoint:'POST /functions/v1/beyuno-COMPONENT/readiness',authentication:'component_nonce_64hex_max_30min_no_browser_Origin',sql:'repeatable_read_read_only_metadata_then_rollback',marker:'EDGE_CONNECTION_READONLY_VERIFIED',retry:false},
  email:'sixth_handler_prepared_not_in_initial_five_requires_58_and_sender_approval',secretsChanged:0,scheduledJobs:0,sqlMutations:0,automaticRetry:false,
  rollback:'delete_only_new_real_function_names_after_owner_approval_keep_smoke_functions_production_and_receipts_remove_only_new_secrets_if_unused_no_schema_rollback'},null,2)+'\n')
 await put('source-inputs.json',JSON.stringify({'scripts/supabase-edge/prepare-real.mjs':hash(await readFile('scripts/supabase-edge/prepare-real.mjs'))},null,2)+'\n')
 const bytes=JSON.stringify({project:'exampleprojectrefabc',activation:'compiled_disabled',candidates,hashes},null,2)+'\n'
 await writeFile(join(root,'manifest.json'),bytes,{mode:0o600})
 return {root,manifestSha256:hash(bytes),hostedOperations:'not_executed',functions:edgeKinds.map(k=>'beyuno-'+k),optional:'beyuno-email'}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(process.argv.length!==3)throw Error('REAL_PRIVATE_OUTPUT_REQUIRED')
 prepareRealBackend(process.argv[2]).then(r=>console.log(JSON.stringify(r))).catch(()=>{console.error('REAL_LOCAL_PREPARATION_FAILED');process.exitCode=1})
}
