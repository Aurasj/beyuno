import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import sharp from 'sharp'
import {ingressFixture,id} from './fixtures/photo-ingress-fakes.mjs'
import {CHUNK_BYTES,LEASE_MS} from '../scripts/photo-ingress/crypto.mjs'
import {createIngressHandler} from '../scripts/photo-ingress/handler.mjs'
import {createPhotoIngress} from '../scripts/photo-ingress/protocol.mjs'
import {filename} from '../scripts/photo-ingress/candidate.mjs'
import {generatedImage} from '../scripts/netlify-proof/images.mjs'
const bytes=Buffer.from('synthetic input'),deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return {promise,resolve}}
function fixture(t,options={processor:async()=>Buffer.from('processed fixture')}){const f=ingressFixture(options);t.after(()=>f.keys.destroy());return {...f,p:f.create()}}
async function upload(f,input=bytes){await f.p.reserve('valid',f.spec(input));for(let i=0;i<Math.ceil(input.length/CHUNK_BYTES);i++)await f.p.chunk('valid',id,i,input.subarray(i*CHUNK_BYTES,(i+1)*CHUNK_BYTES))}
test('exact 5 MB original uses two encrypted chunks and the unchanged Sharp/gallery pipeline',async t=>{
  const f=fixture(t,{}),input=await generatedImage({bytes:5_000_000})
  await upload(f,input)
  assert.equal(f.objects.size,2)
  for(const stored of f.objects.values()){assert.equal(stored.length,CHUNK_BYTES+28);assert.notDeepEqual(stored.subarray(12,40),input.subarray(0,28))}
  const result=await f.p.finalize('valid',id)
  assert.equal(result.state,'committed');assert.equal(result.cleanup,'acknowledged_absent');assert.equal(result.physical_erasure_verified,false)
  assert.equal(f.objects.size,0);assert.equal(f.processed.size,1)
  const metadata=await sharp([...f.processed.values()][0]).metadata()
  assert.equal(metadata.format,'jpeg');assert.equal(metadata.exif,undefined)
  assert.equal(f.rows.get(id).wrapped,null)
  assert.deepEqual(f.events.filter(e=>e.startsWith('photo_')),['photo_gallery_prepare','photo_apply','photo_debt','photo_finish'])
})
test('reservation replay preserves lease and keys; conflicting replay and parallel reservations are rejected',async t=>{
  const f=fixture(t),spec=f.spec(bytes),a=await f.p.reserve('valid',spec),wrapped=f.rows.get(id).wrapped
  f.advance(10000);assert.deepEqual(await f.p.reserve('valid',spec),a);assert.equal(f.rows.get(id).wrapped,wrapped)
  await assert.rejects(f.p.reserve('valid',{...spec,slot:2}),/CONFLICT/)
  await assert.rejects(f.create().reserve('valid',{...spec,id:'00000000-0000-4000-8000-000000000004'}),/BUSY/)
  assert.doesNotMatch(JSON.stringify(a),/wrapped|session|\.bin|original_hash/)
})
test('size, chunk count, unknown fields and third chunk are rejected',async t=>{
  const f=fixture(t)
  for(const patch of [{total:5_000_001},{total:0},{hashes:['a'.repeat(64),'b'.repeat(64),'c'.repeat(64)]},{unexpected:true}])await assert.rejects(f.p.reserve('valid',f.spec(bytes,patch)),/INPUT/)
  await f.p.reserve('valid',f.spec(bytes))
  await assert.rejects(f.p.chunk('valid',id,2,bytes),/CHUNK_REJECTED/)
  await assert.rejects(f.p.chunk('valid',id,0,Buffer.from('tampered')),/CHUNK_REJECTED/)
  assert.equal(f.objects.size,0)
})
test('duplicate chunk acknowledges exact content without a second provider write',async t=>{
  const f=fixture(t);await upload(f);await f.p.chunk('valid',id,0,bytes)
  assert.equal(f.events.filter(e=>e==='put').length,1)
  assert.ok(f.events.indexOf('write_intent')<f.events.indexOf('put'))
})
test('lost PUT acknowledgment reconciles existing ciphertext, never resends or changes key',async t=>{
  const f=fixture(t);await f.p.reserve('valid',f.spec(bytes))
  f.putHook(async(k,b)=>{f.objects.set(k,Buffer.from(b));throw Error('lost provider acknowledgment')})
  await assert.rejects(f.p.chunk('valid',id,0,bytes),/UNCONFIRMED/)
  assert.equal(f.rows.get(id).chunks[0].state,'uncertain')
  assert.equal((await f.p.chunk('valid',id,0,bytes)).received[0],true)
  assert.equal(f.events.filter(e=>e==='put').length,1)
  assert.equal((await f.p.finalize('valid',id)).state,'committed')
})
test('unacknowledged missing PUT retains cleanup debt even after DELETE plus absence',async t=>{
  const f=fixture(t);await f.p.reserve('valid',f.spec(bytes));f.putHook(async()=>{throw Error('unknown')})
  await assert.rejects(f.p.chunk('valid',id,0,bytes),/UNCONFIRMED/)
  const result=await f.p.cancel('valid',id)
  assert.equal(result.cleanup,'uncertain');assert.equal(result.physical_erasure_verified,false)
  await assert.rejects(f.p.reserve('valid',f.spec(bytes,{id:'00000000-0000-4000-8000-000000000004'})),/BUSY/)
})
test('ciphertext tampering fails closed and cannot reach processed storage',async t=>{
  const f=fixture(t);await upload(f);const key=f.rows.get(id).chunks[0].key
  f.objects.get(key)[20]^=1
  await assert.rejects(f.p.finalize('valid',id),/PROCESSING_REJECTED/)
  assert.equal(f.rows.get(id).state,'failed');assert.equal(f.processed.size,0);assert.equal(f.objects.size,0)
})
test('AEAD binds chunk index, owner/session, revision and reservation expiry',async t=>{
  const f=fixture(t);await upload(f);const j=f.rows.get(id),packet=f.objects.get(j.chunks[0].key)
  assert.throws(()=>f.keys.decrypt(j,1,packet),/TAMPERED/)
  for(const patch of [{session:id},{revision:1},{expires:j.expires+1},{user:id}])assert.throws(()=>f.keys.decrypt({...j,...patch},0,packet),/TAMPERED/)
})
test('destroyed key factory refuses further encryption rather than using a zeroed key',async t=>{
  const f=fixture(t);await upload(f);const j=f.rows.get(id),packet=f.objects.get(j.chunks[0].key)
  f.keys.destroy()
  for(const run of [()=>f.keys.wrap(j),()=>f.keys.encrypt(j,0,bytes),()=>f.keys.decrypt(j,0,packet)])assert.throws(run,/INGRESS_KEY_REQUIRED/)
})
test('stale credentials and changed Auth session cannot read, write or finalize another reservation',async t=>{
  const f=fixture(t);await upload(f)
  await assert.rejects(f.p.status('stale',id),/SESSION_REJECTED/)
  f.changeSession()
  for(const run of [()=>f.p.status('valid',id),()=>f.p.chunk('valid',id,0,bytes),()=>f.p.finalize('valid',id)])await assert.rejects(run(),/SCOPE_REJECTED/)
  assert.equal(f.processed.size,0)
})
test('another authorized account cannot obtain reservation status, cancel it or upload chunks',async t=>{
  const f=fixture(t);await upload(f)
  const foreign=createPhotoIngress({...f.deps,authenticate:async()=>({user:id,session:id})})
  for(const run of [()=>foreign.status('valid',id),()=>foreign.cancel('valid',id),()=>foreign.chunk('valid',id,0,bytes),()=>foreign.finalize('valid',id)])await assert.rejects(run(),/SCOPE_REJECTED/)
  assert.equal(f.rows.get(id).state,'uploading');assert.equal(f.objects.size,1)
})
test('ten-minute reservation expires without renewal; bounded reconciliation cleans exact ciphertext only',async t=>{
  const f=fixture(t);await upload(f);f.objects.set('foreign-object',Buffer.from('untouched'));f.advance(LEASE_MS)
  await assert.rejects(f.p.finalize('valid',id),/EXPIRED/)
  assert.equal(f.rows.get(id).state,'expired');assert.equal(f.objects.size,1);assert.ok(f.objects.has('foreign-object'))
  assert.equal((await f.p.reconcile()).physical_erasure_verified,false)
  await assert.rejects(f.p.reconcile({limit:21}),/BATCH/)
})
test('revocation during processing prevents photo intent and clears exact temporary data',async t=>{
  const start=deferred(),finish=deferred(),f=fixture(t,{processor:async()=>{start.resolve();await finish.promise;return Buffer.from('output')}})
  await upload(f);const pending=f.p.finalize('valid',id);await start.promise;f.revoke();finish.resolve()
  await assert.rejects(pending,/PROCESSING_REJECTED/)
  assert.equal(f.photoOps.size,0);assert.equal(f.processed.size,0);assert.equal(f.objects.size,0)
})
test('scheduled reconciliation detects a revoked abandoned upload and cleans without its session token',async t=>{
  const f=fixture(t);await upload(f);f.revoke()
  assert.equal((await f.p.reconcile({limit:1})).inspected,1)
  assert.equal(f.objects.size,0);assert.equal(f.rows.get(id).wrapped,null);assert.equal(f.processed.size,0)
})
test('deletion during processing fences the old operation and prevents gallery publication',async t=>{
  const start=deferred(),finish=deferred(),f=fixture(t,{processor:async()=>{start.resolve();await finish.promise;return Buffer.from('output')}})
  await upload(f);const pending=f.p.finalize('valid',id);await start.promise;await f.deleteAccount();finish.resolve()
  await assert.rejects(pending,/PROCESSING_REJECTED/)
  assert.equal(f.processed.size,0);assert.equal(f.objects.size,0);assert.equal(f.rows.get(id).wrapped,null)
})
test('gallery revision changed by another operation cannot be overwritten',async t=>{
  const start=deferred(),finish=deferred(),f=fixture(t,{processor:async()=>{start.resolve();await finish.promise;return Buffer.from('output')}})
  await upload(f);const pending=f.p.finalize('valid',id);await start.promise;f.changeRevision();finish.resolve()
  await assert.rejects(pending,/PROCESSING_REJECTED/);assert.equal(f.processed.size,0)
})
test('separate invocations cannot claim processing concurrently or duplicate a successful photo apply',async t=>{
  const start=deferred(),finish=deferred(),f=fixture(t,{processor:async()=>{start.resolve();await finish.promise;return Buffer.from('output')}})
  await upload(f);const pending=f.p.finalize('valid',id);await start.promise
  await assert.rejects(f.create().finalize('valid',id),/CONFLICT/);finish.resolve();await pending
  await f.create().finalize('valid',id)
  assert.equal(f.events.filter(e=>e==='photo_apply').length,1)
})
test('concurrent chunk calls retain one durable intent and at most one provider PUT',async t=>{
  const start=deferred(),finish=deferred(),f=fixture(t);await f.p.reserve('valid',f.spec(bytes))
  f.putHook(async()=>{start.resolve();await finish.promise})
  const pending=f.p.chunk('valid',id,0,bytes);await start.promise
  await assert.rejects(f.create().chunk('valid',id,0,bytes),/UNCONFIRMED/)
  finish.resolve();await pending;assert.equal(f.events.filter(e=>e==='put').length,1)
})
test('late PUT after cancellation is fenced and uncertainty is not cleared by an earlier absence check',async t=>{
  const start=deferred(),finish=deferred(),f=fixture(t);await f.p.reserve('valid',f.spec(bytes))
  f.putHook(async()=>{start.resolve();await finish.promise})
  const pending=f.p.chunk('valid',id,0,bytes);await start.promise
  assert.equal((await f.p.cancel('valid',id)).cleanup,'uncertain');finish.resolve()
  await assert.rejects(pending,/UNCONFIRMED/);await f.p.reconcile()
  assert.equal(f.objects.size,0);assert.equal(f.rows.get(id).cleanup,'uncertain');assert.equal(f.processed.size,0)
})
test('interrupted Sharp operation and expired processing lease cannot commit',async t=>{
  for(const mode of ['abort','lease']){
    const controller=new AbortController(),f=fixture(t,{processor:async()=>{if(mode==='abort')controller.abort();else f.advance(30000);return Buffer.from('output')}})
    await upload(f);await assert.rejects(f.p.finalize('valid',id,{signal:controller.signal}),/PROCESSING_REJECTED/)
    assert.equal(f.processed.size,0);assert.equal(f.objects.size,0)
  }
})
test('lost committed journal acknowledgment is recovered by status without a second photo mutation',async t=>{
  const f=fixture(t);await upload(f);f.loseCommitAck()
  await assert.rejects(f.p.finalize('valid',id),/PROCESSING_UNCONFIRMED/)
  assert.equal((await f.p.status('valid',id)).state,'committed')
  assert.equal((await f.create().finalize('valid',id)).state,'committed')
  assert.equal(f.events.filter(e=>e==='photo_apply').length,1);assert.equal(f.objects.size,0)
})
test('cleanup provider failure retains debt; bounded operator reconciliation retries cleanup only',async t=>{
  const f=fixture(t);await upload(f);f.failCleanup()
  const result=await f.p.finalize('valid',id);assert.equal(result.cleanup,'uncertain');assert.equal(f.objects.size,1)
  await f.p.reconcile({limit:1});assert.equal(f.events.filter(e=>e==='photo_apply').length,1);assert.equal(f.rows.get(id).cleanup,'uncertain')
})
test('abandoned processing is uncertain and never automatically reprocessed',async t=>{
  const f=fixture(t);await upload(f);const j=f.rows.get(id)
  j.state='processing';j.processingUntil=1000000;await f.p.reconcile()
  assert.equal(j.state,'uncertain');assert.equal(f.processed.size,0);assert.equal(f.objects.size,0)
  await assert.rejects(f.p.finalize('valid',id),/CONFLICT/)
})
test('valid duplicate request abuse is bounded by the durable per-upload budget',async t=>{
  const f=fixture(t);await upload(f)
  for(let i=1;i<30;i++)await f.p.chunk('valid',id,0,bytes)
  await assert.rejects(f.p.chunk('valid',id,0,bytes),/RATE_LIMIT/);assert.equal(f.events.filter(e=>e==='put').length,1)
})
test('HTTP transport authenticates chunk requests before buffering; rejects cross-origin, oversized and unknown routes',async t=>{
  const f=fixture(t),handler=createIngressHandler(f.p),base='https://beyuno.example.invalid/api/private-photo/ingress',headers={Origin:'https://beyuno.example.invalid',Authorization:'Bearer valid'}
  const reserve=await handler(new Request(base+'/reserve',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(f.spec(bytes))}))
  assert.equal(reserve.status,200);assert.equal(reserve.headers.get('cache-control'),'no-store')
  assert.equal((await handler(new Request(base+'/'+id,{headers:{Authorization:'Bearer valid','Sec-Fetch-Site':'same-origin'}}))).status,200)
  assert.equal((await handler(new Request(base+'/'+id,{headers:{Authorization:'Bearer valid','Sec-Fetch-Site':'cross-site'}}))).status,403)
  const bad=await handler(new Request(base+'/'+id+'/chunks/0',{method:'PUT',headers:{...headers,'Content-Type':'application/octet-stream','Content-Length':'2500001'},body:'x'}))
  assert.equal(bad.status,413)
  assert.equal((await handler(new Request(base+'/'+id,{headers:{...headers,Origin:'https://evil.invalid'}}))).status,403)
  assert.equal((await handler(new Request(base+'/'+id+'?redirect=evil',{headers}))).status,403)
  assert.equal((await handler(new Request(base+'/cleanup',{headers}))).status,404)
  const rejected=await handler(new Request(base+'/'+id+'/chunks/0',{method:'PUT',headers:{...headers,Authorization:'Bearer stale','Content-Type':'application/octet-stream'},body:'x'}))
  assert.equal(rejected.status,403);assert.deepEqual(await rejected.json(),{code:'INGRESS_SESSION_REJECTED'});assert.equal(f.objects.size,0)
})
test('HTTP diagnostics never relay private provider exceptions',async()=>{
  const handler=createIngressHandler({status:async()=>{throw Error('private-token object-key raw-provider-body')}})
  const response=await handler(new Request('https://beyuno.example.invalid/api/private-photo/ingress/'+id,{headers:{Origin:'https://beyuno.example.invalid',Authorization:'Bearer valid'}}))
  assert.equal(response.status,503);assert.deepEqual(await response.json(),{code:'INGRESS_UNCONFIRMED'})
})
test('candidate keeps browser quarantine inaccessible and all erasure claims false',async()=>{
  const sql=await readFile(new URL('../supabase/pending-migrations/'+filename,import.meta.url),'utf8')
  for(const name of ['photo_ingress_uploads','photo_ingress_chunks','photo_ingress_erasure_debt'])assert.ok(sql.includes(`alter table private.${name} enable row level security`))
  assert.match(sql,/check\(not physical_erasure_verified\)/);assert.match(sql,/private-photo-quarantine',false,2500028/)
  assert.match(sql,/as restrictive for all to anon,authenticated/g);assert.match(sql,/before insert or update on storage.objects/)
  assert.match(sql,/before update on private.account_deletions/);assert.match(sql,/'quarantine_debt',exists/)
  assert.match(sql,/Candidate migration 56/)
  assert.doesNotMatch(sql,/grant .* to (anon|authenticated|service_role);/)
})
