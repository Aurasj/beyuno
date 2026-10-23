import assert from 'node:assert/strict'
import {freeze,hash} from './manifest.mjs'
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v)
const time=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))
export function createScope({runId,startedAt,group}){
 assert.ok(uuid(runId)&&time(startedAt),'SCOPE_REJECTED')
 const accounts=new Map(),resources=new Map(),handles=new WeakMap(),accountHandles=new Map(),registrations=new Map()
 const plan=freeze(Array.from({length:group.maxAccounts},(_,slot)=>({slot,email:`lxe2e.${runId}.${slot}@linux-fresh.invalid`})))
 function mint(record){const handle=Object.freeze({});handles.set(handle,freeze(record));return handle}
 function resolve(handle){const record=handles.get(handle);assert.ok(record,'OWNERSHIP_CAPABILITY_REQUIRED');return record}
 function assertCreated(record,observedAt){assert.ok(time(record.createdAt)&&Date.parse(record.createdAt)>=Date.parse(startedAt)&&Date.parse(record.createdAt)<=Date.parse(observedAt),'PREEXISTING_RESOURCE_REJECTED')}
 function accept(observation,{signupSlot,cleanup=false}={}){
  const newUsers=observation.users.filter(u=>![...accounts.values()].some(a=>a.id===u.id))
  assert.equal(newUsers.length,signupSlot===undefined?0:1,'UNEXPECTED_AUTH_IDENTITY')
  if(signupSlot!==undefined){
   assert.ok(Number.isInteger(signupSlot)&&plan[signupSlot]&&!accounts.has(signupSlot),'REGISTRATION_SLOT_REJECTED')
   const user=newUsers[0];assert.ok(uuid(user.id),'AUTH_IDENTITY_REJECTED');assert.equal(user.email,plan[signupSlot].email,'EMAIL_SCOPE_REJECTED');assertCreated(user,observation.observedAt)
   assert.equal(user.originUserId,user.id,'SERVER_ORIGIN_REQUIRED');assert.ok(time(user.originRecordedAt)&&Date.parse(user.originRecordedAt)>=Date.parse(user.createdAt)&&Date.parse(user.originRecordedAt)<=Date.parse(observation.observedAt),'SERVER_ORIGIN_REQUIRED')
   const record={kind:'account',id:user.id,email:user.email,slot:signupSlot,createdAt:user.createdAt,originRecordedAt:user.originRecordedAt}
   accounts.set(signupSlot,record);resources.set('account:'+record.id,record)
  }
  assert.equal(new Set(observation.users.map(u=>u.id)).size,observation.users.length,'DUPLICATE_IDENTITY')
  for(const account of accounts.values()){
   const user=observation.users.find(u=>u.id===account.id)
   if(!cleanup)assert.ok(user,'ACCOUNT_DISAPPEARED')
   if(user){assert.equal(user.email,account.email,'IDENTITY_CHANGED');assert.equal(user.createdAt,account.createdAt,'IDENTITY_CHANGED');assert.equal(user.originRecordedAt,account.originRecordedAt,'ORIGIN_CHANGED');assert.equal(user.originUserId,account.id,'ORIGIN_CHANGED')}
  }
  const owned=new Set([...accounts.values()].map(a=>a.id)),seen=new Set()
  for(const resource of [...observation.resources,...observation.objects.map(o=>({...o,kind:'storage-object'}))]){
   assert.ok(group.resourceKinds.includes(resource.kind)&&resource.kind!=='account','RESOURCE_KIND_REJECTED')
   assert.ok((resource.kind==='mail-message'?typeof resource.id==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(resource.id):uuid(resource.id))&&owned.has(resource.ownerId),'FOREIGN_RESOURCE_REJECTED');assertCreated(resource,observation.observedAt)
   const record={kind:resource.kind,id:resource.id,ownerId:resource.ownerId,createdAt:resource.createdAt}
   if(resource.kind==='mail-message'){
    assert.equal(resource.recipient,[...accounts.values()].find(a=>a.id===resource.ownerId)?.email,'MAIL_OWNERSHIP_REQUIRED')
    record.recipient=resource.recipient
    if(resource.messageId!==undefined||resource.mailbox!==undefined){
     assert.match(resource.messageId,/^[A-Za-z0-9_-]{1,128}$/,'MAIL_ID_REJECTED')
     assert.equal(resource.mailbox,record.recipient.split('@')[0],'MAILBOX_REJECTED')
     assert.equal(resource.id,hash({mailbox:resource.mailbox,messageId:resource.messageId}),'MAIL_CERTIFICATE_REJECTED')
     assert.match(resource.digest,/^[a-f0-9]{64}$/,'MAIL_PROOF_REQUIRED')
     Object.assign(record,{mailbox:resource.mailbox,messageId:resource.messageId,digest:resource.digest})
    }
   }
   if(['round','match','connection'].includes(resource.kind)){
    assert.ok(Array.isArray(resource.memberIds)&&resource.memberIds.length>=2&&new Set(resource.memberIds).size===resource.memberIds.length&&resource.memberIds.every(id=>owned.has(id)),'MIXED_RELATIONSHIP_REJECTED')
    record.memberIds=[...resource.memberIds].sort()
   }
   if(resource.kind==='storage-object'){
    assert.ok(uuid(resource.assetId)&&/^[a-f0-9-]{36}\.jpg$/.test(resource.key),'STORAGE_PROVENANCE_REQUIRED')
    assert.ok(observation.resources.some(r=>r.kind==='photo-asset'&&r.id===resource.assetId&&r.ownerId===resource.ownerId),'ASSET_OWNERSHIP_REQUIRED')
    Object.assign(record,{key:resource.key,assetId:resource.assetId})
   }
   const ref=record.kind+':'+record.id;assert.ok(!seen.has(ref),'DUPLICATE_RESOURCE');seen.add(ref)
   if(resources.has(ref))assert.deepEqual(resources.get(ref),record,'RESOURCE_PROVENANCE_CHANGED')
   else {assert.ok(!cleanup,'UNKNOWN_CLEANUP_RESOURCE');resources.set(ref,record)}
  }
  assert.ok(observation.physicalKeys.every(key=>observation.objects.some(o=>o.key===key)),'UNATTRIBUTED_STORAGE_OBJECT')
 }
 return {
  plan,accept,resolve,
  registration(slot){assert.ok(plan[slot]&&Number.isInteger(slot),'REGISTRATION_SLOT_REJECTED');if(!registrations.has(slot))registrations.set(slot,mint({kind:'registration',...plan[slot]}));return registrations.get(slot)},
  account(slot){const account=accounts.get(slot);assert.ok(account,'REGISTERED_ACCOUNT_REQUIRED');if(!accountHandles.has(slot))accountHandles.set(slot,mint(account));return accountHandles.get(slot)},
  cleanupHandles(){return [...resources.values()].sort((a,b)=>(a.kind==='storage-object'?-1:a.kind==='account'?1:0)-(b.kind==='storage-object'?-1:b.kind==='account'?1:0)).map(mint)},
  certificate(){return freeze({runId,startedAt,group:group.id,accounts:[...accounts.values()],resources:[...resources.values()],digest:hash([...resources.values()])})},
 }
}
