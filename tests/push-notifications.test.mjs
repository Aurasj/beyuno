// Explicit offline inventory: no Docker, SQL, Auth, provider HTTP or live browser.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createECDH,createHash} from 'node:crypto'
import {readFileSync,readdirSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {createSender,validateEndpoint,validateJob,validateKeys} from '../scripts/push/delivery.mjs'
import {deliverOne,runWorker} from '../scripts/push/worker.mjs'
import {databaseAdapter,assertPushEnvironment} from '../scripts/push-notifications.mjs'
import {approvedLedgers,assertMigrationLedger,pushMigration} from '../scripts/linux-dev/schema.mjs'
import {loadTs} from './load-ts.mjs'
const {readNotificationStatus,notificationDestination,notificationService}=await loadTs('../src/notifications/notification-service.ts')
const {safeReturnPath,destinationWithReturnPath}=await loadTs('../src/auth/return-path.ts')
const {startViewingLease}=await loadTs('../src/notifications/view-lease.ts')
const {deviceIdentity,reconcileDevice,enableDevice,readDeviceSubscription}=await loadTs('../src/notifications/device.ts')
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const ec=createECDH('prime256v1');ec.setPrivateKey(Buffer.alloc(32,1)) // Disposable offline test key only.
const keys={privateKey:ec.getPrivateKey().toString('base64url'),publicKey:ec.getPublicKey().toString('base64url'),subject:'https://example.invalid/contact'}
const now=Date.parse('2026-10-23T12:00:00Z')
const job={id:id(1),lease:id(2),binding:id(3),endpoint:'https://fcm.googleapis.com/send/fake',p256dh:keys.publicKey,auth:Buffer.alloc(16,1).toString('base64url'),expires_at:new Date(now+300000).toISOString(),attempts:1}
const migrations=readdirSync(new URL('../supabase/migrations/',import.meta.url)).sort().map(name=>({name}))
const sql=readFileSync(new URL('../supabase/pending-migrations/'+pushMigration.filename,import.meta.url),'utf8')
const flush=()=>new Promise(resolve=>setImmediate(resolve))

test('pinned VAPID pair and endpoint allowlist reject forged keys, SSRF and redirect targets',()=>{
 assert.equal(validateKeys(keys),keys)
 for(const endpoint of ['http://fcm.googleapis.com/x','https://fcm.googleapis.com.evil.invalid/x','https://localhost/x','https://127.0.0.1/x','https://fcm.googleapis.com:443/x','https://fcm.googleapis.com@evil.invalid/x','https://updates.push.services.mozilla.com/x#fragment'])assert.throws(()=>validateEndpoint(endpoint))
 for(const endpoint of [job.endpoint,'https://updates.push.services.mozilla.com/wpush/v2/fake','https://web.push.apple.com/fake'])assert.equal(validateEndpoint(endpoint),endpoint)
 assert.throws(()=>validateKeys({...keys,privateKey:Buffer.alloc(32,2).toString('base64url')}))
 for(const subject of ['file:///etc/passwd','https://localhost','https://user:password@example.invalid/'])assert.throws(()=>validateKeys({...keys,subject}))
 assert.throws(()=>validateJob({...job,body:'never allowed'}))
})
test('encrypted payload contains only version and opaque delivery/binding IDs; lifetime is bounded',async()=>{
 let captured
 const sender=createSender(keys,{now:()=>now,send:async(...args)=>{captured=args;return{statusCode:201}}})
 assert.deepEqual(await sender(job),{result:'accepted',delay:30})
 assert.deepEqual(JSON.parse(captured[1]),{v:1,id:job.id,binding:job.binding})
 assert.equal(captured[2].TTL,300);assert.equal(captured[2].timeout,8000);assert.equal(captured[2].contentEncoding,'aes128gcm')
 captured=null;assert.equal((await sender({...job,expires_at:new Date(now).toISOString()})).result,'failed');assert.equal(captured,null)
})
for(const [status,expected] of [[404,'invalid'],[410,'invalid'],[400,'failed'],[429,'retry'],[503,'retry'],[undefined,'uncertain']])test(`provider ${status??'timeout'} yields ${expected} without raw diagnostics`,async()=>{
 const sender=createSender(keys,{now:()=>now,send:async()=>{throw Object.assign(Error('PRIVATE_PROVIDER_RESPONSE'),{statusCode:status,headers:{'retry-after':'30.5'}})}})
 const result=await sender(job);assert.equal(result.result,expected);assert.ok(Number.isInteger(result.delay));assert.ok(!JSON.stringify(result).includes('PRIVATE'))
})
test('dispatch rechecks current eligibility and canceled jobs never reach HTTP',async()=>{
 const calls=[];assert.equal(await deliverOne(async(name)=>{calls.push(name);return name==='push_claim'?job:false},()=>assert.fail('No HTTP')),'cancelled')
 assert.deepEqual(calls,['push_claim','push_authorize'])
})
test('timeouts preserve uncertainty and result-acknowledgment failure stops instead of retrying',async()=>{
 const calls=[]
 const db=async(name,...args)=>{calls.push([name,...args]);return name==='push_claim'?job:name==='push_authorize'}
 await assert.rejects(deliverOne(db,async()=>({result:'uncertain',delay:30})),/PUSH_RESULT_UNCONFIRMED/)
 assert.equal(calls.filter(c=>c[0]==='push_claim').length,1)
 const controller=new AbortController();controller.abort();assert.equal(await deliverOne(async()=>job,()=>assert.fail('No send'),{signal:controller.signal}),'uncertain')
})
test('worker rejects wrong origins and keys before scheduling or sending',async()=>{
 for(const config of [{enabled:false},{enabled:true,origin:'https://production.invalid',public_key:keys.publicKey},{enabled:true,origin:'http://localhost:5173',public_key:'wrong'}]){
  await assert.rejects(runWorker(async name=>{assert.equal(name,'push_ready');return config},()=>assert.fail('No send'),keys.publicKey),/PUSH_CONFIGURATION_REJECTED/)
 }
})
test('fixed local SQL adapter never accepts arbitrary operations and requires exact 55 ledger',async()=>{
 const calls=[],command={file:'/fake/docker',args:['fixed'],cwd:'/fake',env:{PATH:'/fake'}}
 const db=databaseAdapter(command,migrations,(file,args,options)=>{calls.push({file,args,options});return{status:0,stdout:'true',stderr:''}})
 await assert.rejects(db('drop_table'));await assert.rejects(db('push_authorize',id(1)))
 assert.equal(await db('push_authorize',id(1),id(2)),true)
 assert.match(calls[0].options.input,/set local role push_delivery_backend/)
 assert.ok(calls[0].options.input.includes(JSON.stringify(approvedLedgers(migrations)[4])))
 assert.match(calls[0].options.input,/not production_enabled/)
})
test('explicit ledger accepts 51–55 only, with immutable pins and no scenario rewrite',()=>{
 assert.equal(createHash('sha256').update(sql).digest('hex'),pushMigration.sha256)
 for(const ledger of approvedLedgers(migrations))assert.equal(assertMigrationLedger(ledger,migrations),ledger.length)
 const last=structuredClone(approvedLedgers(migrations)[4]);last[54][2]='0'.repeat(64);assert.throws(()=>assertMigrationLedger(last,migrations))
 assert.throws(()=>assertMigrationLedger([...approvedLedgers(migrations)[4],['extra','other',null]],migrations))
})
test('private SQL security contract keeps browser access RPC-only and worker capabilities narrow',()=>{
 for(const table of ['notification_config','notification_preferences','push_subscriptions','notification_events','notification_deliveries','notification_view_leases','notification_message_windows'])assert.ok(sql.includes("'"+table+"'"))
 assert.match(sql,/enable row level security/);assert.match(sql,/revoke all on private\.%I from public,anon,authenticated,service_role,push_delivery_backend/)
 assert.match(sql,/session_user<>'postgres' or current_setting\('role'\)<>'push_delivery_backend'/)
 assert.match(sql,/private\.chat_notification_eligible\(v_event.conversation_id,v_event.user_id,v_subscription.session_id\)/)
 assert.match(sql,/create trigger push_message_event after insert on private.messages/)
 assert.match(sql,/create trigger push_match_event after update on private.matching_rounds/)
 assert.match(sql,/exception when others then raise warning 'P55_MESSAGE_INTENT_UNCONFIRMED'/)
 assert.doesNotMatch(sql,/grant .* on (?:table )?private\.messages|beta_initialize_clean|update private\.operational_boundary|alter policy/i)
})
test('message grouping, no replay, bounded leases/retries and expiry time zone are server-owned',()=>{
 for(const term of ["interval '5 minutes'",'p.enabled_since<=v_event.occurred_at','s.session_id','leased_until<=v_now',"state='uncertain'",'attempts<4',"time '18:00'","at time zone 'Europe/Bucharest'","v_now<v_due+interval '30 minutes'",'least(v_due+interval \'30 minutes\',v_match.expires_at)',"v_subscription.created_at<=v_event.occurred_at"])assert.ok(sql.includes(term),term)
 const expiry=sql.slice(sql.indexOf('create function private.push_tick'),sql.indexOf('create function private.push_allowed'))
 assert.doesNotMatch(expiry,/keep|let_go|vote/i)
 assert.match(sql,/delete from private.push_subscriptions where user_id=new.user_id/)
 assert.match(sql,/create trigger push_privacy after insert or update on private.account_deletions/)
 assert.match(sql,/P55_EXISTING_DEVICE_BINDINGS/)
})
test('status and click destinations reject unapproved fields and external redirects',()=>{
 const status={available:true,enabled:false,dismissed:false,public_key:keys.publicKey}
 assert.deepEqual(readNotificationStatus(status),status)
 assert.throws(()=>readNotificationStatus({...status,endpoint:job.endpoint}))
 assert.throws(()=>readNotificationStatus({...status,public_key:'bad'}))
 assert.equal(notificationDestination('/app/chat/'+id(1)),'/app/chat/'+id(1))
 for(const bad of ['https://evil.invalid','//evil.invalid','/app/chat/'+id(1)+'?token=private','/app/moderation','/app/chat/%2f'])assert.equal(notificationDestination(bad),'/app/today')
 const path='/app/notification/'+id(1);assert.equal(safeReturnPath(path),path);assert.equal(destinationWithReturnPath('/app/today',path),path)
 assert.equal(destinationWithReturnPath('/onboarding',path),'/onboarding')
 for(const bad of [path+'?url=evil',path+'#x','//evil.invalid'+path,'/%61pp/notification/'+id(1)])assert.equal(safeReturnPath(bad),null)
})
test('RPC status verifies the same user before and after reading; no direct table access',async()=>{
 let verifies=0,calls=0
 const client={auth:{async getUser(){verifies++;return{data:{user:{id:id(1)}},error:null}}},rpc(name){assert.equal(name,'get_my_notifications');calls++;return{async abortSignal(){return{data:{available:false,enabled:false,dismissed:false,public_key:null},error:null}}}},from(){assert.fail('RPC only')}}
 assert.equal((await notificationService(client,id(1)).status()).available,false);assert.equal(verifies,2);assert.equal(calls,1)
 await assert.rejects(notificationService(client,id(2)).status());assert.equal(calls,1)
})
test('device identity requires verified user and an exact Auth session; stale logout cannot remove new device',async()=>{
 const client={auth:{
  async getUser(){return {data:{user:{id:id(1)}}}},
  async getSession(){return {data:{session:{user:{id:id(1)},access_token:'x.'+Buffer.from(JSON.stringify({session_id:id(2)})).toString('base64url')+'.x'}}}}
 }}
 assert.deepEqual(await deviceIdentity(client,id(1)),{user:id(1),session:id(2)});await assert.rejects(deviceIdentity(client,id(3)))
 const before={window:globalThis.window,navigator:globalThis.navigator},descriptor=Object.getOwnPropertyDescriptor(globalThis,'navigator')
 try{
  globalThis.window={isSecureContext:true,Notification:{},PushManager:{}}
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{serviceWorker:{getRegistration(){assert.fail('Stale null state must not touch new account')}},locks:{request:(_name,fn)=>fn()}}})
  await reconcileDevice(client,null)
 }finally{globalThis.window=before.window;if(descriptor)Object.defineProperty(globalThis,'navigator',descriptor);else delete globalThis.navigator}
})
test('view leases serialize, stop on hidden/unauthorized state and revoke exact tab on disposal',async()=>{
 const calls=[];let active=true,tick
 const stop=startViewingLease(async(tab,value)=>{calls.push([tab,value])},()=>active,{visible:()=>true,subscribe:fn=>{tick=fn;return()=>{}},every:()=>()=>{},id:()=>id(8)})
 await flush();assert.deepEqual(calls,[[id(8),true]])
 active=false;tick();await flush();assert.deepEqual(calls.at(-1),[id(8),false])
 stop();await flush();assert.deepEqual(calls.at(-1),[id(8),false]);const count=calls.length;tick();await flush();assert.equal(calls.length,count)
})
function fakeWorker(){
 const handlers={},store=new Map(),shown=[],opened=[],closed=[]
 const indexedDB={open(){const request={};queueMicrotask(()=>{request.result={createObjectStore(){},close(){},transaction(){const tx={objectStore:()=>({get(key){const r={};queueMicrotask(()=>{r.result=structuredClone(store.get(key));r.onsuccess?.();queueMicrotask(()=>tx.oncomplete?.())});return r},put(value,key){store.set(key,structuredClone(value))}})};return tx}};request.onupgradeneeded?.();request.onsuccess?.()});return request}}
 const self={location:{origin:'https://example.invalid'},addEventListener:(name,fn)=>handlers[name]=fn,registration:{async showNotification(...args){shown.push(args)},async getNotifications(){return[{close(){closed.push(true)}}]}},clients:{async claim(){},async get(){return{id:'tab',url:'https://example.invalid/app/today'}},async matchAll(){return[]},async openWindow(url){opened.push(url)}}}
 runInNewContext(readFileSync(new URL('../public/sw.js',import.meta.url),'utf8'),{self,indexedDB,URL,Promise,Error})
 async function dispatch(kind,extra){let work;handlers[kind]({...extra,waitUntil(p){work=p}});await work}
 async function command(command,binding){let result;await dispatch('message',{source:{id:'tab'},ports:[{postMessage:v=>result=v}],data:{command,binding}});assert.equal(result.ok,true);return result.binding}
 return{handlers,shown,opened,closed,command,push:payload=>dispatch('push',{data:{json:()=>payload}}),click:data=>dispatch('notificationclick',{notification:{data,close(){}}})}
}
test('service worker displays only generic payloads, deduplicates and never handles fetch/cache',async()=>{
 const sw=fakeWorker();assert.equal(sw.handlers.fetch,undefined)
 await sw.command('set',{id:id(3),user:id(4),session:id(5),enabled:true})
 await sw.push({v:1,id:id(1),binding:id(3)});await sw.push({v:1,id:id(1),binding:id(3)})
 assert.equal(sw.shown.length,1);assert.equal(sw.shown[0][1].body,'Open Beyuno to check for updates.')
 await sw.push({v:1,id:id(6),binding:id(3),body:'private'});await sw.push({v:1,id:id(7),binding:id(8)})
 assert.equal(sw.shown.length,1)
 await sw.click({id:id(1),binding:id(3),url:'https://evil.invalid'})
 assert.deepEqual(sw.opened,['https://example.invalid/app/notification/'+id(1)])
})
test('logout/account switching drops queued old-account pushes and old clicks',async()=>{
 const sw=fakeWorker(),old={id:id(3),user:id(4),session:id(5),enabled:true}
 await sw.command('set',old);await sw.command('clear',old.id)
 await sw.push({v:1,id:id(1),binding:old.id});assert.equal(sw.shown.length,0)
 await sw.command('set',{id:id(6),user:id(7),session:id(8),enabled:true})
 const before=sw.closed.length;await sw.command('clear',old.id);assert.equal((await sw.command('get')).id,id(6));assert.equal(sw.closed.length,before)
 await sw.click({id:id(1),binding:old.id});assert.equal(sw.opened.length,0)
 await sw.push({v:1,id:id(9),binding:id(6)});assert.equal(sw.shown.length,1)
})
test('manifest is installable without private response caching; server packages stay out of browser imports',()=>{
 const manifest=JSON.parse(readFileSync(new URL('../public/manifest.webmanifest',import.meta.url),'utf8'))
 assert.equal(manifest.display,'standalone');assert.equal(manifest.scope,'/');assert.deepEqual(manifest.icons.map(i=>[i.sizes,i.purpose]),[['192x192','any'],['512x512','any'],['512x512','maskable']])
 const sw=readFileSync(new URL('../public/sw.js',import.meta.url),'utf8');assert.doesNotMatch(sw,/caches\.|fetch\(|importScripts|access_token|service_role/)
})
test('device enrollment binds only the verified session and preserves endpoint secrecy with fake native APIs',async()=>{
 const descriptor=Object.getOwnPropertyDescriptor(globalThis,'navigator'),previousWindow=globalThis.window,previousLocation=globalThis.location
 let binding=null,subscription=null,subscribed=0;const calls=[]
 const native={endpoint:job.endpoint,toJSON:()=>({endpoint:job.endpoint,keys:{p256dh:job.p256dh,auth:job.auth}}),async unsubscribe(){subscription=null;return true}}
 const registration={scope:'https://example.invalid/',active:{scriptURL:'https://example.invalid/sw.js',postMessage(data,ports){
  if(data.command==='set')binding=structuredClone(data.binding)
  if(data.command==='clear'&&binding?.id===data.binding)binding=null
  ports[0].postMessage({ok:true,binding})
 }},pushManager:{async getSubscription(){return subscription},async subscribe(options){subscribed++;assert.equal(options.userVisibleOnly,true);subscription=native;return native}}}
 const client={auth:{async getUser(){return{data:{user:{id:id(4)}}}},async getSession(){return{data:{session:{user:{id:id(4)},access_token:'x.'+Buffer.from(JSON.stringify({session_id:id(5)})).toString('base64url')+'.x'}}}}},rpc(name,args){calls.push([name,args]);return{async abortSignal(){return{data:name==='register_my_push'?{binding:args.p_binding}:{available:true,enabled:name==='set_my_notifications',dismissed:false,public_key:keys.publicKey},error:null}}}}}
 try{
  globalThis.window={isSecureContext:true,PushManager:{},Notification:{}}
  globalThis.location={origin:'https://example.invalid'}
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks:{request:(_name,fn)=>fn()},serviceWorker:{async getRegistration(){return registration}}}})
  await assert.rejects(enableDevice(client,id(9),Promise.resolve('granted')));assert.equal(subscribed,0)
  await assert.rejects(enableDevice(client,id(4),Promise.resolve('denied')));assert.equal(subscribed,0)
  await enableDevice(client,id(4),Promise.resolve('granted'))
  assert.equal(subscribed,1);assert.equal(binding.user,id(4));assert.equal(binding.session,id(5));assert.equal(binding.enabled,true)
  assert.equal(Object.keys(binding).sort().join(','),'enabled,id,session,user')
  assert.deepEqual(calls.map(c=>c[0]),['get_my_notifications','register_my_push','set_my_notifications'])
  await enableDevice(client,id(4),Promise.resolve('granted'));assert.equal(subscribed,1)
 }finally{globalThis.window=previousWindow;globalThis.location=previousLocation;if(descriptor)Object.defineProperty(globalThis,'navigator',descriptor);else delete globalThis.navigator}
})
test('own-data export accepts only non-secret notification preferences and bounded device count',async()=>{
 const {validatePersonalExport}=await loadTs('../src/privacy/privacy-service.ts')
 const value={format:'beyuno-personal-data-v1',generated_at:new Date(now).toISOString(),account:{id:id(1)},profile:null,preferences:null,interests:null,participation:null,disclosure:null,photos:[],legal_acceptances:[],sent_messages:[],access_request_required_for:[],contact_status:'pending',notifications:{enabled:true,dismissed:false,subscribed_devices:2}}
 assert.equal(validatePersonalExport(value,id(1)),value)
 assert.throws(()=>validatePersonalExport({...value,notifications:{...value.notifications,endpoint:job.endpoint}},id(1)))
 assert.throws(()=>validatePersonalExport({...value,notifications:{...value.notifications,subscribed_devices:-1}},id(1)))
})
test('device display observes only verified own-session subscription metadata without enrollment or writes',async()=>{
 const descriptor=Object.getOwnPropertyDescriptor(globalThis,'navigator'),oldLocation=globalThis.location
 let binding={id:id(3),user:id(4),session:id(5),enabled:false},subscription={endpoint:'PRIVATE_ENDPOINT_NOT_RETURNED'},commands=[]
 const registration={scope:'https://example.invalid/',active:{scriptURL:'https://example.invalid/sw.js',postMessage(data,ports){commands.push(data.command);assert.equal(data.command,'get');ports[0].postMessage({ok:true,binding})}},pushManager:{async getSubscription(){return subscription}}}
 const client={auth:{async getUser(){return{data:{user:{id:id(4)}}}},async getSession(){return{data:{session:{user:{id:id(4)},access_token:'x.'+Buffer.from(JSON.stringify({session_id:id(5)})).toString('base64url')+'.x'}}}}},rpc(){assert.fail('No RPC from device display')}}
 try{
  globalThis.location={origin:'https://example.invalid'}
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{serviceWorker:{async getRegistration(){return registration},register(){assert.fail('No registration')}}}})
  assert.equal(await readDeviceSubscription(client,id(4)),'subscribed')
  binding={...binding,session:id(9)};assert.equal(await readDeviceSubscription(client,id(4)),'other_session')
  binding=null;assert.equal(await readDeviceSubscription(client,id(4)),'other_session')
  subscription=null;assert.equal(await readDeviceSubscription(client,id(4)),'not_subscribed')
  registration.active.scriptURL='https://example.invalid/unknown.js';await assert.rejects(readDeviceSubscription(client,id(4)))
  await assert.rejects(readDeviceSubscription(client,id(9)))
  assert.deepEqual(commands,['get','get','get','get'])
 }finally{globalThis.location=oldLocation;if(descriptor)Object.defineProperty(globalThis,'navigator',descriptor);else delete globalThis.navigator}
})
test('existing disposable validator extension remains explicit, source-pinned and atomic without a live SQL path',async()=>{
 const {disposableUpgrade,validate55,pushCategories}=await import('../scripts/push/disposable.mjs')
 const input=disposableUpgrade(sql,migrations)
 assert.match(input,/P55_START_LEDGER/);assert.match(input,/P55_END_LEDGER/)
 assert.ok(input.indexOf('insert into supabase_migrations')<input.lastIndexOf('commit;'))
 assert.throws(()=>disposableUpgrade(sql+' ',migrations),/P55_SOURCE_CHANGED/)
 const stages=[],bodies=[]
 const result=await validate55({migrations,stage:s=>stages.push(s),sql:body=>{bodies.push(body);return bodies.length===1?'':pushCategories.map(s=>'P55_PASS_'+s).join('\n')+'\nP55_SQL_TESTS_PASSED'}})
 assert.equal(result.tests.length,4);assert.equal(stages.length,2);assert.equal(bodies.length,2)
 assert.match(bodies[1],/o.mode='contract_test'/)
 const runner=readFileSync(new URL('../scripts/validate-privacy-disposable.mjs',import.meta.url),'utf8')
 assert.match(runner,/if\(push55\)realtime54=true/);assert.match(runner,/--push55/)
 await assert.rejects(validate55({migrations,stage(){},sql:()=> 'P55_SQL_TESTS_PASSED'}),/P55_TEST_CATEGORY_MISSING/)
})
test('an idle SQL NULL is emitted as JSON null so the worker waits instead of stopping',async()=>{
 const db=databaseAdapter({file:'/fake',args:[],cwd:'/fake',env:{}},migrations,(_file,_args,options)=>{
  assert.match(options.input,/coalesce\(to_jsonb\(private.push_claim\(\)\),'null'::jsonb\)/)
  return{status:0,stdout:'null\n'}
 })
 assert.equal(await deliverOne(db,()=>assert.fail('Idle never sends')),'idle')
})

test('worker transport rejects ambient TLS weakening and proxy overrides before requests',()=>{
 assertPushEnvironment({})
 for(const key of ['HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','NODE_USE_ENV_PROXY','NODE_TLS_REJECT_UNAUTHORIZED','NODE_EXTRA_CA_CERTS','SSL_CERT_FILE'])assert.throws(()=>assertPushEnvironment({[key]:'private-value'}),/PUSH_TRANSPORT_OVERRIDE_REJECTED/)
})
