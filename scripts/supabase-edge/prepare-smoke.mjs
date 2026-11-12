// Pure local packaging. No deploy API, CLI, Cloud SQL, credentials or Docker.
import {readFile,writeFile,mkdir,lstat} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {createHash,generateKeyPairSync} from 'node:crypto'
import {pathToFileURL} from 'node:url'
const sha=b=>createHash('sha256').update(b).digest('hex')
export const reviewed=resolve('.local/beta-readiness/free-edge-final-reviewed-20261109')
export const reviewedManifest='b718e43e0e24270cf322b45d949592ac316075c72377263c6344e95231f9bfa4'
export const project='exampleprojectrefabc',site='00000000-0000-4000-8000-000000000018'
const kinds=['matching','gallery','cleanup','push','privacy']
export async function prepareSmoke(output){
 const manifestBytes=await readFile(join(reviewed,'manifest.json'))
 if(sha(manifestBytes)!==reviewedManifest)throw Error('SMOKE_REVIEWED_MANIFEST_CHANGED')
 const manifest=JSON.parse(manifestBytes)
 for(const [path,hash]of Object.entries(manifest.hashes))if(sha(await readFile(join(reviewed,path)))!==hash)throw Error('SMOKE_REVIEWED_ARTIFACT_CHANGED')
 for(const [path,hash]of Object.entries(JSON.parse(await readFile(join(reviewed,'source-inputs.json')))))if(sha(await readFile(path))!==hash)throw Error('SMOKE_REVIEWED_SOURCE_CHANGED')
 const root=resolve(output)
 try{await lstat(root);throw Error('SMOKE_OUTPUT_EXISTS')}catch(e){if(e.code!=='ENOENT')throw e}
 await mkdir(root,{recursive:true,mode:0o700})
 const hashes={}
 async function put(path,bytes){const dest=join(root,path);await mkdir(resolve(dest,'..'),{recursive:true});await writeFile(dest,bytes,{mode:0o600});hashes[path]=sha(bytes)}
 const smoke=await readFile('scripts/supabase-edge/smoke.mjs','utf8')
 await put('supabase/functions/_shared/smoke.mjs',smoke)
 await put('supabase/functions/_shared/handlers.js',await readFile(join(reviewed,'supabase/functions/_shared/handlers.js')))
 await put('supabase/functions/deno.lock',await readFile(join(reviewed,'supabase/functions/deno.lock')))
 let config='project_id="beyuno-disabled-smoke-only"\n'
 const operations=[]
 for(const kind of kinds){
  const name='beyuno-smoke-'+kind,entry=name+'/index.ts',deno=name+'/deno.json'
  config+=`\n[functions.${name}]\nverify_jwt=false\n`
  const code=`import {createEdgeHandler} from '../_shared/handlers.js';\nimport {createEdgeSmoke} from '../_shared/smoke.mjs';\nDeno.serve(createEdgeSmoke(${JSON.stringify(kind)},{createHandler:createEdgeHandler,runtime:()=>Deno.version}));\n`
  await put('supabase/functions/'+entry,code)
  await put('supabase/functions/'+deno,await readFile(join(reviewed,'supabase/functions/beyuno-'+kind+'/deno.json')))
  const paths=[entry,deno,'deno.lock','_shared/smoke.mjs','_shared/handlers.js']
  const files=await Promise.all(paths.map(async p=>({name:p,content:await readFile(join(root,'supabase/functions',p),'utf8')})))
  const payload={project_id:project,name,entrypoint_path:entry,verify_jwt:false,files}
  const payloadPath='requests/'+name+'.json';await put(payloadPath,JSON.stringify(payload)+'\n')
  operations.push({provider:'supabase',operation:'deploy_edge_function',payload:payloadPath,name,
   checks:[{method:'GET',path:'/functions/v1/'+name+'/health',status:200,code:'FREE_EDGE_SMOKE_READY'},
    {method:'POST',body:'{}',path:'/functions/v1/'+name,status:503,code:'EDGE_DISABLED'}]})
 }
 await put('supabase/config.toml',config)
 await put('netlify/shared/reviewed-solver.mjs',await readFile(join(reviewed,'netlify/functions/beyuno-solver.mjs')))
 await put('netlify/shared/smoke.mjs',smoke)
 // Generate only non-sensitive PUBLIC verification material. The private half
 // is never exported, written, returned, configured or deployed.
 const publicKey=generateKeyPairSync('ed25519').publicKey.export({format:'jwk'})
 const code=`import {createSolverCompute} from '../shared/reviewed-solver.mjs';\nimport {createSolverSmoke} from '../shared/smoke.mjs';\nexport default createSolverSmoke({createCompute:createSolverCompute,publicKey:${JSON.stringify(publicKey)},version:${JSON.stringify(manifest.computeVersion)},runtime:()=>({node:process.versions.node,v8:process.versions.v8})});\nexport const config={rateLimit:{action:'rate_limit',aggregateBy:['ip','domain'],windowSize:60,windowLimit:10}};\n`
 await put('netlify/functions/beyuno-solver.mjs',code)
 await put('public/index.html','<!doctype html><meta name="robots" content="noindex"><title>Beyuno disabled backend smoke</title><p>Disabled backend smoke only. No application operations are available.</p>\n')
 await put('netlify.toml','[build.environment]\nNODE_VERSION="24"\n[functions]\ndirectory="netlify/functions"\nnode_bundler="nft"\n[[headers]]\nfor="/*"\n[headers.values]\nCache-Control="no-store"\nX-Robots-Tag="noindex, nofollow"\nX-Content-Type-Options="nosniff"\nContent-Security-Policy="default-src \'none\'; base-uri \'none\'; frame-ancestors \'none\'"\n')
 operations.push({provider:'netlify',operation:'unpublished-draft',site,functions:['beyuno-solver'],credentials:'none',environmentChanges:'none',
  checks:[{method:'GET',path:'/.netlify/functions/beyuno-solver/health',status:200,code:'FREE_SOLVER_SMOKE_READY'},
   {method:'GET',path:'/.netlify/functions/beyuno-solver',status:503,code:'SOLVER_DISABLED'},
   {method:'GET',path:'/.netlify/functions/beyuno-solver/signature-rejection',status:200,code:'SOLVER_SIGNATURE_REJECTION_VERIFIED'}]})
 await put('operations.json',JSON.stringify({authorization:'required_before_any_hosted_mutation',project,site,productionDeploy:'000000000000000000000001',reviewedManifest,
  operations,scheduledJobs:0,secretChanges:0,sqlMutations:0,automaticRetry:false},null,2)+'\n')
 await put('source-inputs.json',JSON.stringify(Object.fromEntries(await Promise.all(['scripts/supabase-edge/smoke.mjs','scripts/supabase-edge/prepare-smoke.mjs'].map(async p=>[p,sha(await readFile(p))]))),null,2)+'\n')
 const bytes=JSON.stringify({project,site,reviewedManifest,activation:'hard_disabled',hashes},null,2)+'\n'
 await writeFile(join(root,'manifest.json'),bytes,{mode:0o600})
 return {root,manifestSha256:sha(bytes),edgeFunctions:kinds.map(k=>'beyuno-smoke-'+k),netlifyFunctions:['beyuno-solver'],hostedOperations:'not_executed'}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(process.argv.length!==3)throw Error('SMOKE_PRIVATE_OUTPUT_REQUIRED')
 prepareSmoke(process.argv[2]).then(r=>console.log(JSON.stringify(r))).catch(()=>{console.error('SMOKE_PREPARATION_FAILED');process.exitCode=1})
}
