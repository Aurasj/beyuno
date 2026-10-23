// Durable metadata only. URLs containing one-time credentials never enter the journal.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {API,APP,hash,freeze} from './manifest.mjs'
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const actions=Object.freeze({signup:['signup'],login:['password'], 'invalid-login':['password'], 'unconfirmed-login':['password'],logout:['logout'], 'confirm-email':['verify'],recover:['recover','verify'], 'reset-password':['update','logout'],reload:['refresh']})
export function callbackTarget(value,type){
 assert.ok(['signup','recovery'].includes(type),'CALLBACK_TYPE_REJECTED')
 const url=new URL(value)
 assert.equal(url.origin,API,'CALLBACK_API_REJECTED');assert.equal(url.pathname,'/auth/v1/verify','CALLBACK_PATH_REJECTED')
 assert.ok(!url.username&&!url.password&&!url.hash,'CALLBACK_REJECTED')
 assert.deepEqual([...url.searchParams.keys()].sort(),['redirect_to','token','type'],'CALLBACK_QUERY_REJECTED')
 assert.equal(url.searchParams.get('type'),type,'CALLBACK_TYPE_REJECTED')
 assert.match(url.searchParams.get('token')??'',/^[A-Za-z0-9_-]{20,512}$/,'CALLBACK_PROOF_REQUIRED')
 assert.equal(url.searchParams.get('redirect_to'),APP+(type==='signup'?'/auth/callback':'/reset-password'),'CALLBACK_ORIGIN_REJECTED')
 return url.href
}
export function classifyAuthRequest(method,value){
 const url=new URL(value);assert.equal(url.origin,API,'AUTH_ORIGIN_REJECTED')
 assert.ok(!url.username&&!url.password&&!url.hash,'AUTH_TARGET_REJECTED')
 const query=[...url.searchParams.keys()].sort()
 let kind
 if(method==='POST'&&url.pathname==='/auth/v1/signup'){
  assert.deepEqual(query,['redirect_to']);assert.equal(url.searchParams.get('redirect_to'),APP+'/auth/callback');kind='signup'
 }else if(method==='POST'&&url.pathname==='/auth/v1/token'){
  assert.deepEqual(query,['grant_type']);kind=({password:'password',refresh_token:'refresh'})[url.searchParams.get('grant_type')];assert.ok(kind,'GRANT_REJECTED')
 }else if(method==='POST'&&url.pathname==='/auth/v1/logout'){
  assert.ok(query.length===0||query.length===1&&query[0]==='scope'&&['local','global'].includes(url.searchParams.get('scope')));kind='logout'
 }else if(method==='POST'&&url.pathname==='/auth/v1/recover'){
  assert.deepEqual(query,['redirect_to']);assert.equal(url.searchParams.get('redirect_to'),APP+'/reset-password');kind='recover'
 }else if(method==='PUT'&&url.pathname==='/auth/v1/user'){
  assert.deepEqual(query,[]);kind='update'
 }else if(method==='GET'&&url.pathname==='/auth/v1/verify'){
  callbackTarget(value,url.searchParams.get('type'));assert.ok(['signup','recovery'].includes(url.searchParams.get('type')));kind='verify'
 }else throw Error('AUTH_REQUEST_REJECTED')
 return freeze({origin:API,path:url.pathname,method,kind,targetDigest:hash(url.href)})
}
export function createRequestJournal({append,assertHeld,markUncertain}){
 let frame=null,uncertain=false
 const permits=new WeakMap(),pending=new Set()
 function gate(){assertHeld();assert.equal(uncertain,false,'AUTH_DISPATCH_UNCERTAIN')}
 function stop(){uncertain=true;markUncertain('AUTH_DISPATCH_UNCONFIRMED')}
 return Object.freeze({
  begin(value){gate();assert.equal(frame,null,'CONCURRENT_AUTH_OPERATION');frame=value},
  end(){gate();assert.equal(pending.size,0,'AUTH_RESPONSES_PENDING');frame=null},
  intent(method,url,{email,userId}={}){
   gate();assert.ok(frame,'AUTH_OPERATION_INTENT_REQUIRED')
   const target=classifyAuthRequest(method,url)
   assert.ok(actions[frame.action]?.includes(target.kind),'AUTH_ACTION_REJECTED')
   if(['signup','password','recover'].includes(target.kind))assert.equal(email,frame.target.email,'AUTH_EMAIL_REJECTED')
   if(userId!==undefined)assert.equal(userId,frame.target.id,'AUTH_SESSION_REJECTED')
   const permit=Object.freeze({}),id=randomUUID(),data={id,operation:frame.requestId,target,subject:{email:frame.target.email,...(frame.target.id?{id:frame.target.id}:{})}}
   append('running','request-intent',data);permits.set(permit,{...data,submitted:false});pending.add(permit);return permit
  },
  submitted(permit){gate();const p=permits.get(permit);assert.ok(pending.has(permit)&&p&&!p.submitted,'REQUEST_CAPABILITY_REQUIRED');append('running','request-submitted',{id:p.id});p.submitted=true},
  acknowledged(permit,{status,userId,sessionId}={}){
   gate();const p=permits.get(permit);assert.ok(pending.has(permit)&&p?.submitted,'REQUEST_CAPABILITY_REQUIRED')
   assert.ok(Number.isInteger(status)&&status>=200&&status<600,'RESPONSE_STATUS_REQUIRED')
   if(userId!==undefined){assert.match(userId,uuid,'RESPONSE_IDENTITY_REJECTED');if(frame.target.id)assert.equal(userId,frame.target.id,'AUTH_SESSION_REJECTED')}
   if(sessionId!==undefined){assert.match(sessionId,uuid,'SESSION_IDENTITY_REQUIRED');assert.ok(userId&&status>=200&&status<400,'ISSUED_SESSION_PROOF_REQUIRED')}
   append('running','request-acknowledged',{id:p.id,status,...(userId?{userId}:{}),...(sessionId?{sessionId}:{})});pending.delete(permit)
  },
  failed(permit){assert.ok(permits.has(permit),'REQUEST_CAPABILITY_REQUIRED');stop()},
  assertQuiet(){gate();assert.equal(pending.size,0,'AUTH_RESPONSES_PENDING');assert.equal(frame,null,'AUTH_OPERATION_PENDING')},
 })
}
