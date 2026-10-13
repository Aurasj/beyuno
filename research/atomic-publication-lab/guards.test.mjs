import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {assertManifest} from './io.mjs'
const run=(args,environment={})=>spawnSync(process.execPath,['research/atomic-publication-lab/run.mjs',...args],{encoding:'utf8',env:{...process.env,...environment},timeout:5000})
test('laboratory mutation requires explicit isolated mode and exact command; URL or database overrides rejected',()=>{
 for(const args of [[],['run'],['--isolated-d2-lab','run','supabase_db_dating-app'],['--isolated-d2-lab','run','postgres://cloud.invalid/db'],['--isolated-d2-lab','reset']]) {
  const r=run(args);assert.equal(r.status,1);assert.match(r.stderr,/explicit_isolated_lab_required/)
 }
})
test('remote Docker overrides fail before inspecting or creating any container',()=>{
 const r=run(['--isolated-d2-lab','run'],{DOCKER_HOST:'tcp://cloud.invalid:2375'});assert.equal(r.status,1);assert.match(r.stderr,/remote_override_rejected/)
})
test('actual precreation guard rejects altered targets/bounds and any environment credential assignment',()=>{
 const manifest=readFileSync(new URL('./compose.yaml',import.meta.url),'utf8')
 assert.equal(assertManifest(manifest,''),true)
 for(const bad of [manifest.replace('d2_atomic_lab_243_data','supabase_db_dating-app'),manifest.replace('d2_atomic_lab_243_db','supabase_db_dating-app'),manifest.replace('512m','0'),manifest+'\n    ports: ["54322:5432"]\n'])assert.throws(()=>assertManifest(bad,''),/reviewed_manifest_required/)
 assert.throws(()=>assertManifest(manifest,'DATABASE_URL=postgres://cloud.invalid'),/reviewed_manifest_required/)
})
