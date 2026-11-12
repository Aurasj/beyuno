import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,rm,stat} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {prepareCurrentMatchingReadiness,reviewedMatchingManifest} from '../scripts/supabase-edge/prepare-matching-readiness.mjs'
test('current matching procedure preserves both exact deployment payloads and all15 assertions; no network or credential loading',{timeout:20000},async()=>{
 const root=await mkdtemp(resolve('.local/beta-readiness/current-matching-test-')),old='.local/beta-readiness/matching-readiness-reviewed-20261110'
 try{
  const built=await prepareCurrentMatchingReadiness(join(root,'candidate')),m=JSON.parse(await readFile(join(built.root,'manifest.json')))
  assert.equal(built.hostedOperations,'not_executed');assert.equal(m.parentManifest,reviewedMatchingManifest);assert.equal(m.dispatchAllowed,false);assert.equal(m.readinessAllowed,true)
  assert.equal((await stat(built.root)).mode&0o777,0o700)
  for(const [p,h]of Object.entries(m.files)){const path=join(built.root,p);assert.equal(createHash('sha256').update(await readFile(path)).digest('hex'),h);assert.equal((await stat(path)).mode&0o777,0o600)}
  for(const p of ['requests/deploy-matching-readiness.json','requests/restore-matching-disabled.json','cloud-preflight.sql','metadata-fixtures.json','supabase/functions/_shared/handlers.js','owner-controls.mjs','local.test.mjs','deno-offline.test.mjs'])assert.deepEqual(await readFile(join(built.root,p)),await readFile(join(old,p)))
  const operations=JSON.parse(await readFile(join(built.root,'operations.json')))
  for(const p of ['existingVersion','readinessVersion','restoreVersion'])assert.equal(Object.hasOwn(operations,p),false)
  assert.equal(operations.authorizedHttpProbes,1);assert.equal(operations.businessDispatch,'compiled_disabled');assert.equal(operations.automaticRetries,0)
  assert.equal(operations.sessionFile,'/home/developer/.beyuno-credentials/matching-edge-readiness-current-20261110.json')
  const oldProbe=await readFile(join(old,'owner-probe.mjs'),'utf8'),probe=await readFile(join(built.root,'owner-probe.mjs'),'utf8')
  assert.equal(probe,oldProbe.replace('/home/developer/.beyuno-credentials/matching-edge-readiness.json',operations.sessionFile))
  const {verify,sessionPath}=await import(pathToFileURL(join(built.root,'owner-probe.mjs')));assert.equal(sessionPath,operations.sessionFile);await verify(built.manifestSha256)
  await assert.rejects(prepareCurrentMatchingReadiness(built.root),/MATCHING_OUTPUT_EXISTS/)
 }finally{await rm(root,{recursive:true})}
})
