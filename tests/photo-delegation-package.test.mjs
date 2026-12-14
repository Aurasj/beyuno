import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {buildPhotoCandidate} from '../scripts/supabase-edge/build-photos.mjs'
test('photo ingress and processing build as compile-disabled Frankfurt Supabase Edge WASM handlers',{timeout:60000},async()=>{
 const temp=await mkdtemp(join(tmpdir(),'beyuno-photo-edge-'))
 try{
  const built=await buildPhotoCandidate(join(temp,'candidate')),manifest=JSON.parse(await readFile(join(built.root,'manifest.json')))
  for(const [p,h]of Object.entries(manifest.hashes))assert.equal(createHash('sha256').update(await readFile(join(built.root,p))).digest('hex'),h,p)
  assert.equal(manifest.runtime,'supabase-edge-wasm');assert.equal(manifest.region,'eu-central-1')
  assert.equal(manifest.processor,'@imagemagick/magick-wasm@0.0.46')
  assert.equal(manifest.dispatch,false)
  const lock=JSON.parse(await readFile(join(built.root,'supabase/functions/deno.lock')))
  assert.equal(lock.specifiers['npm:@imagemagick/magick-wasm@0.0.46'],'0.0.46')
  assert.equal(lock.npm['@imagemagick/magick-wasm@0.0.46'].integrity,'sha512-0HKJmmqUTFwXm6Z/1lGtOx7JE/FpZiJg8sXBnAho1NgzunEOkgUILU7rskUnYbtdG/hJiFe9viVatWuWDZ9S0g==')
  for(const kind of ['photo-ingress','photo-processing']){
   const p=JSON.parse(await readFile(join(built.root,'requests/beyuno-'+kind+'.json')))
   assert.equal(p.project_id,'exampleprojectrefabc');assert.equal(p.verify_jwt,false)
   assert.match(p.files.find(x=>x.name===p.entrypoint_path).content,/dispatchAllowed:false/)
   const deno=JSON.parse(p.files.find(x=>x.name===kind+'/deno.json').content)
   assert.equal(deno.imports['@imagemagick/magick-wasm'],'npm:@imagemagick/magick-wasm@0.0.46')
  }
  const edge=await readFile(join(built.root,'supabase/functions/_shared/photo-handlers.js'),'utf8')
  assert.match(edge,/createWasmPhotoProcessor/)
  assert.doesNotMatch(edge,/createDelegatedPhotoProcessor|from ['"]sharp|node:child_process/)
  assert.equal(manifest.physicalErasure,'not_verified')
  await assert.rejects(buildPhotoCandidate(built.root),/PHOTO_OUTPUT_EXISTS/)
 }finally{await rm(temp,{recursive:true,force:true})}
})
