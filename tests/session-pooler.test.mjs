import {privacyReleaseLedgers} from '../scripts/serverless/ledger.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {TLSSocket} from 'node:tls'
import {readFile} from 'node:fs/promises'
import {databaseEndpoint,databaseTrust,sessionHost,project,scramClientClass} from '../scripts/serverless/postgres.mjs'
import {hostedConfig} from '../scripts/hosted-matching/transport.mjs'
import {galleryConfig} from '../scripts/serverless/gallery.mjs'
import {ingressConfig} from '../scripts/photo-ingress/runtime.mjs'
import {runMatchingTick} from '../scripts/serverless/matching.mjs'
import {iterateMatching} from '../scripts/matching-iteration.mjs'
import {cloudPrivacyConfig} from '../scripts/account-privacy/cloud.mjs'
const ca=await readFile(new URL('../netlify/certs/supabase-prod-ca.pem',import.meta.url),'utf8')
const users=['beyuno_matching_edge_login','beyuno_matching_login','beyuno_photo_login','beyuno_ingress_login','beyuno_ingress_cleanup_login']
for(const user of users)test(`exact Session Pooler wire username: ${user}`,()=>{
 const config={host:sessionHost,user:user+'.'+project,mode:'session'}
 assert.deepEqual(databaseEndpoint(config,user),{host:sessionHost,user:config.user,port:5432,database:'postgres'})
 for(const patch of [{user},{user:'postgres.'+project},{host:'foreign.invalid'},{port:6543},{mode:'transaction'},{mode:'direct'}])assert.throws(()=>databaseEndpoint({...config,...patch},user))
})
test('only pinned currently valid public CA is accepted for session mode',()=>{
 assert.equal(databaseTrust(ca,'session'),ca)
 for(const value of ['PRIVATE KEY',ca+'\n','-----BEGIN CERTIFICATE-----\nwrong\n-----END CERTIFICATE-----'])assert.throws(()=>databaseTrust(value,'session'))
})
test('privacy read-only configuration uses Session Pooler without requiring Auth/Storage secrets or unblocking erasure',async()=>{
 const c=await cloudPrivacyConfig({BEYUNO_PRIVACY_DB_HOST:sessionHost,BEYUNO_PRIVACY_DB_USER:'beyuno_privacy_login.'+project,BEYUNO_PRIVACY_DB_CONNECTION_MODE:'session',BEYUNO_PRIVACY_DB_PASSWORD:'synthetic-password-only'},'--inspect')
 assert.equal(c.db.user,'beyuno_privacy_login.'+project);assert.equal(c.db.ssl.ca,ca);assert.equal(c.db.ssl.rejectUnauthorized,true)
})
const env={BEYUNO_MATCHING_HOST:sessionHost,BEYUNO_MATCHING_USER:users[0]+'.'+project,BEYUNO_MATCHING_PASSWORD:'A'.repeat(43),BEYUNO_MATCHING_CONNECTION_MODE:'session',
 BEYUNO_PHOTO_FUNCTIONS_ENABLED:'owner-approved',BEYUNO_PHOTO_DB_HOST:sessionHost,BEYUNO_PHOTO_DB_USER:users[1]+'.'+project,BEYUNO_PHOTO_DB_PASSWORD:'B'.repeat(43),BEYUNO_PHOTO_DB_CONNECTION_MODE:'session',BEYUNO_PHOTO_STORAGE_SECRET_KEY:'sb_secret_synthetic',BEYUNO_PHOTO_PUBLISHABLE_KEY:'sb_publishable_synthetic',
 BEYUNO_INGRESS_ENABLED:'owner-approved',BEYUNO_INGRESS_DB_HOST:sessionHost,BEYUNO_INGRESS_DB_USER:users[2]+'.'+project,BEYUNO_INGRESS_DB_PASSWORD:'C'.repeat(43),BEYUNO_INGRESS_CLEANUP_DB_USER:users[3]+'.'+project,BEYUNO_INGRESS_CLEANUP_DB_PASSWORD:'D'.repeat(43),BEYUNO_INGRESS_DB_CONNECTION_MODE:'session',BEYUNO_INGRESS_STORAGE_SECRET_KEY:'sb_secret_synthetic',BEYUNO_INGRESS_PUBLISHABLE_KEY:'sb_publishable_synthetic',BEYUNO_INGRESS_KEK:'a'.repeat(64)}
for(const [name,configure,user] of [['matching',hostedConfig,users[0]],['gallery',galleryConfig,users[1]],['ingress',e=>ingressConfig(e),users[2]],['cleanup',e=>ingressConfig(e,true),users[3]]])test(`${name} uses packaged pinned CA and qualified wire identity without opening sockets`,async()=>{
 const value=await configure(env),db=value.db??value
 assert.equal(db.host,sessionHost);assert.equal(db.port,5432);assert.equal(db.user,user+'.'+project)
 assert.equal(db.ssl.ca,ca);assert.equal(db.ssl.servername,sessionHost);assert.equal(db.ssl.rejectUnauthorized,true)
 for(const patch of [{PGOPTIONS:'-c role=postgres'},{NODE_EXTRA_CA_CERTS:'/untrusted'},{HTTPS_PROXY:'https://untrusted'}])await assert.rejects(configure({...env,...patch}))
})
class Raw extends EventEmitter{
 constructor(config){super();this.config=config;this.connection=new EventEmitter();this.connection.stream=Object.assign(Object.create(TLSSocket.prototype),{encrypted:true,authorized:true,servername:sessionHost,destroy(){}})}
 connect(callback){this.connection.emit('authenticationSASL',{mechanisms:['SCRAM-SHA-256']});this.password().then(()=>{this.connection.emit('authenticationSASLFinal');callback()}).catch(callback)}
}
const strictConfig={host:sessionHost,password:'fake-only',ssl:{ca,rejectUnauthorized:true,servername:sessionHost}}
test('SCRAM client supports Promise and pool callback paths without weakening TLS',async()=>{
 const Client=scramClientClass(Raw)
 await new Client(strictConfig).connect()
 await new Promise((resolve,reject)=>new Client(strictConfig).connect(e=>e?reject(e):resolve()))
 const c=new Client(strictConfig);c.connection.stream.authorized=false;await assert.rejects(c.connect())
 const d=new Client(strictConfig);d.connection.stream.servername=null;await d.connect()
})
for(const auth of ['authenticationMD5Password','authenticationCleartextPassword','trust'])test(`SCRAM never releases password or accepts ${auth}`,async()=>{
 class Downgrade extends Raw{connect(callback){this.connection.emit(auth,{});if(auth==='trust')callback();else this.password().then(()=>callback(),callback)}}
 const Client=scramClientClass(Downgrade);await assert.rejects(new Client(strictConfig).connect())
})
test('strict TLS configuration cannot be replaced by the informational servername property',()=>{
 const Client=scramClientClass(Raw)
 for(const ssl of [undefined,true,{...strictConfig.ssl,rejectUnauthorized:false},{...strictConfig.ssl,servername:'wrong.invalid'},{...strictConfig.ssl,ca:''},{...strictConfig.ssl,checkServerIdentity:()=>{}},{...strictConfig.ssl,secureContext:{}}])assert.throws(()=>new Client({...strictConfig,ssl}),/DATABASE_STRICT_TLS_REQUIRED/)
})
function tickDeps(iterate){
 class Fake extends EventEmitter{async connect(){}async end(){}async query(sql){if(sql.startsWith('select version,name,')){
  return {rows:privacyReleaseLedgers().at(-1).map(([version,name,hash])=>({version,name,hash}))}}
 return {rows:[{verified:true}],command:sql}}}
 return {ClientClass:Fake,configure:async()=>({}),iterate}
}
test('publication approval alone cannot start matching',async()=>{
 const r=await runMatchingTick({BEYUNO_MATCHING_PUBLICATION_ENABLED:'owner-approved'},tickDeps(()=>assert.fail('must remain disabled')))
 assert.equal(r.status,'disabled')
})
test('future publication path still requires both flags and the existing DB-authorized backend',async()=>{
 const r=await runMatchingTick({BEYUNO_MATCHING_ENABLED:'owner-approved',BEYUNO_MATCHING_PUBLICATION_ENABLED:'owner-approved'},tickDeps(async options=>{
  assert.equal(options.root,null);assert.equal(options.release,true);return {status:'completed',pair_count:2}
 }))
 assert.deepEqual(r,{status:'completed',pair_count:2,publication:'committed'})
})
test('uncertain future publication is reported honestly and never automatically replayed',async()=>{
 let tries=0
 const r=await runMatchingTick({BEYUNO_MATCHING_ENABLED:'owner-approved',BEYUNO_MATCHING_PUBLICATION_ENABLED:'owner-approved'},tickDeps(async()=>{tries++;throw Error('secret')}))
 assert.equal(tries,1);assert.equal(r.publication,'unconfirmed');assert.doesNotMatch(JSON.stringify(r),/secret/)
})
test('real iteration publishes only DB-returned ownership after admission; closed admission blocks it',async()=>{
 const ready={status:'ready',admission_open:true,round_id:'round',worker:'worker',generation:7,fence:9,request_id:'request'},calls=[]
 const backend={tick:async()=>ready,publish:async(...args)=>{calls.push(args);return {status:'completed',pair_count:2}}}
 assert.equal((await iterateMatching({backend,release:true})).status,'completed')
 assert.deepEqual(calls,[['round','worker',7,9,'request']])
 ready.admission_open=false
 assert.equal((await iterateMatching({backend,release:true})).status,'prepared')
 assert.equal(calls.length,1)
})
