import test from 'node:test'
import assert from 'node:assert/strict'
import {createManagedPhotoDeletion,validateManagedPhotoJob,POLICY_ID} from '../scripts/photo-erasure-implementation/coordinator.mjs'
import {createManagedPhotoStorage} from '../scripts/photo-erasure-implementation/storage.mjs'
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const requestId=id(1),object={bucket:'private-profile-photos',key:id(4)+'.jpg',kind:'processed'}
function fixture(overrides={}){
 const job={request:requestId,user:id(2),policy:POLICY_ID,policyEnabled:true,providerReviewCurrent:true,claim:id(3),fence:1,
 leaseUntil:Date.now()+60000,inventoryDigest:'a'.repeat(64),total:1,receipted:0,objects:[object],inventoryComplete:true,inventoryUnique:true,
 accessRevoked:true,newWritesBlocked:true,lateWritesSettled:true,activeProcessing:0,uncertainWrites:0,cleanupDebt:1,recoveryRequired:false,...overrides}
 const calls=[],records=new Set();let claimed=false
 const journal={
  async claim(){calls.push('claim');if(claimed)throw Error('CLAIM_BUSY');claimed=true;return structuredClone(job)},
  async current(){calls.push('current');return structuredClone(job)},
  async record(j,o,e){calls.push('record');assert.equal(e.physical_erasure_verified,false);assert.equal(j.fence,job.fence);records.add(o.key);job.receipted=records.size;job.cleanupDebt=Math.max(0,job.total-records.size);return {recorded:true}},
  async finish(j){calls.push('finish');assert.equal(j.fence,job.fence);assert.equal(job.receipted,job.total);assert.equal(job.cleanupDebt,0);return {state:'application_photos_deleted',total:job.total,receipted:job.receipted,policy_id:POLICY_ID,physical_erasure_verified:false,account_erasure_complete:false}},
  async markPending(){calls.push('pending');job.recoveryRequired=true}
 }
 const storage={async verifyAuthority(){calls.push('authority');return {authority_verified:true,positive_control_passed:true}},async removeExact(){calls.push('delete');return {provider_acknowledged:true,physical_erasure_verified:false}},async observeAbsence(){calls.push('absence');return {namespace_absent:true,semantics:'typed_authenticated_object_absence',physical_erasure_verified:false}}}
 return {job,calls,journal,storage,worker:options=>createManagedPhotoDeletion({journal,storage,dispatchAllowed:true,...options})}
}
test('disabled by default: no port or credential access',async()=>{
 const r=await createManagedPhotoDeletion({}).process(requestId);assert.equal(r.code,'PMD_DISABLED');assert.equal(r.physical_erasure_verified,false)
})
test('invalid request never dispatches',async()=>{const f=fixture();assert.equal((await f.worker().process('../bad')).code,'PMD_REQUEST_REJECTED');assert.deepEqual(f.calls,[])})
test('complete exact inventory records application deletion only',async()=>{
 const f=fixture(),r=await f.worker().process(requestId);assert.equal(r.state,'application_photos_deleted');assert.equal(r.physical_erasure_verified,false);assert.equal(r.account_erasure_complete,false);assert.equal(r.objects_checked,1)
 assert.deepEqual(f.calls,['claim','authority','current','delete','absence','current','record','current','finish'])
})
for(const [name,value] of Object.entries({policyEnabled:false,providerReviewCurrent:false,accessRevoked:false,newWritesBlocked:false,lateWritesSettled:false,activeProcessing:1,uncertainWrites:1,recoveryRequired:true,inventoryComplete:false,inventoryUnique:false,leaseUntil:1,inventoryDigest:'bad',total:-1}))test('refuses unsafe job '+name,async()=>{
 const f=fixture({[name]:value});assert.equal((await f.worker().process(requestId)).state,'pending');assert.ok(!f.calls.includes('delete'));assert.ok(!f.calls.includes('finish'))
})
test('job snapshot and object inventory are immutable',()=>{
 const f=fixture(),j=validateManagedPhotoJob(f.job,requestId,Date.now());assert.ok(Object.isFrozen(j));assert.ok(Object.isFrozen(j.objects));assert.ok(Object.isFrozen(j.objects[0]));f.job.fence=8;assert.equal(j.fence,1)
})
for(const objects of [[object,object],[{...object,key:'../other.jpg'}],[{...object,bucket:'public'}],[{...object,kind:'quarantine'}]])test('rejects duplicate or escaped scope',async()=>{
 const f=fixture({total:2,objects});assert.equal((await f.worker().process(requestId)).state,'pending');assert.ok(!f.calls.includes('delete'))
})
test('false authority blocks all deletion',async()=>{const f=fixture();f.storage.verifyAuthority=async()=>false;assert.equal((await f.worker().process(requestId)).state,'pending');assert.ok(!f.calls.includes('delete'))})
for(const stage of ['removeExact','observeAbsence'])test(stage+' uncertainty never records success or leaks raw errors',async()=>{
 const f=fixture();f.storage[stage]=async()=>{throw Error('synthetic-private-key-and-credential')};const r=await f.worker().process(requestId);assert.equal(r.state,'pending');assert.ok(!JSON.stringify(r).includes('synthetic-private'));assert.ok(!f.calls.includes('record'));assert.ok(f.calls.includes('pending'))
})
test('lost durable record acknowledgment remains pending; no automatic retry',async()=>{
 const f=fixture();f.journal.record=async()=>{f.job.receipted=1;throw Error('ACK_LOST')};const r=await f.worker().process(requestId);assert.equal(r.state,'pending');assert.equal(f.calls.filter(c=>c==='delete').length,1);assert.ok(!f.calls.includes('finish'))
})
test('late-write uncertainty stops after deletion before recording',async()=>{
 const f=fixture(),remove=f.storage.removeExact;f.storage.removeExact=async()=>{const r=await remove();f.job.uncertainWrites=1;return r};assert.equal((await f.worker().process(requestId)).state,'pending');assert.ok(!f.calls.includes('record'))
})
test('changed fence cannot authorize later operations',async()=>{
 const f=fixture(),current=f.journal.current;f.journal.current=async()=>{f.job.fence++;return current()};assert.equal((await f.worker().process(requestId)).state,'pending');assert.ok(!f.calls.includes('delete'))
})
test('partial bounded batch cannot finish whole inventory',async()=>{
 const f=fixture({total:26,cleanupDebt:26});const r=await f.worker().process(requestId);assert.equal(r.code,'PMD_MORE_WORK');assert.ok(!f.calls.includes('finish'));assert.equal(f.job.receipted,1)
})
test('unsettled cleanup debt never reaches finish',async()=>{
 const f=fixture(),record=f.journal.record;f.journal.record=async(...args)=>{const r=await record(...args);f.job.cleanupDebt=1;return r};assert.equal((await f.worker().process(requestId)).code,'PMD_MORE_WORK');assert.ok(!f.calls.includes('finish'))
})
test('empty completed inventory still verifies authority',async()=>{
 const f=fixture({total:0,receipted:0,cleanupDebt:0,objects:[]});assert.equal((await f.worker().process(requestId)).state,'application_photos_deleted');assert.ok(f.calls.includes('authority'));assert.ok(!f.calls.includes('delete'))
})
test('physical or full account completion claims rejected',async()=>{
 const f=fixture();f.journal.finish=async()=>({state:'application_photos_deleted',policy_id:POLICY_ID,physical_erasure_verified:true,account_erasure_complete:true});assert.equal((await f.worker().process(requestId)).state,'pending')
})
test('competing instances require one durable claim',async()=>{
 const f=fixture();const results=await Promise.all([f.worker().process(requestId),f.worker().process(requestId)]);assert.equal(results.filter(r=>r.state==='application_photos_deleted').length,1);assert.equal(f.calls.filter(c=>c==='delete').length,1)
})
test('uncooperative timed-out operation returns pending without retry',async()=>{
 const f=fixture();f.storage.removeExact=()=>new Promise(()=>{});const r=await f.worker({budgetMs:15}).process(requestId);assert.equal(r.state,'pending');assert.ok(!f.calls.includes('record'));assert.ok(!f.calls.includes('finish'))
})
const signal=()=>new AbortController().signal
const response=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}})
function transport({reply,authority=true}={}){
 const calls=[];const storage=createManagedPhotoStorage({secret:'sb_secret_SYNTHETIC_ONLY',verifyAuthority:async()=>authority?{authority_verified:true,positive_control_passed:true}:false,request:async(url,options)=>{
  calls.push({url,options});assert.ok(url.startsWith('https://exampleprojectrefabc.supabase.co/storage/v1/'));assert.equal(options.redirect,'error');assert.equal(options.cache,'no-store');assert.equal(options.headers.apikey,'sb_secret_SYNTHETIC_ONLY')
  if(url.includes('/bucket/'))return response({id:url.split('/').at(-1),public:false});return reply(url,options)
 }})
 return {calls,storage,init:()=>storage.verifyAuthority({}, {signal:signal()})}
}
test('transport refuses access before authority, validates both private buckets',async()=>{
 const f=transport();await assert.rejects(f.storage.removeExact(object,{signal:signal()}));assert.equal(f.calls.length,0);assert.deepEqual(await f.init(),{authority_verified:true,positive_control_passed:true});assert.equal(f.calls.length,2)
})
test('transport rejects failed authority without any Storage request',async()=>{
 const f=transport({authority:false});await assert.rejects(f.init());assert.equal(f.calls.length,0)
})
for(const body of [{statusCode:'404',error:'not_found'},{statusCode:'404',code:'NoSuchKey',error:'NoSuchKey'},{code:'NoSuchKey'}])test('accepts typed absence under verified authority '+JSON.stringify(body),async()=>{
 const f=transport({reply:()=>response(body,404)});await f.init();assert.equal((await f.storage.observeAbsence(object,{signal:signal()})).physical_erasure_verified,false)
})
for(const body of [{},{code:'NoSuchBucket'},{code:'AccessDenied'},{code:'NoSuchKey',error:'AccessDenied'},{code:'NoSuchKey',statusCode:'403'},{message:'not found'}])test('rejects non-object/ambiguous absence '+JSON.stringify(body),async()=>{
 const f=transport({reply:()=>response(body,404)});await f.init();await assert.rejects(f.storage.observeAbsence(object,{signal:signal()}),/PMD_STORAGE_UNCONFIRMED/)
})
test('authenticated exact DELETE contains no prefixes beyond inventory key',async()=>{
 const f=transport({reply:(_url,options)=>{assert.equal(options.method,'DELETE');assert.deepEqual(JSON.parse(options.body),{prefixes:[object.key]});return response([{name:object.key}])}});await f.init();assert.equal((await f.storage.removeExact(object,{signal:signal()})).provider_acknowledged,true)
})
test('DELETE cannot accept a different returned key',async()=>{const f=transport({reply:()=>response([{name:id(6)+'.jpg'}])});await f.init();await assert.rejects(f.storage.removeExact(object,{signal:signal()}))})
test('empty DELETE acknowledgment still requires typed absence in coordinator',async()=>{
 const f=transport({reply:(_url,options)=>options.method==='DELETE'?response([]):response({code:'NoSuchKey'},404)});await f.init();const j=fixture();j.storage=f.storage;const r=await createManagedPhotoDeletion({journal:j.journal,storage:f.storage,dispatchAllowed:true}).process(requestId);assert.equal(r.state,'application_photos_deleted')
})
for(const reply of [()=>new Response('html',{status:404}),()=>response({code:'NoSuchKey',message:'x'.repeat(17000)},404),()=>new Response('{',{status:404,headers:{'Content-Type':'application/json'}}),()=>response({code:'NoSuchKey'},403),()=>response({code:'NoSuchKey'},500),()=>response({code:'NoSuchKey'},200)])test('rejects unsafe HTTP/body response',async()=>{
 const f=transport({reply});await f.init();await assert.rejects(f.storage.observeAbsence(object,{signal:signal()}))
})
test('quarantine and retired versions are both exact fenced inventory members',async()=>{
 const f=fixture({total:3,cleanupDebt:3,objects:[object,{bucket:object.bucket,key:id(5)+'.jpg',kind:'retired'},{bucket:'private-photo-quarantine',key:id(6)+'.bin',kind:'quarantine'}]});const r=await f.worker().process(requestId);assert.equal(r.objects_checked,3);assert.equal(r.state,'application_photos_deleted')
})

test('unexpected metadata never propagates secret fields to ports',async()=>{
 const f=fixture({password:'SYNTHETIC_PRIVATE_VALUE'});const r=await f.worker().process(requestId);assert.equal(r.state,'pending');assert.ok(!f.calls.includes('authority'));assert.ok(!JSON.stringify(r).includes('SYNTHETIC_PRIVATE_VALUE'))
})
test('positive read control is mandatory independently of authority flag',async()=>{
 const f=fixture();f.storage.verifyAuthority=async()=>({authority_verified:true,positive_control_passed:false});assert.equal((await f.worker().process(requestId)).state,'pending');assert.ok(!f.calls.includes('delete'))
})

test('lease changes invalidate the original claim snapshot',async()=>{
 const f=fixture(),current=f.journal.current;f.journal.current=async()=>{f.job.leaseUntil-=1000;return current()};assert.equal((await f.worker().process(requestId)).state,'pending');assert.ok(!f.calls.includes('delete'))
})
