import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,rm,writeFile,readdir} from 'node:fs/promises'
import {join,resolve,relative} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'
import {zipFunctions} from '@netlify/zip-it-and-ship-it'
import {buildPhotoCandidate} from '../scripts/supabase-edge/build-photos.mjs'
test('official Node24 packaging includes native Sharp and its bounded child, without privileged dependencies',{timeout:60000},async()=>{
 const temp=await mkdtemp(resolve('.local/beta-readiness/photo-package-test-'))
 try{
  const built=await buildPhotoCandidate(join(temp,'candidate')),manifest=JSON.parse(await readFile(join(built.root,'manifest.json')))
  for(const [p,h]of Object.entries(manifest.hashes))assert.equal(createHash('sha256').update(await readFile(join(built.root,p))).digest('hex'),h)
  const prefix=relative(resolve('.'),built.root)
  // The owner-private candidate is below .local; NFT excludes hidden traced
  // paths unless explicitly included. Assert actual runnable output, not just
  // its trace report (which can list files absent from the artifact).
  const includedFiles=[prefix+'/netlify/functions/*.mjs',prefix+'/scripts/**/*.mjs',prefix+'/package.json']
  const functions=await zipFunctions(join(built.root,'netlify/functions'),join(temp,'packaged'),{basePath:resolve('.'),archiveFormat:'none',config:{'*':{nodeBundler:'nft',nodeVersion:'24.x',includedFiles:[...includedFiles,'node_modules/sharp/**','node_modules/@img/**']}}})
  assert.deepEqual(functions.map(f=>f.name),['beyuno-photo-process']);const f=functions[0]
  const packagedInputs=[...f.inputs,...f.includedFiles]
  assert.equal(f.runtimeAPIVersion,2);assert.equal(f.schedule,undefined);assert.ok(packagedInputs.some(p=>p.endsWith('/decoder-child.mjs')));assert.ok(packagedInputs.some(p=>p.endsWith('.node')))
  for(const p of packagedInputs)assert.doesNotMatch(p,/\.beyuno-credentials|\/pg\/|web-push|auth-preflight|(?:^|\/)\.env(?:\.|$)|runtime-approval|dev-wall-time-scenario/)
  const paths=await readdir(f.path,{recursive:true});assert.ok(paths.some(p=>p.endsWith('/decoder-child.mjs')));assert.ok(paths.some(p=>p.endsWith('.node')))
  const processorPath=join(f.path,prefix,'scripts/private-photo/processor.mjs')
  const {processPhoto}=await import(pathToFileURL(processorPath)),{generatedImage}=await import('../scripts/netlify-proof/images.mjs')
  const processed=await processPhoto(await generatedImage());assert.equal(processed[0],255);assert.equal(processed[1],216);processed.fill(0)
  const {default:handler}=await import(pathToFileURL(join(built.root,'netlify/functions/beyuno-photo-process.mjs')))
  assert.equal((await handler(new Request('https://beyuno.example.invalid/.netlify/functions/beyuno-photo-process'))).status,503)
  for(const kind of ['photo-ingress','photo-processing']){
   const p=JSON.parse(await readFile(join(built.root,'requests/beyuno-'+kind+'.json')));assert.equal(p.project_id,'exampleprojectrefabc');assert.equal(p.verify_jwt,false)
   assert.match(p.files.find(f=>f.name===p.entrypoint_path).content,/dispatchAllowed:false/)
  }
  assert.equal(manifest.physical_erasure,'not_verified_photos_blocked');await assert.rejects(buildPhotoCandidate(built.root),/PHOTO_OUTPUT_EXISTS/)
  // The Edge modules must neither import Sharp nor request subprocess privileges.
  const source=await readFile(join(built.root,'supabase/functions/_shared/photo-handlers.js'),'utf8');assert.doesNotMatch(source,/from ['"]sharp|from ['"]node:child_process/)
  if(process.env.RUN_SUPABASE_EDGE==='1'){
   const {spawnSync}=await import('node:child_process'),script=join(temp,'verify.mjs')
   await writeFile(script,`let handler;Deno.serve=h=>{handler=h;return {}};globalThis.fetch=()=>{throw Error('NETWORK_FORBIDDEN')};\nfor(const kind of ['photo-ingress','photo-processing']){await import(${JSON.stringify(pathToFileURL(join(built.root,'supabase/functions/')).href)}+'beyuno-'+kind+'/index.ts');const r=await handler(new Request('https://exampleprojectrefabc.supabase.co/functions/v1/beyuno-'+kind));if(r.status!==503)throw Error('DISABLED');}console.log('PHOTO_EDGE_DISABLED_DENO_VERIFIED');`)
   const r=spawnSync(resolve('.local/beta-readiness/free-edge-tools-deno214-20261109/node_modules/@deno/linux-x64-glibc/deno'),['run','--cached-only','--frozen','--config='+join(built.root,'supabase/functions/beyuno-photo-ingress/deno.json'),'--allow-env','--allow-read='+temp,script],{env:{PATH:process.env.PATH,DENO_DIR:resolve('.local/beta-readiness/free-edge-tools-20261109/cache')},encoding:'utf8',timeout:30000})
   assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/PHOTO_EDGE_DISABLED_DENO_VERIFIED/)
  }
  console.log(JSON.stringify({component:'photo_compute_package',runtime:f.runtimeVersion,api:f.runtimeAPIVersion,inputs:f.inputs.length,native_sharp:'included',decoder_child:'included',scheduled:false}))
 }finally{await rm(temp,{recursive:true})}
})
