// Source-only, compile-disabled Supabase Edge photo candidate.
// Pixel processing stays in the Frankfurt Supabase Edge region using pinned WASM.
// No Netlify Server/Lambda, secrets, deployment or activation is built here.
import {build} from 'esbuild'
import {readFile,writeFile,mkdir,lstat,dirname,join,resolve} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'

const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const WASM_PACKAGE='@imagemagick/magick-wasm@0.0.46'
export async function buildPhotoCandidate(output){
 const root=resolve(output)
 try{await lstat(root);throw Error('PHOTO_OUTPUT_EXISTS')}catch(e){if(e.code!=='ENOENT')throw e}
 await mkdir(root,{recursive:true,mode:0o700})
 const hashes={},inputs={}
 const put=async(path,bytes)=>{await mkdir(dirname(join(root,path)),{recursive:true,mode:0o700});await writeFile(join(root,path),bytes,{mode:0o600});hashes[path]=digest(bytes)}
 const ca=await readFile('netlify/certs/supabase-prod-ca.pem','utf8')
 if(digest(ca)!=='700723581420dd1ac98fd7e9ac529f0ef210eadcaf87fc868a3ad7d114c2f3b7')throw Error('PHOTO_CA_CHANGED')
 const bundled=await build({
  entryPoints:['scripts/supabase-edge/photo-handlers.mjs'],
  bundle:true,format:'esm',platform:'node',target:'es2022',write:false,metafile:true,
  external:['node:*','pg','@imagemagick/magick-wasm'],
  plugins:[{name:'deny-native-photo-runtime',setup(b){
   b.onResolve({filter:/^node:(?:child_process|fs\/promises)$/},a=>({path:a.path,namespace:'photo-edge-denied'}))
   b.onLoad({filter:/.*/,namespace:'photo-edge-denied'},a=>({contents:a.path==='node:child_process'
    ?"export function spawn(){throw Error('EDGE_NATIVE_PROCESSING_FORBIDDEN')}"
    :"export async function readFile(){throw Error('EDGE_FILESYSTEM_PROCESSING_FORBIDDEN')}",loader:'js'}))
  }}]
 })
 const shared="import {Buffer} from 'node:buffer';import process from 'node:process';\n"+bundled.outputFiles[0].text
 if(/from ['"]sharp|from ['"]node:child_process|EDGE_NATIVE_PROCESSING_FORBIDDEN/.test(shared))throw Error('PHOTO_NATIVE_PROCESSING_REJECTED')
 await put('supabase/functions/_shared/photo-handlers.js',shared)
 const lock=await readFile('deployment/supabase-edge/photo.deno.lock')
 inputs['deployment/supabase-edge/photo.deno.lock']=digest(lock)
 await put('supabase/functions/deno.lock',lock)
 let config='project_id="beyuno-photos-disabled-only"\n'
 for(const kind of ['photo-ingress','photo-processing']){
  const name='beyuno-'+kind,entry=name+'/index.ts',deno=name+'/deno.json'
  config+='\n[functions.'+name+']\nverify_jwt=false\n'
  const entryCode=`import {createPhotoEdgeHandler} from '../_shared/photo-handlers.js';\nDeno.serve(createPhotoEdgeHandler(${JSON.stringify(kind)},{get:(k:string)=>Deno.env.get(k),ca:${JSON.stringify(ca)},computeVersion:'${WASM_PACKAGE}',dispatchAllowed:false}));\n`
  const denoJson=JSON.stringify({imports:{pg:'npm:pg@8.23.1','@imagemagick/magick-wasm':'npm:@imagemagick/magick-wasm@0.0.46'},nodeModulesDir:'none',lock:'../deno.lock'},null,2)+'\n'
  await put('supabase/functions/'+entry,entryCode)
  await put('supabase/functions/'+deno,denoJson)
  const files=await Promise.all([entry,deno,'deno.lock','_shared/photo-handlers.js'].map(async path=>({name:path,content:await readFile(join(root,'supabase/functions',path),'utf8')})))
  await put('requests/'+name+'.json',JSON.stringify({project_id:'exampleprojectrefabc',name,entrypoint_path:entry,verify_jwt:false,files})+'\n')
 }
 await put('supabase/config.toml',config)
 for(const path of Object.keys(bundled.metafile.inputs)){
  if(path.startsWith('photo-edge-denied:'))continue
  inputs[path]=digest(await readFile(path))
 }
 for(const path of ['scripts/supabase-edge/build-photos.mjs','scripts/photo-ingress/wasm-processor.mjs','scripts/supabase-edge/photo-handlers.mjs','scripts/private-photo/limits.mjs'])
  inputs[path]=digest(await readFile(path))
 await put('source-inputs.json',JSON.stringify(inputs,null,2)+'\n')
 const manifest=JSON.stringify({
  project:'exampleprojectrefabc',
  runtime:'supabase-edge-wasm',
  region:'eu-central-1',
  processor:WASM_PACKAGE,
  npmLock:'deployment/supabase-edge/photo.deno.lock',
  activation:'compiled_disabled_no_active_build_option',
  dispatch:false,
  inputBytes:5000000,
  pixels:16000000,
  cpuLimitSeconds:2,
  memoryLimitBytes:256*1024*1024,
  physicalErasure:'not_verified',
  hostedOperations:'not_executed',
  hashes
 },null,2)+'\n'
 await writeFile(join(root,'manifest.json'),manifest,{mode:0o600})
 return {root,manifestSha256:digest(manifest),functions:['beyuno-photo-ingress','beyuno-photo-processing'],runtime:'supabase-edge-wasm',region:'eu-central-1',dispatch:'compiled_disabled',hostedOperations:'not_executed'}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(process.argv.length!==3)throw Error('PHOTO_PRIVATE_OUTPUT_REQUIRED')
 buildPhotoCandidate(process.argv[2]).then(r=>console.log(JSON.stringify(r))).catch(()=>{console.error('PHOTO_WASM_CANDIDATE_FAILED');process.exitCode=1})
}
