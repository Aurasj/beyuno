// Source-only photo qualification bundle. No deploy, secrets or activation mode.
import {build} from 'esbuild'
import {readFile,writeFile,mkdir,lstat} from 'node:fs/promises'
import {resolve,join,dirname} from 'node:path'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
const hash=b=>createHash('sha256').update(b).digest('hex')
export async function buildPhotoCandidate(output){
 const root=resolve(output)
 try{await lstat(root);throw Error('PHOTO_OUTPUT_EXISTS')}catch(e){if(e.code!=='ENOENT')throw e}
 await mkdir(root,{recursive:true,mode:0o700});const hashes={},inputs={}
 const put=async(p,b)=>{await mkdir(dirname(join(root,p)),{recursive:true,mode:0o700});await writeFile(join(root,p),b,{mode:0o600});hashes[p]=hash(b)}
 const paths=['scripts/serverless/photo-compute.mjs','scripts/private-photo/processor.mjs','scripts/private-photo/decoder-child.mjs','scripts/private-photo/normalize.mjs','scripts/private-photo/limits.mjs','scripts/photo-ingress/crypto.mjs','scripts/photo-ingress/processing-contract.mjs']
 for(const p of paths){const b=await readFile(p);inputs[p]=hash(b);await put(p,b)}
 inputs['package-lock.json']=hash(await readFile('package-lock.json'));inputs['scripts/supabase-edge/build-photos.mjs']=hash(await readFile('scripts/supabase-edge/build-photos.mjs'))
 const version=hash(JSON.stringify(inputs)),ca=await readFile('netlify/certs/supabase-prod-ca.pem','utf8')
 if(hash(ca)!=='700723581420dd1ac98fd7e9ac529f0ef210eadcaf87fc868a3ad7d114c2f3b7')throw Error('PHOTO_CA_CHANGED')
 await put('package.json','{"private":true,"type":"module","dependencies":{"sharp":"0.35.5"}}\n')
 await put('netlify/server/index.mjs',`import {createPhotoCompute} from '../../scripts/serverless/photo-compute.mjs';\nexport default createPhotoCompute(k=>process.env[k],{version:${JSON.stringify(version)},dispatchAllowed:false,allowDraft:false});\nexport const config={path:'/_beyuno-photo-compute',region:'fra',size:'small',includedFiles:['../../scripts/private-photo/**/*.mjs','../../scripts/photo-ingress/crypto.mjs','../../scripts/photo-ingress/processing-contract.mjs','../../node_modules/sharp/**','../../node_modules/@img/**','../../node_modules/detect-libc/**','../../node_modules/semver/**']};\n`)
 await put('netlify-server-config.json',JSON.stringify({path:'/_beyuno-photo-compute',region:'fra',size:'small',dispatch:'compiled_disabled',secrets:'public_verification_material_only',storage_and_sql_credentials:'not_present'},null,2)+'\n')
 // Separate reviewable rules; never rewrite the live/root Netlify config. These
 // exact API patterns precede the existing denied /api/* and SPA fallbacks.
 const routes=['reserve',':id',':id/complete',':id/chunks/:index']
 await put('frontend-photo-proxy-rules.toml',routes.map(path=>`[[redirects]]\nfrom="/api/private-photo/ingress/${path}"\nto="https://exampleprojectrefabc.supabase.co/functions/v1/beyuno-photo-ingress/api/private-photo/ingress/${path}"\nstatus=200\nforce=true\n`).join('\n'))
 const bundled=await build({entryPoints:['scripts/supabase-edge/photo-handlers.mjs'],bundle:true,format:'esm',platform:'node',target:'es2022',write:false,metafile:true,external:['node:*','pg'],plugins:[{name:'deny-edge-child-and-files',setup(b){
  b.onResolve({filter:/^node:(?:child_process|fs\/promises)$/},a=>({path:a.path,namespace:'photo-edge-denied'}))
  b.onLoad({filter:/.*/,namespace:'photo-edge-denied'},a=>({contents:a.path==='node:child_process'?"export function spawn(){throw Error('EDGE_NATIVE_PROCESSING_FORBIDDEN')}":"export async function readFile(){throw Error('EDGE_FILES_FORBIDDEN')}",loader:'js'}))
 }}]})
 await put('supabase/functions/_shared/photo-handlers.js',"import {Buffer} from 'node:buffer';import process from 'node:process';\n"+bundled.outputFiles[0].text)
 const photoLock=await readFile('deployment/supabase-edge/photo.deno.lock')
 inputs['deployment/supabase-edge/photo.deno.lock']=hash(photoLock)
 await put('supabase/functions/deno.lock',photoLock)
 let config='project_id="beyuno-photos-disabled-only"\n'
 for(const kind of ['photo-ingress','photo-processing']){
  const name='beyuno-'+kind,entry=name+'/index.ts',deno=name+'/deno.json'
  config+='\n[functions.'+name+']\nverify_jwt=false\n'
  await put('supabase/functions/'+entry,`import {createPhotoEdgeHandler} from '../_shared/photo-handlers.js';\nDeno.serve(createPhotoEdgeHandler(${JSON.stringify(kind)},{get:(k:string)=>Deno.env.get(k),ca:${JSON.stringify(ca)},computeVersion:${JSON.stringify(version)},dispatchAllowed:false}));\n`)
  await put('supabase/functions/'+deno,JSON.stringify({imports:{pg:'npm:pg@8.23.1'},nodeModulesDir:'none',lock:'../deno.lock'})+'\n')
  const files=await Promise.all([entry,deno,'deno.lock','_shared/photo-handlers.js'].map(async name=>({name,content:await readFile(join(root,'supabase/functions',name),'utf8')})))
  await put('requests/'+name+'.json',JSON.stringify({project_id:'exampleprojectrefabc',name,entrypoint_path:entry,verify_jwt:false,files})+'\n')
 }
 await put('supabase/config.toml',config)
 for(const p of Object.keys(bundled.metafile.inputs).filter(p=>!p.startsWith('photo-edge-denied:')))inputs[p]=hash(await readFile(p))
 await put('source-inputs.json',JSON.stringify(inputs,null,2)+'\n')
 const bytes=JSON.stringify({project:'exampleprojectrefabc',runtime:'netlify-server',region:'fra',size:'small',path:'/_beyuno-photo-compute',activation:'compiled_disabled_no_active_build_option',processing:'native_sharp_pulled_through_authorized_broker_not_hosted_qualified',physical_erasure:'not_verified_photos_blocked',version,hashes},null,2)+'\n'
 await writeFile(join(root,'manifest.json'),bytes,{mode:0o600});return {root,manifestSha256:hash(bytes),version,hostedOperations:'not_executed'}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(process.argv.length!==3)throw Error('PHOTO_PRIVATE_OUTPUT_REQUIRED')
 buildPhotoCandidate(process.argv[2]).then(r=>console.log(JSON.stringify(r))).catch(()=>{console.error('PHOTO_LOCAL_BUILD_UNCONFIRMED');process.exitCode=1})
}
