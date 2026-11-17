// Build an isolated source-only deployment candidate. Never invoke CLI/Docker,
// inspect credentials or deploy. Original Supabase/Netlify configuration is untouched.
import {build} from 'esbuild'
import {readFile,writeFile,mkdir,stat} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
export const edgeKinds=['matching','gallery','cleanup','push','privacy']
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
export async function buildEdgeCandidate(output,{mode='disabled',activationReview,includeEmail=false,solverEndpoint='https://beyuno.example.invalid/.netlify/functions/beyuno-solver',solverAllowDrafts=false,managedPhotoActivationReview,expectedLedger=69}={}){
 if(!['disabled','readiness','active'].includes(mode)||mode==='active'&&activationReview!=='separate-owner-approved-activation')throw Error('EDGE_BUILD_MODE_REJECTED')
 if(![66,67,68,69].includes(expectedLedger))throw Error('EDGE_EXPECTED_LEDGER_REJECTED')
 if(typeof includeEmail!=='boolean')throw Error('EDGE_BUILD_COMPONENT_REJECTED')
 const components=includeEmail?[...edgeKinds,'email']:edgeKinds
 if(solverEndpoint!=='https://beyuno.example.invalid/.netlify/functions/beyuno-solver'&&!/^https:\/\/[a-f0-9]{24}--beyuno\.netlify\.invalid\/\.netlify\/functions\/beyuno-solver$/.test(solverEndpoint))throw Error('EDGE_SOLVER_ENDPOINT_REJECTED')
 const root=resolve(output)
 try{await stat(root);throw Error('EDGE_OUTPUT_EXISTS')}catch(e){if(e.code!=='ENOENT')throw e}
 await mkdir(root,{recursive:true,mode:0o700})
 const functions=join(root,'supabase/functions'),shared=join(functions,'_shared');await mkdir(shared,{recursive:true})
 const ca=await readFile('netlify/certs/supabase-prod-ca.pem','utf8')
 if(digest(ca)!=='700723581420dd1ac98fd7e9ac529f0ef210eadcaf87fc868a3ad7d114c2f3b7')throw Error('EDGE_CA_CHANGED')
 const source=await build({entryPoints:['scripts/supabase-edge/handlers.mjs','scripts/supabase-edge/solver.ts','scripts/supabase-edge/delegated-solver.mjs'],outdir:shared,
  bundle:true,format:'esm',platform:'node',target:'es2022',write:false,metafile:true,minify:false,treeShaking:true,
  external:['node:*','pg','web-push'],plugins:[{name:'reject-host-process-and-files',setup(b){
   b.onResolve({filter:/^node:(child_process|fs\/promises)$/},args=>({path:args.path,namespace:'edge-denied'}))
   b.onLoad({filter:/.*/,namespace:'edge-denied'},args=>({contents:args.path==='node:child_process'
    ?"export function spawn(){throw Error('EDGE_SUBPROCESS_UNSUPPORTED')}"
    :"export async function readFile(){throw Error('EDGE_RUNTIME_FILES_UNSUPPORTED')} export async function readdir(){throw Error('EDGE_RUNTIME_FILES_UNSUPPORTED')}",loader:'js'}))
  }}]})
 const hashes={}
 async function put(path,text){await writeFile(join(root,path),text,{mode:0o600});hashes[path]=digest(text)}
 for(const file of source.outputFiles){
  // Buffer is explicit; Deno does not provide Node globals to application ESM.
  const code="import {Buffer} from 'node:buffer';import process from 'node:process';\n"+file.text
  if(/from ["']node:(?:child_process|fs)/.test(code)||/from ["']sharp/.test(code))throw Error('EDGE_UNSUPPORTED_IMPORT')
  await put('supabase/functions/_shared/'+file.path.split('/').at(-1),code)
 }
 const compute=await build({entryPoints:['scripts/supabase-edge/solver-compute.ts'],bundle:true,format:'esm',platform:'node',target:'node24',write:false,metafile:true})
 const computeVersion=digest(compute.outputFiles[0].text)
 const computeCode=compute.outputFiles[0].text+`\nexport default createSolverCompute(k=>process.env[k],{version:${JSON.stringify(computeVersion)},allowDraft:${solverAllowDrafts===true},dispatchAllowed:${mode==='active'}});\nexport const config={rateLimit:{action:'rate_limit',aggregateBy:['ip','domain'],windowSize:60,windowLimit:10}};\n`
 await mkdir(join(root,'netlify/functions'),{recursive:true})
 await put('netlify/functions/beyuno-solver.mjs',computeCode)
 const existing=await readFile('netlify.toml','utf8')
 // Root config is the production routing contract; do not duplicate its rules.
 const staticConfig=existing.replace('directory = "netlify/compute"','directory = "netlify/functions"')
 await put('netlify.toml',staticConfig)
 await put('supabase/functions/deno.lock',await readFile('deployment/supabase-edge/deno.lock','utf8'))
 const identity=digest(JSON.stringify(hashes))
 let config='project_id = "beyuno-free-edge-candidate"\n'
 for(const kind of components){
  const name='beyuno-'+kind;await mkdir(join(functions,name))
  // Avoid legacy gateway JWT/API-key assumptions: handlers independently validate
  // operator tokens or call Auth+session RPCs. Gateway bypass never bypasses those.
  config+=`\n[functions.${name}]\nverify_jwt = false\n`
  const code=`import {createEdgeHandler} from '../_shared/handlers.js';\nimport {createDelegatedSolver} from '../_shared/delegated-solver.js';\nconst ca=${JSON.stringify(ca)};\nconst get=(key:string)=>Deno.env.get(key);\nconst handler=createEdgeHandler(${JSON.stringify(kind)},{get,ca,deployment:{project:'exampleprojectrefabc',component:${JSON.stringify(kind)}},dispatchAllowed:${mode==='active'},readinessAllowed:${mode==='readiness'},expectedLedger:${expectedLedger},managedDispatchAllowed:${mode==='active'&&managedPhotoActivationReview==='separate-owner-approved-managed-photos'},runtime:()=>Deno.version,solve:createDelegatedSolver(get,${JSON.stringify(computeVersion)},{endpoint:${JSON.stringify(solverEndpoint)}}),identity:async()=>${JSON.stringify(identity)}+':'+Deno.version.deno+':'+Deno.version.v8});\nDeno.serve(handler);\n`
  await put('supabase/functions/'+name+'/index.ts',code)
  await put('supabase/functions/'+name+'/deno.json',JSON.stringify({imports:{pg:'npm:pg@8.23.1','web-push':'npm:web-push@3.6.7'},nodeModulesDir:'none',lock:'../deno.lock'},null,2)+'\n')
 }
 await put('supabase/config.toml',config)
 const inputs=[...new Set([...Object.keys(source.metafile.inputs),...Object.keys(compute.metafile.inputs)].filter(p=>!p.startsWith('edge-denied:'))),'scripts/supabase-edge/build.mjs','deployment/supabase-edge/deno.lock','netlify/certs/supabase-prod-ca.pem','netlify.toml']
 await put('source-inputs.json',JSON.stringify(Object.fromEntries(await Promise.all(inputs.sort().map(async p=>[p,digest(await readFile(p))]))),null,2)+'\n')
 const manifest=JSON.stringify({runtime:'supabase-edge-deno2-candidate',project:'exampleprojectrefabc',activation:mode==='active'?'separate-activation-approval-required':'disabled',mode,expectedLedger,functions:components,computeVersion,hashes},null,2)+'\n'
 await writeFile(join(root,'manifest.json'),manifest,{mode:0o600})
 return {root,manifestSha256:digest(manifest),functions:components,bytes:source.outputFiles.reduce((n,f)=>n+f.contents.length,0)}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(process.argv.length!==3)throw Error('EDGE_PRIVATE_OUTPUT_REQUIRED')
 buildEdgeCandidate(process.argv[2]).then(r=>console.log(JSON.stringify(r))).catch(()=>{console.error('EDGE_LOCAL_BUILD_FAILED');process.exitCode=1})
}
