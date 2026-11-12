import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {randomBytes,generateKeyPairSync} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {createIngressKeys} from '../scripts/photo-ingress/crypto.mjs'
import {sha256} from '../scripts/photo-ingress/processing-contract.mjs'
import {processPhoto} from '../scripts/private-photo/processor.mjs'
import {generatedImage} from '../scripts/netlify-proof/images.mjs'
test('Deno handles maximum-size decryption/delegation without running the image codec',{skip:process.env.RUN_SUPABASE_EDGE!=='1',timeout:30000},async()=>{
 const temp=await mkdtemp(resolve('.local/beta-readiness/photo-edge-resource-'))
 try{
  const input=await generatedImage({bytes:5000000}),output=await processPhoto(input),master=randomBytes(32),keys=createIngressKeys(master,{now:()=>1000000}),pair=generateKeyPairSync('ed25519')
  const job={id:'00000000-0000-4000-8000-000000000003',user:'00000000-0000-4000-8000-000000000001',session:'00000000-0000-4000-8000-000000000002',total:input.length,hash:sha256(input),hashes:[sha256(input.subarray(0,2500000)),sha256(input.subarray(2500000))],revision:0,action:'add',slot:1,expires:1600000,state:'uploading',fence:0}
  job.wrapped=keys.wrap(job)
  const packets=[keys.encrypt(job,0,input.subarray(0,2500000)),keys.encrypt(job,1,input.subarray(2500000))]
  job.state='processing';job.fence=1
  const fixture={master:master.toString('base64'),job,packets:packets.map(p=>p.toString('base64')),jpeg:output.toString('base64'),signer:pair.privateKey.export({format:'jwk'})}
  await writeFile(join(temp,'fixture.json'),JSON.stringify(fixture),{mode:0o600});master.fill(0);keys.destroy();for(const p of packets)p.fill(0);input.fill(0);output.fill(0)
  const script=`import {Buffer} from 'node:buffer';globalThis.Buffer=Buffer;
   const {createIngressKeys}=await import(${JSON.stringify(pathToFileURL(resolve('scripts/photo-ingress/crypto.mjs')).href)});
   const {createDelegatedPhotoProcessor}=await import(${JSON.stringify(pathToFileURL(resolve('scripts/photo-ingress/delegated-processor.mjs')).href)});
   const {sha256}=await import(${JSON.stringify(pathToFileURL(resolve('scripts/photo-ingress/processing-contract.mjs')).href)});
   globalThis.fetch=()=>{throw Error('NETWORK_FORBIDDEN')};
   const f=JSON.parse(await Deno.readTextFile(new URL('./fixture.json',import.meta.url))),keys=createIngressKeys(Buffer.from(f.master,'base64'),{now:()=>1000000});
   const start=performance.now(),parts=f.packets.map((p,i)=>keys.decrypt(f.job,i,Buffer.from(p,'base64'))),input=Buffer.concat(parts),jpeg=Buffer.from(f.jpeg,'base64');let requests=0;
   const processor=createDelegatedPhotoProcessor({keys,get:k=>k==='BEYUNO_EDGE_PHOTO_PRIVATE_KEY'?JSON.stringify(f.signer):undefined,version:'resource-v1',now:()=>1000000,request:async(url,options)=>{requests++;if(options.body.length>4096)throw Error('BODY');const j=JSON.parse(options.body.toString());return new Response(jpeg,{headers:{'Content-Type':'image/jpeg','X-Beyuno-Request':j.id,'X-Beyuno-Version':'resource-v1','X-Beyuno-Original-Hash':f.job.hash,'X-Beyuno-Image-Hash':sha256(jpeg)}})}});
   const result=await processor(input,{claim:f.job}),elapsed=performance.now()-start;if(sha256(result)!==sha256(jpeg)||requests!==1)throw Error('RESULT');const rss=Deno.memoryUsage().rss;result.fill(0);input.fill(0);jpeg.fill(0);for(const p of parts)p.fill(0);keys.destroy();
   console.log(JSON.stringify({code:'PHOTO_EDGE_RESOURCE_OFFLINE_VERIFIED',bytes:5000000,elapsed_ms:elapsed,sampled_rss:rss,runtime:Deno.version.deno,codec:'precomputed_on_node_not_run_on_edge',network:'not_permitted'}));`
  await writeFile(join(temp,'verify.mjs'),script,{mode:0o600})
  const r=spawnSync(resolve('.local/beta-readiness/free-edge-tools-deno214-20261109/node_modules/@deno/linux-x64-glibc/deno'),['run','--cached-only','--frozen','--no-config','--allow-read='+temp+','+resolve('scripts/photo-ingress'),join(temp,'verify.mjs')],{env:{PATH:process.env.PATH,DENO_DIR:resolve('.local/beta-readiness/free-edge-tools-20261109/cache')},encoding:'utf8',timeout:20000})
  assert.equal(r.status,0,r.stderr);const report=JSON.parse(r.stdout);assert.equal(report.code,'PHOTO_EDGE_RESOURCE_OFFLINE_VERIFIED');assert.ok(report.elapsed_ms<2000);assert.ok(report.sampled_rss<256*1024*1024);console.log(JSON.stringify(report))
 }finally{await rm(temp,{recursive:true})}
})
