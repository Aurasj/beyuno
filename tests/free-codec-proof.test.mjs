import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import {generatedImage} from '../scripts/netlify-proof/images.mjs'
test('second WASM codec investigation preserves the 5 MB/16 MP contract and never enables an unqualified decoder',{skip:process.env.RUN_FREE_CODEC_PROOF!=='1',timeout:60000},async()=>{
 const temp=await mkdtemp(join(tmpdir(),'beyuno-free-codecs-'))
 try{
  const modules=resolve('.local/beta-readiness/free-codec-tools-20261110/node_modules')
  for(const [name,spec]of [['small',{width:32,height:24,format:'png'}],['maximum',{width:4000,height:4000,format:'png',bytes:5000000}]]){
   const file=join(temp,name+'.png');await writeFile(file,await generatedImage(spec))
   const r=spawnSync(process.execPath,[resolve('scripts/supabase-edge/codec-proof.mjs'),modules,file],{env:{PATH:process.env.PATH},encoding:'utf8',timeout:20000,maxBuffer:100000})
   assert.equal(r.status,0,r.stderr);const value=JSON.parse(r.stdout.trim().split('\n').at(-1))
   assert.equal(value.equivalence,'not_established');assert.equal(value.width,spec.width);assert.equal(value.height,spec.height)
   console.log(JSON.stringify({name,...value,free_resource_fit:value.cpu_ms<2000&&value.rss_bytes<256*1024*1024}))
  }
  assert.doesNotMatch(await readFile('scripts/photo-ingress/protocol.mjs','utf8'),/codec-proof|jsquash/)
 }finally{await rm(temp,{recursive:true})}
})
