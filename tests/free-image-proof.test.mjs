import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import {generatedImage} from '../scripts/netlify-proof/images.mjs'
test('generated-image WASM resource investigation never activates an unverified replacement', {skip:process.env.RUN_FREE_IMAGE_PROOF!=='1',timeout:60000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'beyuno-wasm-images-'))
 try{
  const root=resolve('.local/beta-readiness/free-edge-tools-20261109/node_modules/@imagemagick/magick-wasm/dist')
  for(const [name,spec]of [['small',{width:32,height:24,format:'jpeg'}],['five-mb',{bytes:5000000}],['maximum-pixels',{width:4000,height:4000,format:'png',bytes:5000000}]]){
   const input=await generatedImage(spec),file=join(dir,name+'.image');await writeFile(file,input)
   const result=spawnSync(process.execPath,[resolve('scripts/supabase-edge/image-proof.mjs'),join(root,'index.js'),file,join(root,'x86/magick.wasm')],{env:{PATH:process.env.PATH},encoding:'utf8',timeout:18000,maxBuffer:100000})
   assert.equal(result.status,0,result.stderr);const report=JSON.parse(result.stdout.trim().split('\n').at(-1));assert.equal(report.equivalence,'not_established')
   console.log(JSON.stringify({name,input_bytes:input.length,...report,free_resource_fit:report.cpu_ms<2000&&report.rss_bytes<256*1024*1024}))
  }
  const production=await readFile('scripts/photo-ingress/protocol.mjs','utf8')
  assert.match(production,/private-photo\/processor/);assert.doesNotMatch(production,/magick|wasm|image-proof/)
 }finally{await rm(dir,{recursive:true})}
})
