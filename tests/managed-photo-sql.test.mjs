import test from 'node:test'
import assert from 'node:assert/strict'
import {managedDatabase,seedManaged,id,source} from './fixtures/managed-photo-db.mjs'
const evidence={provider_acknowledged:true,namespace_absent:true,semantics:'typed_authenticated_object_absence',policy_id:'supabase-provider-managed-photo-deletion-v1',authority_verified:true,positive_control_passed:true,physical_erasure_verified:false}
const invoke=(db,op,job,p={})=>db.query('select private.managed_photo_command($1::text,$2::uuid,$3::uuid,$4::bigint,$5::jsonb) as v',[op,job.request,job.claim??null,job.fence??null,JSON.stringify(p)]).then(r=>r.rows[0].v)
async function approve(db){await db.query("select private.approve_managed_photo_policy((select encode(sha256(convert_to(terms::text,'UTF8')),'hex') from private.managed_photo_policy),now()+interval '1 day',$1,$2,'owner-approved-provider-managed-photo-policy-v1')",[id(9900),'a'.repeat(64)])}
async function authority(db,job){
 const controls=[{bucket:'private-profile-photos',key:id(9991)+'.jpg',hash:'d'.repeat(64)},{bucket:'private-photo-quarantine',key:id(9992)+'.bin',hash:'e'.repeat(64)}]
 for(const o of controls)await db.query('insert into storage.objects(bucket_id,name) values($1,$2) on conflict do nothing',[o.bucket,o.key])
 await db.query("select private.register_managed_photo_authority($1,$2,$3::jsonb,now()+interval '1 day',$4)",['c'.repeat(64),'b'.repeat(64),JSON.stringify(controls),id(9993)])
 const p={credential_digest:'c'.repeat(64),scope_evidence:'b'.repeat(64),controls};await invoke(db,'authority_record',job,p);return p
}
test('managed63 SQL evidence, fences, scopes and distinct account stages',{timeout:60000},async t=>{
 const db=await managedDatabase()
 try{
 await t.test('installation is inert, old physical guarantees unchanged and worker has only exact RPC grants',async()=>{
  assert.equal((await db.query('select approved_at from private.managed_photo_policy')).rows[0].approved_at,null)
  const rows=(await db.query("select c.relname,c.relrowsecurity,has_table_privilege('account_privacy_backend',c.oid,'SELECT,INSERT,UPDATE,DELETE') as exposed from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='private' and c.relname like 'managed_photo_%' and c.relkind='r'")).rows
  assert.equal(rows.length,10);assert.ok(rows.every(r=>r.relrowsecurity&&!r.exposed))
  assert.doesNotMatch(source,/set verified_at|physical_erasure_verified\s*=\s*true|drop trigger|disable trigger/i)
  const f=await seedManaged(db);await assert.rejects(invoke(db,'claim',f,{limit:25}),/PMD_POLICY_NOT_CURRENT/)
 })
 await approve(db)
 await t.test('pre-PUT inventory includes current, retired and quarantine keys; source pruning cannot lose scope',async()=>{
  const f=await seedManaged(db,{n:2,objects:1,quarantine:true}),job=await invoke(db,'claim',f,{limit:25})
  assert.equal(job.total,2);assert.equal(job.objects.length,2);assert.equal(job.inventoryComplete,true);assert.equal(job.cleanupDebt,2)
  await authority(db,job)
  for(const o of f.keys){
   await assert.rejects(invoke(db,'record',job,{object:o,evidence}),/PMD_RECEIPT_REJECTED/)
   await db.query('delete from storage.objects where bucket_id=$1 and name=$2',[o.bucket,o.key])
   assert.deepEqual(await invoke(db,'record',job,{object:o,evidence}),{recorded:true})
   assert.deepEqual(await invoke(db,'record',job,{object:o,evidence}),{recorded:true})
  }
  const done=await invoke(db,'finish',job);assert.equal(done.state,'application_photos_deleted');assert.equal(done.physical_erasure_verified,false);assert.equal(done.account_erasure_complete,false)
  assert.equal((await db.query('select count(*)::int as n from private.photo_ingress_erasure_debt where request_id=$1',[f.request])).rows[0].n,1)
  assert.ok((await db.query('select verified_at from private.account_deletion_objects where request_id=$1',[f.request])).rows.every(r=>r.verified_at===null))
  await assert.rejects(db.query('select private.privacy_finish_operational($1)',[f.request]),/Erasure verification incomplete|Quarantine erasure evidence/)
  await assert.rejects(db.query('select private.managed_photo_finish_account($1,$2,$3)',[f.request,job.claim,job.fence]),/Erasure verification incomplete/)
  await db.query('update auth.users set deleted_at=now() where id=$1',[f.user])
  const finished=(await db.query('select private.managed_photo_finish_account($1,$2,$3) as v',[f.request,job.claim,job.fence])).rows[0].v
  assert.equal(finished.managed_operational_processing_complete,true);assert.equal(finished.erasure_complete,false)
  assert.equal((await db.query('select state from private.account_deletions where id=$1',[f.request])).rows[0].state,'queued')
  await assert.rejects(db.query('insert into storage.objects(bucket_id,name,owner) values($1,$2,$3)',[f.keys[0].bucket,f.keys[0].key,f.user]),/PMD_WRITES_REVOKED/)
 })
 await t.test('wrong claims, unknown keys, invented physical claims and omitted receipts never complete',async()=>{
  const f=await seedManaged(db,{n:3}),job=await invoke(db,'claim',f,{limit:25});await assert.rejects(invoke(db,'record',job,{object:f.keys[0],evidence}),/PMD_AUTHORITY_REQUIRED/)
  await assert.rejects(invoke(db,'current',{...job,fence:job.fence+1}),/PMD_STALE_CLAIM/)
  await assert.rejects(invoke(db,'finish',job),/PMD_AUTHORITY_REQUIRED/)
  await db.exec('alter table private.managed_photo_jobs disable trigger managed_photo_commit_lease');await db.query("update private.managed_photo_jobs set lease_until=now()-interval '1 second' where request_id=$1",[f.request]);await db.exec('alter table private.managed_photo_jobs enable trigger managed_photo_commit_lease')
  await assert.rejects(invoke(db,'current',job),/PMD_STALE_CLAIM/)
  await assert.rejects(invoke(db,'claim',f,{limit:25}),/PMD_RECONCILIATION_REQUIRED/)
 })
 await t.test('unmapped Storage metadata and active or uncertain writers prevent claims, not just completion',async()=>{
  const f=await seedManaged(db,{n:4});await db.query('insert into storage.objects(bucket_id,name,owner) values($1,$2,$3)',['private-profile-photos',id(8888)+'.jpg',f.user]);await assert.rejects(invoke(db,'claim',f,{limit:25}),/PMD_SCOPE_NOT_READY/)
  const q=await seedManaged(db,{n:5,quarantine:true});await db.query("update private.photo_ingress_chunks set state='uncertain' where upload_id=$1",[q.upload]);await assert.rejects(invoke(db,'claim',q,{limit:25}),/PMD_SCOPE_NOT_READY/)
 })
 await t.test('explicitly reconciled partial batches retain valid earlier generation receipts',async()=>{
  const f=await seedManaged(db,{n:6,objects:26}),job=await invoke(db,'claim',f,{limit:25})
  const ar=(await db.query('select credential_digest,scope_evidence,controls from private.managed_photo_authorities')).rows[0]
  await invoke(db,'authority_record',job,ar)
  assert.equal(job.objects.length,25)
  for(const object of job.objects){await db.query('delete from storage.objects where bucket_id=$1 and name=$2',[object.bucket,object.key]);await invoke(db,'record',job,{object,evidence})}
  await assert.rejects(invoke(db,'finish',job),/PMD_COMPLETION_NOT_READY|PMD_COMPLETE_RECEIPTS_REQUIRED/)
  await db.exec('alter table private.managed_photo_jobs disable trigger managed_photo_commit_lease');await db.query("update private.managed_photo_jobs set lease_until=now()-interval '1 second' where request_id=$1",[f.request]);await db.exec('alter table private.managed_photo_jobs enable trigger managed_photo_commit_lease')
  await db.query("select private.reconcile_managed_photo_job($1,$2,$3,'owner-reviewed-settled-managed-photo-writes')",[f.request,id(9800),'f'.repeat(64)])
  const next=await invoke(db,'claim',f,{limit:25});assert.equal(next.fence,job.fence+1);assert.equal(next.objects.length,1);assert.equal(next.receipted,25)
  await invoke(db,'authority_record',next,ar)
  await assert.rejects(invoke(db,'record',next,{object:job.objects[0],evidence}),/PMD_RECEIPT_GENERATION/)
  const object=next.objects[0];await db.query('delete from storage.objects where bucket_id=$1 and name=$2',[object.bucket,object.key]);await invoke(db,'record',next,{object,evidence})
  assert.equal((await invoke(db,'finish',next)).receipted,26)
  await assert.rejects(invoke(db,'current',job),/PMD_STALE_CLAIM/)
 })
 await t.test('pruned retired source rows retain durable pre-PUT inventory and trigger drift fails closed',async()=>{
  const user=id(7),key=id(7777)+'.jpg',request=id(1007);await db.query('insert into auth.users(id) values($1)',[user]);await db.query('insert into private.matching_account_state values($1,now(),true)',[user]);await db.query("insert into private.photo_assets(user_id,object_key,state) values($1,$2,'retired')",[user,key]);await db.query('delete from private.photo_assets where user_id=$1',[user]);await db.query('insert into private.account_deletions(id,user_id,receipt_hash) values($1,$2,$3)',[request,user,'c'.repeat(64)])
  const job=await invoke(db,'claim',{request},{limit:25});assert.equal(job.total,1);assert.equal(job.objects[0].kind,'retired');assert.equal(job.objects[0].key,key)
  await db.exec('alter table storage.objects disable trigger managed_photo_storage_fence')
  await assert.rejects(invoke(db,'current',job),/PMD_SCOPE_NOT_READY/)
  await db.exec('alter table storage.objects enable trigger managed_photo_storage_fence')
  await assert.rejects(db.query('update private.managed_photo_inventory set object_key=$1 where request_id=$2',[id(5555)+'.jpg',request]),/PMD_EVIDENCE_IMMUTABLE/)
 })
 await t.test('receipt status never upgrades old physical or whole-account proof',async()=>{
  const r=(await db.query("select public.get_account_deletion_status($1) as v",['a'.repeat(64)])).rows[0].v
  assert.equal(r.physical_erasure_verified,false);assert.equal(r.erasure_complete,false)
  await db.exec('set role account_privacy_backend')
  await assert.rejects(db.query('select private.managed_photo_command($1,$2,null,null,$3)', ['claim',id(1003),'{"limit":25}']),/PMD_WORKER_REQUIRED/)
  await assert.rejects(db.query('select * from private.managed_photo_receipts'),/permission denied/)
  await db.exec('reset role')
 })
 await t.test('SQL rejects a delayed COMMIT independently of caller AbortSignal',async()=>{
  const f=await seedManaged(db,{n:8,objects:0}),job=await invoke(db,'claim',f,{limit:25})
  await db.exec('begin');await db.query("update private.managed_photo_jobs set lease_until=clock_timestamp()+interval '50 milliseconds' where request_id=$1",[f.request])
  await new Promise(resolve=>setTimeout(resolve,100))
  await assert.rejects(db.exec('commit'),/PMD_COMMIT_LEASE_EXPIRED/);await db.exec('rollback')
  assert.equal((await invoke(db,'current',job)).claim,job.claim)
 })
 await t.test('genuine production baseline users can request deletion while synthetic provenance stays barred',async()=>{
  for(const [n,origin,scope,allowed]of [[20,'verified_clean_beta_account',null,true],[21,'verified_new_test_account',id(888),false]]){
   const user=id(n),sid=id(n+100);await db.query('insert into auth.users(id) values($1)',[user]);await db.query('insert into auth.sessions values($1,$2,null)',[sid,user]);await db.query('insert into private.operational_baselines values($1,$2,$3)',[user,scope,origin])
   const stamp=Math.floor(Date.now()/1000);await db.query("select set_config('test.actor',$1,false),set_config('test.jwt',$2,false)",[user,JSON.stringify({session_id:sid,amr:[{method:'password',timestamp:stamp}]})])
   if(allowed)assert.equal((await db.query("select public.request_my_account_deletion('DELETE',$1) as v",['f'.repeat(64)])).rows[0].v.state,'queued')
   else await assert.rejects(db.query("select public.request_my_account_deletion('DELETE',$1)",['e'.repeat(64)]),/Registered fixture/)
   await db.exec("select set_config('test.actor','',false)")
  }
 })
 await t.test('owner review renewals append evidence and invalidate a changed authority binding',async()=>{
  const f=await seedManaged(db,{n:9,objects:0}),job=await invoke(db,'claim',f,{limit:25})
  const ar=(await db.query('select credential_digest,scope_evidence,controls from private.managed_photo_authorities')).rows[0]
  await invoke(db,'authority_record',job,ar)
  const before=(await db.query('select count(*)::int as n from private.managed_photo_reviews')).rows[0].n
  await db.query("select private.approve_managed_photo_policy((select encode(sha256(convert_to(terms::text,'UTF8')),'hex') from private.managed_photo_policy),now()+interval '2 days',$1,$2,'owner-approved-provider-managed-photo-policy-v1')",[id(9701),'d'.repeat(64)])
  await db.query("select private.register_managed_photo_authority($1,$2,$3::jsonb,now()+interval '2 days',$4)",[ar.credential_digest,'e'.repeat(64),JSON.stringify(ar.controls),id(9702)])
  assert.equal((await db.query('select count(*)::int as n from private.managed_photo_reviews')).rows[0].n,before+2)
  await assert.rejects(invoke(db,'finish',job),/PMD_AUTHORITY_REQUIRED/)
  await assert.rejects(db.exec("update private.managed_photo_reviews set evidence_digest=repeat('f',64)"),/PMD_EVIDENCE_IMMUTABLE/)
  await assert.rejects(db.exec("update private.managed_photo_policy set terms='{}'::jsonb"),/PMD_POLICY_IMMUTABLE/)
 })
 await t.test('expired provider diligence fails closed without a cached approval',async()=>{
  await db.query("select private.approve_managed_photo_policy((select encode(sha256(convert_to(terms::text,'UTF8')),'hex') from private.managed_photo_policy),clock_timestamp()+interval '200 milliseconds',$1,$2,'owner-approved-provider-managed-photo-policy-v1')",[id(9703),'f'.repeat(64)])
  await new Promise(resolve=>setTimeout(resolve,300))
  await assert.rejects(invoke(db,'claim',{request:id(1001)},{limit:25}),/PMD_POLICY_NOT_CURRENT/)
 })
 }finally{await db.close()}
})
