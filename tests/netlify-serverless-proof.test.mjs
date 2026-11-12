import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,readFile,readdir,lstat,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {spawnSync} from 'node:child_process'
import {packageProof,proofRoot} from '../scripts/netlify-proof/package.mjs'
import {generatedImage,gatewaySize} from '../scripts/netlify-proof/images.mjs'
import matching from '../scripts/netlify-proof/functions/matching-proof.mjs'
import photo from '../scripts/netlify-proof/functions/photo-proof.mjs'
let root,packages,counter=0
const measurements=[]
before(async()=>{root=await mkdtemp(join(tmpdir(),'beyuno-netlify-proof-test-'));await writeFile(join(root,'owned-proof'),'local-synthetic-only');packages=await packageProof(join(root,'packages'))})
after(async()=>{
  if(root&&await readFile(join(root,'owned-proof'),'utf8')==='local-synthetic-only')await rm(root,{recursive:true})
})
async function invoke(name,input,extraEnv={}){
  const file=join(root,`input-${++counter}.json`);await writeFile(file,JSON.stringify(input),{mode:0o600})
  const child=spawnSync(process.execPath,[resolve(proofRoot,'scripts/netlify-proof/invoke.mjs'),join(root,'packages',name),file],{
    cwd:root,env:{PATH:process.env.PATH,BEYUNO_NETLIFY_PROOF:'local-only',...extraEnv},encoding:'utf8',timeout:20000,maxBuffer:1024*1024,
  })
  assert.equal(child.status,0,child.stderr);assert.equal(child.error,undefined)
  const result=JSON.parse(child.stdout);measurements.push({name,...result});return result
}
test('official packager identifies v2 handlers and packages only explicit sources/dependencies',async()=>{
  assert.deepEqual(packages.map(p=>p.name).sort(),['matching-proof','photo-proof'])
  assert.ok(packages.every(p=>p.runtimeAPIVersion===2&&p.bundler==='nft'&&p.runtimeVersion==='nodejs24.x'&&p.packager_version==='16.6.0'))
  const files=[]
  async function walk(dir){for(const e of await readdir(dir,{withFileTypes:true})){const p=join(dir,e.name);assert.equal((await lstat(p)).isSymbolicLink(),false);if(e.isDirectory())await walk(p);else files.push(p)}}
  await walk(join(root,'packages'))
  assert.ok(files.some(p=>p.endsWith('.node')));assert.ok(files.some(p=>p.includes('libvips')&&p.includes('.so')))
  assert.ok(!files.some(p=>/(?:^|\/)(?:\.env[^/]*|\.local|dev-scenario[^/]*|runtime-approval\.json)(?:\/|$)/.test(p)))
  assert.ok(!files.some(p=>p.includes('/supabase/')))
  const bytes=await Promise.all(files.map(p=>lstat(p)));console.log(JSON.stringify({packaged_files:files.length,total_uncompressed_bytes:bytes.reduce((s,f)=>s+f.size,0)}))
})
for(const size of [0,4,12,26,64,128])test(`packaged solver, generated ${size}-person complete graph, no backend`,async()=>{
  const r=await invoke('matching-proof',{kind:'matching',size})
  assert.equal(r.results[0].status,200)
  const m=r.results[0].result;assert.equal(m.pair_count,Math.floor(size/2));assert.equal(r.child_processes,1)
  if(size<=12)assert.equal(m.reference,'independent_oracle_passed')
  assert.ok(m.elapsed_ms<15000);assert.ok(m.child_reported_rss_bytes>0)
})
for(const spec of [{width:32,height:24,format:'jpeg'},{width:1600,height:1200,format:'png'},
  {width:2048,height:2048,format:'webp'},{width:4000,height:4000,format:'png'},{width:8192,height:1,format:'png'},
  {width:2048,height:2048,format:'jpeg',noise:true},{width:1024,height:1536,format:'png',noise:true},
  {bytes:4_400_000},{bytes:5_000_000}])test(`packaged Sharp processing ${JSON.stringify(spec)}`,async()=>{
  const image=await generatedImage(spec),r=await invoke('photo-proof',{kind:'photo',base64:image.toString('base64')})
  assert.equal(r.results[0].status,200)
  const p=r.results[0].result;assert.equal(p.input_bytes,image.length);assert.equal(p.format,'jpeg');assert.equal(p.metadata_removed,true)
  assert.equal(p.sharp_version,'0.35.5');assert.ok(p.width<=2048&&p.height<=2048);assert.equal(r.child_processes,1)
})
test('5 MB processing PASS is separate from the documented gateway admission FAIL',()=>{
  const below=gatewaySize(4_400_000),boundary=gatewaySize(5_000_000)
  assert.equal(below.exceeds_decimal_6mb,false)
  assert.equal(boundary.base64_bytes,6_666_668);assert.equal(boundary.exceeds_decimal_6mb,true);assert.equal(boundary.exceeds_binary_6mib,true)
})
test('packaged handler rejects oversized, corrupt and oversized-pixel inputs without storage',async()=>{
  const oversized=await generatedImage({bytes:5_000_001})
  assert.equal((await invoke('photo-proof',{kind:'photo',base64:oversized.toString('base64')})).results[0].status,413)
  const invalid=await generatedImage({width:4001,height:4000})
  for(const bytes of [Buffer.from('invalid SVG payload'),invalid])assert.equal((await invoke('photo-proof',{kind:'photo',base64:bytes.toString('base64')})).results[0].status,422)
})
test('warm packaged invocation runs a second child without a second message store or stale state',async()=>{
  const r=await invoke('matching-proof',{sequence:[{kind:'matching',size:4},{kind:'matching',size:4}]})
  assert.equal(r.child_processes,2);assert.ok(r.results.every(r=>r.status===200&&r.result.pair_count===2))
  assert.equal(r.results[0].result.package_digest,r.results[1].result.package_digest)
})
test('proofs cannot run on Netlify/Lambda or become production/public testing controls',async()=>{
  for(const simulateHosted of ['netlify','lambda']){
    const r=await invoke('matching-proof',{kind:'matching',size:4,simulateHosted})
    assert.equal(r.results[0].status,403);assert.equal(r.child_processes,0)
  }
  const old=process.env.BEYUNO_NETLIFY_PROOF;delete process.env.BEYUNO_NETLIFY_PROOF
  try{
    for(const fn of [matching,photo])assert.equal((await fn(new Request('http://127.0.0.1/proof',{method:'POST',body:'{}'}))).status,403)
  }finally{if(old!==undefined)process.env.BEYUNO_NETLIFY_PROOF=old}
  const config=await readFile(join(proofRoot,'netlify.toml'),'utf8')
  assert.doesNotMatch(config,/scripts\/netlify-proof/)
})
test('print sanitized local measurements; no Lambda resource-limit claim',()=>{
  console.log(JSON.stringify({local_netlify_proof_measurements:measurements}))
})
