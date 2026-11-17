import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {readFile} from 'node:fs/promises'
import {hostedPrivacy,parseCloudPrivacy} from '../scripts/hosted-privacy.mjs'
import {cloudPrivacyConfig,createCloudPrivacyDatabase,createCloudPrivacyAuth,createManagedErasureGate,createScopedStorageErasure} from '../scripts/account-privacy/cloud.mjs'
import {approvedBackendLedgers} from '../scripts/serverless/ledger.mjs'
const id='00000000-0000-4000-8000-000000000001',user='00000000-0000-4000-8000-000000000002'
const key='00000000-0000-4000-8000-000000000003.jpg',other='00000000-0000-4000-8000-000000000004'
const config={db:{},authKey:'sb_secret_auth_fake',storageKey:'sb_secret_storage_fake'}
function fixture(objects=[]){
  const job={request:id,user,state:'queued',objects,quarantine_debt:false},clients=[],calls=[],locks=new Set()
  let finished=0,failFinish=false,failCommit=false,identity=true,auth=async()=>new Response('{}')
  class Fake extends EventEmitter{
    held=null
    constructor(){super();clients.push(this)}
    async connect(){}
    async end(){if(this.held)locks.delete(this.held);this.closed=true}
    async query(sql,args){
      calls.push({sql,args})
      if(sql.startsWith('select version,name,'))return {rows:approvedBackendLedgers().find(prefix=>prefix.length===66).map(([version,name,hash])=>({version,name,hash}))}
      if(sql.startsWith('select current_database'))return {rows:[{verified:identity}]}
      if(sql.includes('pg_try_advisory_lock')){const busy=locks.has(args[0]);if(!busy){this.held=args[0];locks.add(this.held)}return {rows:[{locked:!busy}]}}
      if(sql.includes('private.privacy_job('))return {rows:[{value:structuredClone(job)}]}
      if(sql.includes('private.privacy_finish_operational(')){
        if(failFinish)throw Object.assign(Error('private database content'),{code:'PT409'})
        finished++;job.state='retention_review';return {rows:[{value:{state:job.state,erasure_complete:false}}]}
      }
      if(sql==='COMMIT'&&failCommit)throw Error('private details')
      return {command:sql,rows:[]}
    }
  }
  const requests=[]
  const options={ClientClass:Fake,configure:async()=>config,request:async(url,o)=>{requests.push({url,o});return auth(url,o)}}
  return {job,clients,calls,requests,options,Fake,get finished(){return finished},failFinish(v=true){failFinish=v},failCommit(){failCommit=true},denyIdentity(){identity=false},auth(fn){auth=fn}}
}
test('only exact bounded request commands are accepted; no force/evidence bypass or arbitrary user',()=>{
  assert.equal(parseCloudPrivacy(['--process',id]).request,id)
  for(const args of [[],['--process',user,'--force'],['--cleanup',id],['--inspect','invalid'],['--process',id,'--accept-404']])assert.throws(()=>parseCloudPrivacy(args))
})
test('configuration pins project/TLS/dedicated role and separates privileged provider keys',async()=>{
  const env={BEYUNO_PRIVACY_DB_HOST:'db.exampleprojectrefabc.supabase.co',BEYUNO_PRIVACY_DB_USER:'beyuno_privacy_login',
    BEYUNO_PRIVACY_DB_PASSWORD:'fake_test_password_123456',BEYUNO_PRIVACY_DB_CA_FILE:'/run/secrets/ca.pem',
    BEYUNO_PRIVACY_AUTH_SECRET_KEY:config.authKey,BEYUNO_PRIVACY_STORAGE_SECRET_KEY:config.storageKey}
  const c=await cloudPrivacyConfig(env,'--process',async()=> '-----BEGIN CERTIFICATE-----\nfake\n-----END CERTIFICATE-----')
  assert.equal(c.db.ssl.rejectUnauthorized,true);assert.equal(c.db.port,5432)
  for(const patch of [{BEYUNO_PRIVACY_DB_HOST:'127.0.0.1'},{BEYUNO_PRIVACY_DB_USER:'postgres'},{PGOPTIONS:'role=postgres'},
    {NODE_TLS_REJECT_UNAUTHORIZED:'0'},{BEYUNO_PRIVACY_STORAGE_SECRET_KEY:config.authKey}])await assert.rejects(cloudPrivacyConfig({...env,...patch},'--process'))
  assert.ok(await cloudPrivacyConfig({...env,BEYUNO_PRIVACY_AUTH_SECRET_KEY:undefined,BEYUNO_PRIVACY_STORAGE_SECRET_KEY:undefined},'--inspect',async()=> '-----BEGIN CERTIFICATE-----\nfake\n-----END CERTIFICATE-----'))
})
test('read-only inspection returns counts/state only, no provider calls, locks or SQL writes',async()=>{
  const f=fixture([{key,verified:false}])
  const result=await hostedPrivacy(['--inspect',id],{},f.options)
  assert.deepEqual(result,{state:'queued',owned_objects:1,erasure_evidence:'unavailable',mutation:'not_dispatched',erasure_complete:false})
  assert.equal(f.requests.length,0);assert.equal(f.finished,0)
  assert.ok(f.calls.some(c=>c.sql==='BEGIN READ ONLY'));assert.ok(!f.calls.some(c=>c.sql==='COMMIT'||c.sql.includes('pg_try_advisory_lock')))
  assert.ok(f.clients[0].closed);assert.doesNotMatch(JSON.stringify(result),new RegExp(user+'|'+id+'|'+key))
})
test('all photo-bearing jobs fail before Auth/Storage dispatch, even if previously marked verified',async()=>{
  for(const verified of [false,true]){
    const f=fixture([{key,verified}])
    await assert.rejects(hostedPrivacy(['--process',id],{},f.options),/CLOUD_ERASURE_EVIDENCE_UNAVAILABLE/)
    assert.equal(f.requests.length,0);assert.equal(f.finished,0);assert.equal(f.job.state,'queued')
    assert.ok(!f.calls.some(c=>c.sql.includes('privacy_object_verified(')))
  }
})
test('zero-photo deletion reuses Auth soft deletion and final SQL, never claims complete erasure',async()=>{
  const f=fixture()
  const result=await hostedPrivacy(['--process',id],{},f.options)
  assert.deepEqual(result,{state:'retention_review',erasure_complete:false});assert.equal(f.finished,1)
  assert.equal(f.requests.length,1);const {url,o}=f.requests[0]
  assert.equal(url,`https://exampleprojectrefabc.supabase.co/auth/v1/admin/users/${user}`)
  assert.deepEqual(JSON.parse(o.body),{should_soft_delete:true});assert.equal(o.headers.apikey,config.authKey)
  assert.equal(o.headers.Authorization,undefined);assert.equal(o.redirect,'error')
  const finish=f.calls.find(c=>c.sql.includes('privacy_finish_operational('));assert.deepEqual(finish.args,[id])
})
test('quarantine-only deletion is blocked before Auth, Storage or final SQL even without gallery assets',async()=>{
  const f=fixture();f.job.quarantine_debt=true
  const report=await hostedPrivacy(['--inspect',id],{},f.options)
  assert.equal(report.erasure_evidence,'unavailable');assert.equal(report.owned_objects,0)
  await assert.rejects(hostedPrivacy(['--process',id],{},f.options),/privacy_quarantine_erasure_unconfirmed/)
  assert.equal(f.requests.length,0);assert.equal(f.finished,0);assert.equal(f.job.state,'queued')
  const gate=createManagedErasureGate(()=>f.job)
  await assert.rejects(gate.ready(),/CLOUD_ERASURE_EVIDENCE_UNAVAILABLE/)
  await assert.rejects(createCloudPrivacyAuth(config.authKey,()=>f.job,async()=>{throw Error('must not dispatch')}).softDelete(user),/CLOUD_PRIVACY_SCOPE_REJECTED/)
})
test('malformed quarantine scope cannot be interpreted as no photo debt',async()=>{
  const f=fixture();f.job.quarantine_debt='false'
  await assert.rejects(hostedPrivacy(['--process',id],{},f.options),/privacy_quarantine_scope_rejected/)
  assert.equal(f.requests.length,0);assert.equal(f.finished,0)
})
test('Auth failure leaves durable request queued and prevents finalization; no automatic retry',async()=>{
  const f=fixture();f.auth(async()=>new Response(null,{status:503}))
  await assert.rejects(hostedPrivacy(['--process',id],{},f.options),/CLOUD_AUTH_ERASURE_UNCONFIRMED/)
  assert.equal(f.requests.length,1);assert.equal(f.finished,0);assert.equal(f.job.state,'queued')
})
test('lost Auth acknowledgment and final-SQL conflict remain recoverable by explicit reinvocation',async()=>{
  const f=fixture();f.auth(async()=>{throw Error('connection response lost')})
  await assert.rejects(hostedPrivacy(['--process',id],{},f.options));assert.equal(f.finished,0)
  f.auth(async()=>new Response('{}'));f.failFinish()
  await assert.rejects(hostedPrivacy(['--process',id],{},f.options),/database_PT409/)
  assert.equal(f.job.state,'queued');assert.equal(f.requests.length,2)
  f.failFinish(false)
  assert.equal((await hostedPrivacy(['--process',id],{},f.options)).state,'retention_review')
  assert.equal(f.finished,1);assert.equal(f.requests.length,3)
})
test('Auth success without independent session-erasure confirmation cannot complete operational deletion',async()=>{
  const f=fixture();f.failFinish() // Models final SQL rejecting retained sessions/tokens.
  await assert.rejects(hostedPrivacy(['--process',id],{},f.options),/database_PT409/)
  assert.equal(f.requests.length,1);assert.equal(f.finished,0);assert.equal(f.job.state,'queued')
  assert.ok(f.calls.some(c=>c.sql==='ROLLBACK'))
})
test('session advisory lock rejects concurrent processing of the same request',async()=>{
  const f=fixture();let resume,entered
  const started=new Promise(r=>{entered=r})
  f.auth(()=>{entered();return new Promise(r=>{resume=()=>r(new Response('{}'))})})
  const first=hostedPrivacy(['--process',id],{},f.options);await started
  await assert.rejects(hostedPrivacy(['--process',id],{},f.options),/CLOUD_PRIVACY_REQUEST_BUSY/)
  assert.equal(f.requests.length,1);resume();await first;assert.equal(f.finished,1)
})
test('scope mismatches and malformed object ledgers never dispatch provider mutations',async()=>{
  for(const patch of [{request:other},{user:null},{objects:[{key:'../foreign.jpg',verified:false}]},{objects:[{key,verified:false},{key,verified:true}]}]){
    const f=fixture();Object.assign(f.job,patch)
    await assert.rejects(hostedPrivacy(['--process',id],{},f.options));assert.equal(f.requests.length,0)
  }
})
test('narrow SQL adapter rejects other requests, object verification and arbitrary operations',async()=>{
  const f=fixture(),client=new f.Fake(),db=createCloudPrivacyDatabase(client,id);await db.check()
  for(const [name,args] of [['privacy_job',[other]],['privacy_object_verified',[id,key]],['delete_account',[id]],['privacy_finish_operational',[id]]])await assert.rejects(db.call(name,...args))
  assert.ok(!f.calls.some(c=>c.sql.includes('privacy_finish_operational(')))
  const sql=f.calls.find(c=>c.sql.startsWith('select current_database')).sql;assert.match(sql,/count\(\*\)=cardinality\(\$3::text\[\]\)/);assert.match(sql,/has_table_privilege/);assert.match(sql,/not m.inherit_option/)
})
test('erasure dossier is read-only and exposes only counts, uncertainty and evidence requirements',async()=>{
 const f=fixture([{key,verified:true}]);f.job.quarantine_debt=true
 const result=await hostedPrivacy(['--inspect-erasure',id],{},f.options)
 assert.equal(result.gallery_objects,1);assert.equal(result.previously_recorded_verified,1)
 assert.equal(result.operational_processing,'blocked_pending_provider_evidence');assert.equal(result.erasure_complete,false)
 assert.doesNotMatch(JSON.stringify(result),new RegExp(user+'|'+id+'|'+key+'|sb_secret'))
 assert.equal(f.requests.length,0);assert.equal(f.finished,0)
 assert.ok(!f.calls.some(c=>c.sql==='COMMIT'||c.sql.includes('pg_try_advisory_lock')))
})
test('privacy identity cannot pass an unknown migration prefix before request/provider access',async()=>{
 const f=fixture(),client=new f.Fake(),query=client.query.bind(client)
 client.query=(sql,args)=>sql.startsWith('select version,name,')?Promise.resolve({rows:[]}):query(sql,args)
 const db=createCloudPrivacyDatabase(client,id)
 await assert.rejects(db.check());assert.ok(!f.calls.some(c=>c.sql.startsWith('select current_database')))
 await assert.rejects(db.call('privacy_job',id));assert.equal(f.requests.length,0)
})
test('unknown COMMIT outcome poisons adapter and blocks any subsequent SQL dispatch',async()=>{
  const f=fixture(),client=new f.Fake(),db=createCloudPrivacyDatabase(client,id);await db.check();await db.lock();await db.call('privacy_job',id)
  f.failCommit();await assert.rejects(db.call('privacy_finish_operational',id),/CLOUD_PRIVACY_DATABASE_UNCONFIRMED/)
  const n=f.calls.length;await assert.rejects(db.call('privacy_job',id));assert.equal(f.calls.length,n)
})
test('asynchronous database connection failure stops subsequent dispatch without acquiring another lock',async()=>{
  const f=fixture(),client=new f.Fake(),db=createCloudPrivacyDatabase(client,id);await db.check()
  client.emit('error',Error('private connection metadata'))
  const n=f.calls.length;await assert.rejects(db.lock());await assert.rejects(db.call('privacy_job',id));assert.equal(f.calls.length,n)
})
test('Auth adapter cannot target a caller-supplied account outside a validated zero-photo job',async()=>{
  const job={user,state:'queued',objects:[]},calls=[]
  const auth=createCloudPrivacyAuth(config.authKey,()=>job,async(...a)=>{calls.push(a);return new Response('{}')})
  await assert.rejects(auth.softDelete(other));job.objects=[{key,verified:false}]
  await assert.rejects(auth.softDelete(user));assert.equal(calls.length,0)
})
test('Storage API receipt is recorded only as unverified; 404/empty/foreign responses are not proof',async()=>{
  const job={user,objects:[{key,verified:false}]},calls=[]
  let response=()=>new Response(JSON.stringify([{name:key}]))
  const storage=createScopedStorageErasure(config.storageKey,()=>job,async(url,o)=>{calls.push({url,o});return response()})
  assert.deepEqual(await storage.remove(key),{provider_acknowledged:true,physical_erasure_verified:false})
  assert.deepEqual(JSON.parse(calls[0].o.body),{prefixes:[key]});assert.equal(calls[0].o.headers.apikey,config.storageKey)
  for(const make of [()=>new Response(null,{status:404}),()=>new Response('[]'),()=>new Response(JSON.stringify([{name:'foreign.jpg'}]))]){response=make;await assert.rejects(storage.remove(key))}
  const n=calls.length;await assert.rejects(storage.remove(other+'.jpg'));await assert.rejects(storage.remove('../foreign'));assert.equal(calls.length,n)
  const proof=createManagedErasureGate(()=>job);await assert.rejects(proof.ready());await assert.rejects(proof.absent(key))
})
test('existing SQL closes access/sessions and final checks still retain history; sources unchanged',async()=>{
  const sql=await readFile(new URL('../supabase/pending-migrations/20261022010000_account_privacy.sql',import.meta.url),'utf8')
  assert.match(sql,/update private\.matching_participation set enabled=false/)
  assert.match(sql,/update private\.conversation_photo_approvals set approved=false/)
  assert.match(sql,/exists\(select 1 from auth\.sessions where user_id=u\)/)
  assert.match(sql,/erasure_complete',false/)
  const source=await readFile(new URL('../scripts/account-privacy/cloud.mjs',import.meta.url),'utf8')
  assert.doesNotMatch(source,/delete from|update auth|insert into|owner_id|setInterval/i)
})
