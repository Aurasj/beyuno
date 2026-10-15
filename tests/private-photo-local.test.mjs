// Explicit, local synthetic integration only. Reuses strict fixture provenance
// and full-row preservation; never signs in an existing developer account.
import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import {beginFixture,authenticatedClient,finishFixture} from '../scripts/chat-local-fixture.mjs'
import {fingerprints} from '../scripts/research/matching-publication-experiments.mjs'
import {owner} from '../scripts/matching-synthetic-publication-fixtures.mjs'
import {startPhotoService,authVerifier} from '../scripts/private-photo/service.mjs'
import {createAcceptanceDiagnostics} from '../scripts/acceptance-diagnostics.mjs'

async function extraBaseline(){
  const tables=['private.profile_interests','private.profile_disclosure_enrollments','private.disclosure_notice_sessions','private.disclosure_enrollment_events','private.disclosure_enrollment_receipts','storage.buckets','storage.objects']
  return owner('set local transaction_read_only=on;select jsonb_build_array('+tables.map(t=>`(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(t)::text,'' order by to_jsonb(t)::text),''))) from ${t} t)`).join(',')+');')
}
test('real local Auth processing, denial, strict preservation and scoped cleanup',async()=>{
  if(process.env.PHOTO_LOCAL_SYNTHETIC!=='1')throw Error('explicit_PHOTO_LOCAL_SYNTHETIC_required')
  const diagnostics=createAcceptanceDiagnostics()
  let run,server,client,failure,stage='setup'
  try {
    // Port preflight BEFORE any fixture creation. No alternate port permitted.
    server=await startPhotoService({verify:async()=>null})
    await new Promise(r=>server.close(r));server=undefined
    const before=await fingerprints(),extra=await extraBaseline()
    assert.equal(before.users.count,6);assert.equal(before.migration_ledger.count,36)
    let operationError,operationStage,cleanupFailed=false
    try {
      run=await beginFixture({diagnostics})
      client=await authenticatedClient(run,run.pair[0])
      const {data,error}=await client.auth.getSession();assert.equal(error,null)
      const token=data.session?.access_token;assert.ok(token)
      server=await startPhotoService({verify:authVerifier(run.config.key)})
      stage='authenticated_processing'
      const input=await sharp({create:{width:24,height:24,channels:3,background:'#cc9988'}}).withExif({IFD0:{Artist:'SYNTHETIC'}}).png().toBuffer()
      const request=authorization=>fetch('http://127.0.0.1:55330/api/private-photo/process',{method:'POST',headers:{Origin:'http://127.0.0.1:5173','Content-Type':'image/png',Authorization:authorization},body:input,signal:AbortSignal.timeout(12000)})
      assert.equal((await request('')).status,401)
      assert.equal((await request('Bearer invalid')).status,401)
      const response=await request(`Bearer ${token}`);assert.equal(response.status,200)
      const m=await sharp(Buffer.from(await response.arrayBuffer())).metadata();assert.equal(m.format,'jpeg');assert.equal(m.exif,undefined)
      assert.match(response.headers.get('cache-control'),/no-store/)
      const peer=await fetch('http://127.0.0.1:55330/api/private-photo/peer',{headers:{Origin:'http://127.0.0.1:5173',Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(5000)})
      assert.equal(peer.status,404)
    }catch(error){operationError=error;operationStage=stage}finally {
      stage='cleanup'
      const failures=[]
      if(server){server.closeAllConnections();await new Promise(r=>server.close(r))}
      if(client)try{const result=await client.auth.signOut();if(result.error)failures.push('signout')}catch{failures.push('signout')}
      if(run)try{await finishFixture(run)}catch{failures.push('fixture_or_preservation')}
      cleanupFailed=failures.length>0
    }
    if(cleanupFailed)throw Error('cleanup_or_preservation_failed')
    if(operationError){stage=operationStage;throw operationError}
    stage='preservation'
    assert.deepEqual(await fingerprints(),before)
    assert.equal(await extraBaseline(),extra)
    console.log('Photo integration: authenticated processing verified; six full protected Auth rows and related records unchanged; 36 migrations unchanged; fixture cleanup verified; Storage unchanged.')
  }catch{failure=true;console.error(`Photo integration failed safely at ${stage}.`)}
  assert.equal(failure,undefined,'local_photo_integration_failed_see_sanitized_stage')
})
