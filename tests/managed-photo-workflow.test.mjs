import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {managedDatabase,seedManaged,id} from './fixtures/managed-photo-db.mjs'
import {runManagedPhotoWorkflow,createManagedAuthority} from '../scripts/managed-photo/worker.mjs'
const hash=b=>createHash('sha256').update(b).digest('hex'),secret='sb_secret_SyntheticStorageOnly',auth='sb_secret_SyntheticAuthOnly'
async function fixture({loseDelete=false,wrongControl=false}={}){
 const db=await managedDatabase(),scope=await seedManaged(db,{n:70,objects:2,quarantine:true}),calls=[],bytes=Buffer.from('synthetic-positive-control')
 await db.query("select private.approve_managed_photo_policy((select encode(sha256(convert_to(terms::text,'UTF8')),'hex') from private.managed_photo_policy),now()+interval '1 day',$1,$2,'owner-approved-provider-managed-photo-policy-v1')",[id(9900),'a'.repeat(64)])
 const controls=[{bucket:'private-profile-photos',key:id(9901)+'.jpg',hash:hash(bytes)},{bucket:'private-photo-quarantine',key:id(9902)+'.bin',hash:hash(bytes)}]
 for(const o of controls)await db.query('insert into storage.objects(bucket_id,name) values($1,$2)',[o.bucket,o.key])
 await db.query("select private.register_managed_photo_authority($1,$2,$3::jsonb,now()+interval '1 day',$4)",[hash(secret),'b'.repeat(64),JSON.stringify(controls),id(9903)])
 const objects=new Set(scope.keys.map(o=>o.bucket+'/'+o.key))
 let job
 const database={get managedScope(){return job},async managed(op,rid,cid,f,p,signal){if(signal?.aborted)throw Error('ABORTED');const r=await db.query('select private.managed_photo_command($1::text,$2::uuid,$3::uuid,$4::bigint,$5::jsonb) as v',[op,rid,cid,f,JSON.stringify(p)]);if(op==='claim')job=r.rows[0].v;return r.rows[0].v},async managedFinish(rid,cid,f){return (await db.query('select private.managed_photo_finish_account($1,$2,$3) as v',[rid,cid,f])).rows[0].v}}
 const request=async(url,options)=>{
  calls.push({kind:options.method,path:new URL(url).pathname})
  assert.equal(options.redirect,'error');assert.ok(options.signal)
  if(url.includes('/auth/v1/admin/users/')){assert.equal(options.headers.apikey,auth);await db.query('update auth.users set deleted_at=now() where id=$1',[scope.user]);return new Response('{}')}
  assert.equal(options.headers.apikey,secret)
  const path=new URL(url).pathname.slice('/storage/v1'.length)
  if(path.startsWith('/bucket/'))return Response.json({id:path.slice('/bucket/'.length),public:false})
  const control=controls.find(o=>path==='/object/'+o.bucket+'/'+o.key)
  if(control)return new Response(wrongControl?'wrong':bytes)
  if(options.method==='DELETE'){
   const bucket=path.slice('/object/'.length),key=JSON.parse(options.body).prefixes[0];assert.ok(scope.keys.some(o=>o.bucket===bucket&&o.key===key))
   objects.delete(bucket+'/'+key);await db.query('delete from storage.objects where bucket_id=$1 and name=$2',[bucket,key]);if(loseDelete)throw Error('SYNTHETIC_LOST_ACK');return Response.json([{name:key}])
  }
  assert.ok(!objects.has(path.slice('/object/'.length)))
  return Response.json({code:'NoSuchKey',statusCode:404},{status:404})
 }
 return {db,scope,calls,request,database,options:{database,storageKey:secret,authKey:auth,request,dispatchAllowed:true}}
}
test('disabled workflow never reads credentials or opens any port',async()=>{
 const r=await runManagedPhotoWorkflow(id(1),{dispatchAllowed:false,get database(){throw Error('disabled port')}})
 assert.equal(r.code,'PMD_DISABLED')
})
test('integrated real SQL/coordinator/typed transport completes application and managed account stages only',{timeout:30000},async()=>{
 const f=await fixture();try{
  const r=await runManagedPhotoWorkflow(f.scope.request,f.options)
  assert.equal(r.application_photo_deletion_complete,true);assert.equal(r.managed_operational_processing_complete,true);assert.equal(r.physical_erasure_verified,false);assert.equal(r.account_erasure_complete,false)
  assert.equal(f.calls.filter(c=>c.kind==='DELETE'&&c.path.startsWith('/storage/')).length,3)
  assert.equal(f.calls.filter(c=>c.path.startsWith('/auth/')).length,1)
  assert.equal((await f.db.query('select count(*)::int as n from private.managed_photo_receipts')).rows[0].n,3)
  assert.ok((await f.db.query('select verified_at from private.account_deletion_objects')).rows.every(o=>o.verified_at===null))
 }finally{await f.db.close()}
})
test('lost provider acknowledgment retains durable uncertainty, inventory and the old physical debt',{timeout:30000},async()=>{
 const f=await fixture({loseDelete:true});try{
  const r=await runManagedPhotoWorkflow(f.scope.request,f.options);assert.equal(r.state,'pending');assert.equal(r.account_erasure_complete,false)
  assert.ok(!f.calls.some(c=>c.path.startsWith('/auth/')))
  const j=(await f.db.query('select recovery_required,total,claim,lease_until from private.managed_photo_jobs')).rows[0]
  assert.equal(j.recovery_required,true);assert.equal(j.total,3);assert.ok(j.claim&&j.lease_until)
  assert.equal((await f.db.query('select count(*)::int as n from private.managed_photo_inventory')).rows[0].n,3)
  assert.equal((await f.db.query('select count(*)::int as n from private.managed_photo_receipts')).rows[0].n,0)
  const before=f.calls.length;assert.equal((await runManagedPhotoWorkflow(f.scope.request,f.options)).state,'pending');assert.equal(f.calls.length,before)
 }finally{await f.db.close()}
})
test('a failed positive read cannot become authority or dispatch a DELETE',{timeout:30000},async()=>{
 const f=await fixture({wrongControl:true});try{
  assert.equal((await runManagedPhotoWorkflow(f.scope.request,f.options)).state,'pending');assert.ok(!f.calls.some(c=>c.kind==='DELETE'))
  assert.equal((await f.db.query('select count(*)::int as n from private.managed_photo_authority_receipts')).rows[0].n,0)
  const changed=createManagedAuthority(f.database,'sb_secret_RotatedSynthetic',f.request)
  await assert.rejects(changed(f.database.managedScope,{signal:AbortSignal.timeout(1000)}))
 }finally{await f.db.close()}
})
