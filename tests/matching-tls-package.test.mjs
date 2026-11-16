import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createHash} from 'node:crypto'
import {prepareMatchingTls} from '../scripts/supabase-edge/prepare-matching-tls.mjs'
const sha=b=>createHash('sha256').update(b).digest('hex')
test('matching-only package preserves exact63, all closed fuses and every unrelated accepted file',{timeout:30000},async()=>{
 const parent=await mkdtemp(join(tmpdir(),'beyuno-matching-tls-package-'))
 try{
  const result=await prepareMatchingTls(join(parent,'bundle')),m=JSON.parse(await readFile(join(result.root,'manifest.json')))
  assert.equal(m.expectedLedger,63);assert.equal(m.approved,false);assert.equal(m.businessDispatch,false)
  for(const[p,h]of Object.entries(m.hashes))assert.equal(sha(await readFile(join(result.root,p))),h)
  for(const[p,h]of Object.entries(m.sourceHashes))assert.equal(sha(await readFile(p)),h)
  for(const mode of ['disabled','readiness']){
   const request=JSON.parse(await readFile(join(result.root,mode+'-request.json'))),base=JSON.parse(await readFile('.local/beta-readiness/backend63-legal-closeout-20261111/requests/'+mode+'/beyuno-matching.json'))
   assert.equal(request.name,'beyuno-matching');assert.equal(request.project_id,'exampleprojectrefabc');assert.equal(request.verify_jwt,false);assert.equal(request.files.length,base.files.length)
   for(const file of request.files){const old=base.files.find(f=>f.name===file.name);if(file.name==='_shared/handlers.js'){assert.notEqual(file.content,old.content);assert.match(file.content,/DATABASE_STRICT_TLS_REQUIRED/);assert.match(file.content,/failure_stage/);assert.doesNotMatch(file.content,/stream\.servername === config\.host/)}else assert.equal(file.content,old.content)}
   const entry=request.files.find(f=>f.name===request.entrypoint_path).content;assert.match(entry,/expectedLedger:63/);assert.match(entry,/dispatchAllowed:false/);assert.match(entry,/managedDispatchAllowed:false/);assert.ok(entry.includes('readinessAllowed:'+(mode==='readiness')))
  }
  await assert.rejects(prepareMatchingTls(result.root),/MATCHING_TLS_OUTPUT_EXISTS/)
 }finally{await rm(parent,{recursive:true,force:true})}
})
