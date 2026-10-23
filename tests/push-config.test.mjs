// Offline crypto/file/config fakes only; no Docker, SQL, subscriptions or delivery.
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,chmodSync,symlinkSync,linkSync,unlinkSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {spawnSync} from 'node:child_process'
import webpush from 'web-push'
import {loadPushKeys,pushDependencyInfo,localDevelopmentSubject} from '../scripts/push/config.mjs'
import {loadTs} from './load-ts.mjs'
const {readNotificationStatus}=await loadTs('../src/notifications/notification-service.ts')
const root=resolve(new URL('../',import.meta.url).pathname)
function fixture(){
 const dir=mkdtempSync(join(tmpdir(),'beyuno-push-config-test-')),file=join(dir,'vapid.json')
 const keys={...webpush.generateVAPIDKeys(),subject:localDevelopmentSubject}
 writeFileSync(file,JSON.stringify(keys),{mode:0o600,flag:'wx'})
 return{dir,file,keys,close:()=>rmSync(dir,{recursive:true,force:true})}
}
test('installed pinned Web Push matches package/lock and current supported Node',()=>{
 const info=pushDependencyInfo();assert.equal(info.web_push,'3.6.7');assert.equal(info.node,process.version)
})
test('shared worker loader accepts only canonical private owner-only files outside Git',async()=>{
 const f=fixture()
 try{assert.deepEqual(await loadPushKeys(f.file),f.keys);await assert.rejects(loadPushKeys(root+'/package.json'));await assert.rejects(loadPushKeys(f.dir+'/./vapid.json'))}finally{f.close()}
})
test('directory/file permissions, hardlinks and symlinks fail closed',async()=>{
 const f=fixture()
 try{
  chmodSync(f.file,0o644);await assert.rejects(loadPushKeys(f.file));chmodSync(f.file,0o600)
  chmodSync(f.dir,0o755);await assert.rejects(loadPushKeys(f.file));chmodSync(f.dir,0o700)
  const alias=join(f.dir,'alias.json');symlinkSync(f.file,alias);await assert.rejects(loadPushKeys(alias));unlinkSync(alias)
  linkSync(f.file,alias);await assert.rejects(loadPushKeys(f.file));unlinkSync(alias)
  assert.deepEqual(await loadPushKeys(f.file),f.keys)
 }finally{f.close()}
})
test('malformed key files and mismatched pairs never validate',async()=>{
 const f=fixture()
 try{
  for(const text of ['PRIVATE_SENTINEL_NOT_JSON',JSON.stringify({...f.keys,privateKey:Buffer.alloc(32,1).toString('base64url')}),JSON.stringify({...f.keys,extra:'PRIVATE_SENTINEL'})]){
   writeFileSync(f.file,text);await assert.rejects(loadPushKeys(f.file))
  }
 }finally{f.close()}
})
test('standard VAPID signing and encrypted request construction work without sending HTTP',()=>{
 const keys={...webpush.generateVAPIDKeys(),subject:localDevelopmentSubject},peer=webpush.generateVAPIDKeys()
 const request=webpush.generateRequestDetails({endpoint:'https://fcm.googleapis.com/send/offline-fixture',keys:{p256dh:peer.publicKey,auth:Buffer.alloc(16,1).toString('base64url')}},'{"v":1}',{vapidDetails:keys,TTL:60,contentEncoding:'aes128gcm'})
 assert.equal(request.method,'POST');assert.ok(Buffer.isBuffer(request.body));assert.equal(request.headers['Content-Encoding'],'aes128gcm');assert.ok(request.headers.Authorization)
})
function check(file,patch={}){
 return spawnSync(process.execPath,['scripts/push-notifications.mjs','--check-config',file],{cwd:root,env:{PATH:'/usr/bin:/bin',HOME:'/home/developer',...patch},encoding:'utf8',stdio:['ignore','pipe','pipe']})
}
test('configuration-only CLI works without a TTY and never starts runtime, DB or scheduling',()=>{
 const f=fixture()
 try{
  const r=check(f.file);assert.equal(r.status,0)
  const report=JSON.parse(r.stdout);assert.equal(report.code,'PUSH_LOCAL_CONFIG_VERIFIED');assert.equal(report.database,'not_accessed');assert.equal(report.runtime,'not_inspected');assert.equal(report.scheduler,'not_started');assert.equal(report.external_notifications,'not_dispatched')
  assert.ok(!r.stdout.includes(f.keys.privateKey)&&!r.stdout.includes(f.keys.publicKey));assert.equal(r.stderr,'')
  const code=readFileSync(root+'/scripts/push-notifications.mjs','utf8')
  const branch=code.slice(code.indexOf(" if(args[0]==='--check-config'){"),code.indexOf('\n localInvocation();'))
  assert.doesNotMatch(branch,/inspectFresh\(|databaseAdapter\(|runWorker\(|createSender\(/)
  assert.match(code,/localInvocation\(\);assertPushEnvironment/)
 }finally{f.close()}
})
test('configuration-only CLI sanitizes rejected contact, corrupt secrets and transport overrides',()=>{
 const f=fixture()
 try{
  writeFileSync(f.file,'PRIVATE_SENTINEL_CORRUPT_CONFIG')
  let r=check(f.file);assert.equal(r.status,1);assert.ok(!r.stderr.includes('PRIVATE_SENTINEL'));assert.equal(r.stdout,'')
  writeFileSync(f.file,JSON.stringify({...f.keys,subject:'https://example.invalid/owner-not-approved-here'}))
  r=check(f.file);assert.equal(r.status,1);assert.ok(!r.stderr.includes('owner-not-approved'))
  writeFileSync(f.file,JSON.stringify(f.keys))
  for(const env of [{NODE_TLS_REJECT_UNAUTHORIZED:'0'},{HTTP_PROXY:'PRIVATE_SENTINEL'},{DEBUG:'PRIVATE_SENTINEL'},{DOCKER_HOST:'tcp://remote.invalid'}]){
   r=check(f.file,env);assert.equal(r.status,1);assert.equal(r.stdout,'');assert.ok(!r.stderr.includes('PRIVATE_SENTINEL'))
  }
 }finally{f.close()}
})
test('Vite public key pin cannot activate disabled push or replace the server key',()=>{
 const keys=webpush.generateVAPIDKeys(),other=webpush.generateVAPIDKeys(),disabled={available:false,enabled:false,dismissed:false,public_key:null}
 assert.deepEqual(readNotificationStatus(disabled,keys.publicKey),disabled)
 const enabled={...disabled,available:true,public_key:keys.publicKey}
 assert.deepEqual(readNotificationStatus(enabled,keys.publicKey),enabled)
 assert.throws(()=>readNotificationStatus(enabled,other.publicKey));assert.throws(()=>readNotificationStatus(disabled,'invalid'))
 assert.deepEqual(readNotificationStatus(enabled),enabled)
})
