import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,readFile,rm} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'
import {buildPhotoCandidate} from '../scripts/supabase-edge/build-photos.mjs'
test('photo compute is a compile-disabled Frankfurt Netlify Server, not a US Lambda',{timeout:60000},async()=>{
 const privateTemp=resolve('.local/beta-readiness');await mkdir(privateTemp,{recursive:true})
 const temp=await mkdtemp(join(privateTemp,'beyuno-photo-server-'))
 try{
  const built=await buildPhotoCandidate(join(temp,'candidate')),manifest=JSON.parse(await readFile(join(built.root,'manifest.json')))
  for(const [p,h]of Object.entries(manifest.hashes))assert.equal(createHash('sha256').update(await readFile(join(built.root,p))).digest('hex'),h)
  assert.equal(manifest.runtime,'netlify-server');assert.equal(manifest.region,'fra')
  const entry=join(built.root,'netlify/server/index.mjs')
  const {default:handler,config}=await import(pathToFileURL(entry))
  assert.equal(config.path,'/_beyuno-photo-compute');assert.equal(config.region,'fra');assert.equal(config.size,'small')
  assert.ok(config.includedFiles.some(p=>p.includes('private-photo/**/*.mjs')))
  assert.ok(config.includedFiles.some(p=>p.includes('sharp/**')))
  assert.equal(existsSync(join(built.root,'netlify/functions/beyuno-photo-process.mjs')),false)
  const response=await handler(new Request('https://beyuno.example.invalid/_beyuno-photo-compute',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}))
  assert.equal(response.status,503);assert.deepEqual(await response.json(),{code:'PHOTO_COMPUTE_DISABLED'})
  const processorPath=join(built.root,'scripts/private-photo/processor.mjs')
  const {processPhoto}=await import(pathToFileURL(processorPath)),{generatedImage}=await import('../scripts/netlify-proof/images.mjs')
  const processed=await processPhoto(await generatedImage());assert.equal(processed[0],255);assert.equal(processed[1],216);processed.fill(0)
  for(const kind of ['photo-ingress','photo-processing']){
   const p=JSON.parse(await readFile(join(built.root,'requests/beyuno-'+kind+'.json')))
   assert.equal(p.project_id,'exampleprojectrefabc');assert.equal(p.verify_jwt,false)
   assert.match(p.files.find(x=>x.name===p.entrypoint_path).content,/dispatchAllowed:false/)
  }
  const edge=await readFile(join(built.root,'supabase/functions/_shared/photo-handlers.js'),'utf8')
  assert.doesNotMatch(edge,/from ['"]sharp|from ['"]node:child_process/)
  assert.equal(manifest.physical_erasure,'not_verified_photos_blocked')
  await assert.rejects(buildPhotoCandidate(built.root),/PHOTO_OUTPUT_EXISTS/)
 }finally{await rm(temp,{recursive:true,force:true})}
})
