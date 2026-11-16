// Explicit retained-artifact acceptance. No deploy, credentials, network or SQL.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,mkdtemp,rm,writeFile} from 'node:fs/promises'
import {join,resolve,relative} from 'node:path'
import {tmpdir} from 'node:os'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
const artifact=process.env.BEYUNO_REVIEWED_BETA_ARTIFACT
test('retained backend artifact integrity and actual runnable Node24-target ZIP contents',{skip:!artifact,timeout:60000},async()=>{
 const root=resolve(artifact),manifest=JSON.parse(await readFile(join(root,'manifest.json'))),sha=b=>createHash('sha256').update(b).digest('hex')
 assert.ok([62,63,64,65,66].includes(manifest.requiresInstalledLedger));assert.equal(manifest.businessDispatch,'compiled_disabled')
 for(const [p,h]of Object.entries(manifest.hashes))assert.equal(sha(await readFile(join(root,p))),h,p)
 for(const [p,h]of Object.entries(manifest.sourceHashes))assert.equal(sha(await readFile(p)),h,p)
 const scheduled=await readFile(join(root,'schedule/install-inactive.sql'),'utf8');assert.equal((scheduled.match(/active:=false/g)||[]).length,4);assert.match(scheduled,/BETA_EXACT_LEDGER_REQUIRED/);assert.match(scheduled,/privacy_retention_backend/)
 const configs=JSON.parse(await readFile(join(root,'netlify-packaging.json')))
 const temp=await mkdtemp(join(tmpdir(),'beyuno-retained-zip-'))
 try{
  for(const f of configs){
   assert.equal(f.runtime,'nodejs24.x');assert.equal(f.api,2);assert.equal(f.scheduled,false);assert.equal(sha(await readFile(join(root,f.zip))),f.sha256)
   const target=join(temp,f.name)
   const paths=JSON.parse(execFileSync('python3',['-c',"import zipfile,sys,pathlib,json;z=zipfile.ZipFile(sys.argv[1]);n=z.namelist();assert all(not pathlib.PurePosixPath(p).is_absolute() and '..' not in pathlib.PurePosixPath(p).parts for p in n);z.extractall(sys.argv[2]);print(json.dumps(n))",join(root,f.zip),target],{encoding:'utf8'}))
   assert.ok(paths.every(p=>!/(?:node_modules\/(?:pg|web-push)\/|\.env(?:\.|$)|supabase-prod-ca|credentials|runtime-approval)/.test(p)))
   const entry=paths.find(p=>p===f.name+'.mjs'||p.endsWith('/netlify/compute/'+f.name+'.mjs'));assert.ok(entry)
   if(f.name==='beyuno-solver')assert.ok(!paths.some(p=>p.endsWith('.node')),'solver does not ship native photo assets')
   const probe=join(target,'probe.mjs'),processor=paths.find(p=>p.endsWith('/scripts/private-photo/processor.mjs'))
   await writeFile(probe,`import {pathToFileURL} from 'node:url';globalThis.fetch=()=>{throw Error('NETWORK_FORBIDDEN')};process.env.BEYUNO_SOLVER_COMPUTE_ENABLED='owner-approved';process.env.BEYUNO_PHOTO_COMPUTE_ENABLED='owner-approved';const {default:handler}=await import(pathToFileURL(${JSON.stringify(join(target,entry))}));const response=await handler(new Request('https://beyuno.example.invalid/.netlify/functions/${f.name}',{method:'POST',body:'{}'}));if(response.status!==503)throw Error('COMPILED_FUSE');${processor?`const {processPhoto}=await import(pathToFileURL(${JSON.stringify(join(target,processor))}));const {generatedImage}=await import(pathToFileURL(${JSON.stringify(resolve('scripts/netlify-proof/images.mjs'))}));const out=await processPhoto(await generatedImage({bytes:5000000}));if(out[0]!==255||out[1]!==216)throw Error('NATIVE_PROCESSOR');out.fill(0);`:''}console.log('RETAINED_ZIP_VERIFIED');`)
   assert.match(execFileSync(process.execPath,[probe],{encoding:'utf8',timeout:20000,env:{PATH:process.env.PATH}}),/RETAINED_ZIP_VERIFIED/)
  }
  console.log(JSON.stringify({artifact:relative(resolve('.'),root),manifestSha256:sha(await readFile(join(root,'manifest.json'))),sourcePins:'verified',zipExecution:'verified',photos:'compiled_disabled'}))
 }finally{await rm(temp,{recursive:true})}
})
