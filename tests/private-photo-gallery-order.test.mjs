import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import sharp from 'sharp'
import {beginFixture,finishFixture} from '../scripts/chat-local-fixture.mjs'
import {photoDb,localStorageKey} from '../scripts/private-photo/database.mjs'
import {createPrivateStorage} from '../scripts/private-photo/storage.mjs'
import {createPhotoManagement,digest} from '../scripts/private-photo/management.mjs'
import {photoPreservation,cleanupPhotoFixture} from '../scripts/private-photo/fixtures.mjs'
import {processPhoto} from '../scripts/private-photo/processor.mjs'
test('all six gallery order permutations preserve unique primary and valid deferred constraints',{timeout:90000},async()=>{
 if(process.env.PHOTO_GALLERY_TEST!=='1')throw Error('explicit_local_gallery_test_required')
 const before=await photoPreservation(),storage=createPrivateStorage(localStorageKey()),m=createPhotoManagement({db:photoDb,storage})
 const run=await beginFixture(),u=run.pair[0].id
 try{
  const bytes=await processPhoto(await sharp({create:{width:12,height:12,channels:3,background:'#ac9988'}}).png().toBuffer())
  for(const slot of [1,2,3]){const id=randomUUID();await m.mutate(u,{requestId:id,hash:digest(id),action:'put',revision:(await m.gallery(u)).revision,bytes,gallery:{action:'add',details:{slot}}})}
  for(const order of [[1,2,3],[1,3,2],[3,1,2],[3,2,1],[2,3,1],[2,1,3]]){
   const id=randomUUID();await m.mutate(u,{requestId:id,hash:digest(id),action:'remove',revision:(await m.gallery(u)).revision,gallery:{action:'reorder',details:{order}}})
   const g=await m.gallery(u);assert.deepEqual(g.photos.map(p=>p.slot),order);assert.equal(g.photos.filter(p=>p.primary).length,1)
  }
 }finally{await cleanupPhotoFixture(run,storage);await finishFixture(run)}
 assert.deepEqual(await photoPreservation(),before)
})
