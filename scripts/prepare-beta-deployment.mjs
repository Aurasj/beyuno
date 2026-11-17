// One current, disabled installation artifact. Local I/O and packaging only.
import {readFile,writeFile,mkdir,lstat,readdir,cp} from 'node:fs/promises'
import {join,resolve,relative} from 'node:path'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {zipFunctions} from '@netlify/zip-it-and-ship-it'
import {buildEdgeCandidate} from './supabase-edge/build.mjs'
import {buildPhotoCandidate} from './supabase-edge/build-photos.mjs'
import {approvedBackendLedgers} from './serverless/ledger.mjs'
import {edgeSecretContract} from './supabase-edge/secrets.mjs'
import {edgeSchedulePlan,prepareEdgeScheduleSql} from './supabase-edge/schedule.mjs'
import {checkReleaseFrontend} from './open-beta/release-frontend.mjs'
const sha=b=>createHash('sha256').update(b).digest('hex')
export function exactLedgerGuardSql(ledger){
 const quote=s=>"'"+s.replaceAll("'","''")+"'"
 const values=ledger.map(([version,,digest])=>'('+quote(version)+','+(digest?quote(digest):'null')+')').join(',')
 return `do $prefix$ begin if (select jsonb_agg(jsonb_build_array(m.version,m.name,case when p.digest is null then null when cardinality(m.statements)=1 and array_lower(m.statements,1)=1 then encode(sha256(convert_to(m.statements[1],'UTF8')),'hex') end) order by m.version) from supabase_migrations.schema_migrations m left join (values ${values}) p(version,digest) on p.version=m.version) is distinct from ${quote(JSON.stringify(ledger))}::jsonb then raise exception 'BETA_EXACT_LEDGER_REQUIRED';end if;end $prefix$;\n`
}
export async function prepareBetaDeployment(output,{frontendDirectory=resolve('dist'),publicEnvironment=process.env}={}){
 const root=resolve(output),repo=resolve('.')
 if(!root.startsWith(resolve('.local/beta-readiness')+'/'))throw Error('BETA_PRIVATE_OUTPUT_REQUIRED')
 try{await lstat(root);throw Error('BETA_OUTPUT_EXISTS')}catch(e){if(e.code!=='ENOENT')throw e}
 // Assert source pins before packaging: prefix lengths alone are never authority.
 const ledger=approvedBackendLedgers().at(-1)
 if(ledger.length!==69)throw Error('BETA_EXACT69_REQUIRED')
 const implementationPath='scripts/photo-erasure-implementation/implementation-manifest.json'
 const implementationBytes=await readFile(implementationPath)
 if(sha(implementationBytes)!=='3221fd57897e9496bb5de8022abfd6ff34ee7a1139049cc0868e9553d5fc2e8f')throw Error('PMD_COMPONENT_MANIFEST_DRIFT')
 const implementation=JSON.parse(implementationBytes)
 for(const [p,digest]of Object.entries(implementation.hashes))if(sha(await readFile(p))!==digest)throw Error('PMD_COMPONENT_SOURCE_DRIFT')
 const sourceHashes={...implementation.hashes,[implementationPath]:sha(implementationBytes)}
 for(const [version,name,digest]of ledger.slice(55)){
  const filename=version+'_'+name+'.sql'
  let p,b
  for(const directory of ['supabase/migrations','supabase/pending-migrations']){
   const candidate=directory+'/'+filename
   try{b=await readFile(candidate);p=candidate;break}catch(e){if(e.code!=='ENOENT')throw e}
  }
  if(!p||sha(b)!==digest)throw Error('BETA_MIGRATION_SOURCE_DRIFT')
  sourceHashes[p]=digest
 }
 checkReleaseFrontend(resolve(frontendDirectory),publicEnvironment)
 await mkdir(root,{recursive:true,mode:0o700})
 const put=async(p,b)=>{await mkdir(join(root,p,'..'),{recursive:true,mode:0o700});await writeFile(join(root,p),b,{mode:0o600,flag:'wx'})}
 const disabled=await buildEdgeCandidate(join(root,'disabled'),{includeEmail:true,expectedLedger:69})
 const readiness=await buildEdgeCandidate(join(root,'readiness'),{mode:'readiness',includeEmail:true,expectedLedger:69})
 const photos=await buildPhotoCandidate(join(root,'photos'))
 const payload=async(candidate,kind)=>{
  const manifest=JSON.parse(await readFile(join(candidate.root,'manifest.json'))),prefix='supabase/functions/',name='beyuno-'+kind
  const paths=Object.keys(manifest.hashes).filter(p=>p.startsWith(prefix)&&(p.startsWith(prefix+'_shared/')||p.startsWith(prefix+name+'/')||p===prefix+'deno.lock'))
  return JSON.stringify({project_id:'exampleprojectrefabc',name,entrypoint_path:name+'/index.ts',verify_jwt:false,files:await Promise.all(paths.map(async p=>({name:p.slice(prefix.length),content:await readFile(join(candidate.root,p),'utf8')})))})+'\n'
 }
 for(const kind of ['matching','gallery','cleanup','push','privacy','email'])await put('requests/disabled/beyuno-'+kind+'.json',await payload(disabled,kind))
 // All SQL-backed services have separately scoped metadata-only acceptance
 // payloads. Preparing these does not authorise any secret or hosted request.
 for(const kind of ['matching','gallery','cleanup','push','privacy','email'])await put('requests/readiness/beyuno-'+kind+'.json',await payload(readiness,kind))
 for(const kind of ['photo-ingress','photo-processing'])await put('requests/disabled/beyuno-'+kind+'.json',await readFile(join(photos.root,'requests/beyuno-'+kind+'.json')))
 await cp(frontendDirectory,join(root,'production/dist'),{recursive:true})
 await put('production/netlify/compute/beyuno-solver.mjs',await readFile(join(disabled.root,'netlify/functions/beyuno-solver.mjs')))
 const photoManifest=JSON.parse(await readFile(join(photos.root,'manifest.json')))
 if(photoManifest.runtime!=='netlify-server'||photoManifest.region!=='fra')throw Error('BETA_PHOTO_REGION_REJECTED')
 await put('production/netlify/server/index.mjs',await readFile(join(photos.root,'netlify/server/index.mjs')))
 await put('server-packaging.json',JSON.stringify({entry:'production/netlify/server/index.mjs',path:'/_beyuno-photo-compute',region:'fra',size:'small',dispatch:'compiled_disabled',sha256:sha(await readFile(join(root,'production/netlify/server/index.mjs')))},null,2)+'\n')
 for(const p of Object.keys(photoManifest.hashes).filter(p=>p.startsWith('scripts/')||p==='package.json'))await put('production/'+p,await readFile(join(photos.root,p)))
 const config=await readFile('netlify.toml','utf8')
 await put('production/netlify.toml',config.replace(/^  command = .*$/m,'  command = ""'))
 const prefix=relative(repo,join(root,'production'))
 const packaged=await zipFunctions(join(root,'production/netlify/compute'),join(root,'packaged-functions'),{basePath:repo,archiveFormat:'zip',config:{'*':{nodeBundler:'nft',nodeVersion:'24.x'},'beyuno-solver':{includedFiles:[prefix+'/netlify/compute/beyuno-solver.mjs']}}})
 if(packaged.map(f=>f.name).sort().join(',')!=='beyuno-solver'||packaged.some(f=>f.schedule))throw Error('BETA_FUNCTION_SCOPE_REJECTED')
 for(const f of packaged)for(const p of [...f.inputs,...f.includedFiles])if(/(?:\/pg\/|web-push|\.env(?:\.|$)|credentials|supabase-prod-ca|runtime-approval)/.test(p))throw Error('BETA_PRIVILEGED_NETLIFY_INPUT')
 await put('netlify-packaging.json',JSON.stringify(await Promise.all(packaged.map(async f=>({name:f.name,api:f.runtimeAPIVersion,runtime:f.runtimeVersion,zip:relative(root,f.path),sha256:sha(await readFile(f.path)),scheduled:false}))),null,2)+'\n')
 await put('server-runtime.json',JSON.stringify({runtime:'netlify-server',region:'fra',size:'small',path:'/_beyuno-photo-compute',dispatch:'compiled_disabled',includedFiles:'see production/netlify/server/index.mjs'},null,2)+'\n')
 const plan=edgeSchedulePlan({matching:true,cleanup:true,push:true,email:true})
 await put('schedule/plan.json',JSON.stringify(plan,null,2)+'\n')
 await put('schedule/install-inactive.sql',prepareEdgeScheduleSql(plan).replace('begin;','begin;\n'+exactLedgerGuardSql(ledger)))
 await put('secret-contract.json',JSON.stringify({...edgeSecretContract(),photos:{databaseLogin:'beyuno_ingress_login',capability:'photo_ingress_backend',supabaseOnly:['BEYUNO_INGRESS_DB_HOST','BEYUNO_INGRESS_DB_PORT','BEYUNO_INGRESS_DB_USER','BEYUNO_INGRESS_DB_PASSWORD','BEYUNO_INGRESS_DB_CONNECTION_MODE','BEYUNO_INGRESS_KEK','BEYUNO_INGRESS_STORAGE_SECRET_KEY','BEYUNO_INGRESS_PUBLISHABLE_KEY','BEYUNO_EDGE_PHOTO_PRIVATE_KEY'],netlifyPublicOnly:['BEYUNO_PHOTO_COMPUTE_PUBLIC_KEY'],dispatch:'compiled_disabled'},netlify:{publicOnly:['BEYUNO_SOLVER_PUBLIC_KEY','BEYUNO_PHOTO_COMPUTE_PUBLIC_KEY'],enableFlagsAbsent:true,sqlCredentials:'forbidden'}},null,2)+'\n')
 // Legal review is private packaging material, never copied into deployable dist.
 for(const name of ['terms-of-service-en.txt','privacy-policy-en.txt','termeni-utilizare-ro.txt','politica-confidentialitate-ro.txt','legal-review.config.json','review-manifest.json','REVIEW.md','validate.mjs']){
  const path='docs/legal-drafts/open-beta-20261112/'+name,bytes=await readFile(path)
  sourceHashes[path]=sha(bytes);await put('legal-review/'+name,bytes)
 }
 await put('managed-photo/implementation-manifest.json',implementationBytes)
 await put('managed-photo/candidate.json',await readFile('scripts/managed-photo/candidate.json'))
 await put('managed-photo/acceptance.md',await readFile('docs/beyuno-managed-photo63-acceptance.md'))
 await put('expected-ledger.json',JSON.stringify(ledger,null,2)+'\n')
 await put('README.md',await readFile('docs/beyuno-backend-installation-current.md'))
 // Pin all builder inputs, not merely generated entrypoints.
 for(const candidate of [disabled,readiness,photos]){
  const inputs=JSON.parse(await readFile(join(candidate.root,'source-inputs.json')))
  for(const [p,digest]of Object.entries(inputs)){
   if(sourceHashes[p]&&sourceHashes[p]!==digest)throw Error('BETA_CONCURRENT_SOURCE_CHANGE')
   sourceHashes[p]=digest
  }
 }
 for(const p of ['scripts/prepare-beta-deployment.mjs','scripts/prepare-netlify-compute.mjs','scripts/open-beta/release-frontend.mjs','scripts/check-netlify-build.mjs','scripts/supabase-edge/schedule.mjs','scripts/supabase-edge/secrets.mjs','docs/beyuno-backend-installation-current.md','package-lock.json'])sourceHashes[p]=sha(await readFile(p))
 for(const [p,digest]of Object.entries(sourceHashes))if(sha(await readFile(p))!==digest)throw Error('BETA_CONCURRENT_SOURCE_CHANGE')
 const hashes={}
 async function walk(dir,prefix=''){for(const e of await readdir(dir,{withFileTypes:true})){const p=prefix+e.name;if(e.isDirectory())await walk(join(dir,e.name),p+'/');else if(e.isFile())hashes[p]=sha(await readFile(join(root,p)));else throw Error('BETA_ARTIFACT_TYPE')}}
 await walk(root)
 const bytes=JSON.stringify({project:'exampleprojectrefabc',site:'00000000-0000-4000-8000-000000000018',requiresInstalledLedger:69,authorization:'not_granted',businessDispatch:'compiled_disabled',photos:'blocked_until_processing_and_managed_deletion_acceptance',physical_erasure_verified:false,schedules:'inactive_installation_only_not_executed',nestedManifests:{disabled:disabled.manifestSha256,readiness:readiness.manifestSha256,photos:photos.manifestSha256},sourceHashes,hashes},null,2)+'\n'
 await put('manifest.json',bytes)
 return {root,manifestSha256:sha(bytes),functions:packaged.map(f=>f.name),hostedOperations:'none'}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 if(process.argv.length!==3)throw Error('BETA_OUTPUT_REQUIRED')
 prepareBetaDeployment(process.argv[2]).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error('BETA_PACKAGING_FAILED',e.message);process.exitCode=1})
}
