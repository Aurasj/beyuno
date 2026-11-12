import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {mkdtemp,mkdir,writeFile,chmod,rm,readFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {spawnSync} from 'node:child_process'
import {predicates,pairs,failedAssertions,ledgerFingerprint,capabilityFingerprint} from '../scripts/login-diagnostic/identity.mjs'
import {diagnose,optionsFor,privateConfig} from '../scripts/login-diagnostic/probe.mjs'
import {prepareDiagnostic} from '../scripts/login-diagnostic/prepare.mjs'
const user='beyuno_matching_login',all=()=>Object.fromEntries(Object.keys(predicates).map(k=>[k,true]))
function fake(fail){
 const c=new EventEmitter();c.connection=new EventEmitter();c.connection.stream=new EventEmitter();c.connection.stream.remoteFamily='IPv4';c.connection.stream.destroy=()=>{}
 c.calls=[];c.authenticatedTransport=()=>fail!=='authenticated_transport'
 c.connect=async()=>{c.calls.push('CONNECT');if(fail==='tcp_connect')throw Error('SECRET')}
 c.end=async()=>{c.calls.push('END');if(fail==='end')throw Error('SECRET')}
 c.query=async(text)=>{
  c.calls.push(text)
  if(text===fail)throw Object.assign(Error('SECRET'),{code:'42501'})
  if(text.startsWith('SELECT (current_database'))return {rows:[{...all(),...(Object.hasOwn(predicates,fail)?{[fail]:false}:{})}]}
  if(text.startsWith('SELECT count'))return {rows:[{count:56,fingerprint:ledgerFingerprint}]}
  if(text.startsWith('SELECT encode'))return {rows:[{fingerprint:capabilityFingerprint}]}
  return {rows:[{verified:true}]}
 }
 return c
}
test('fifteen predicates remain required including independent database-hop SSL',()=>{
 assert.equal(Object.keys(predicates).length,15);assert.deepEqual(failedAssertions([all()]),[])
 assert.match(predicates.database_hop_tls,/pg_stat_ssl/);assert.match(predicates.sole_capability_membership,/NOT m.admin_option AND NOT m.inherit_option AND m.set_option/)
 assert.equal(predicates.current_identity,'current_user=$1');assert.equal(predicates.session_identity,'session_user=$1')
})
for(const key of Object.keys(predicates))test('isolates failing assertion '+key,async()=>{
 const c=fake(key),r=await diagnose(c,user)
 assert.equal(r.stage,'identity_and_permissions');assert.deepEqual(r.failed_assertions,['BCRED_ASSERT_'+key.toUpperCase()])
 assert.ok(!c.calls.includes('SET LOCAL ROLE '+pairs[user]));assert.equal(c.calls.at(-2),'ROLLBACK');assert.equal(c.calls.at(-1),'END')
 assert.doesNotMatch(JSON.stringify(r),/SECRET/)
})
test('NULL, missing and unexpected result fields fail closed',()=>{
 assert.deepEqual(failedAssertions([{...all(),database_hop_tls:null}]),['BCRED_ASSERT_DATABASE_HOP_TLS'])
 for(const rows of [[],[null],[{verified:true}],[{...all(),secret:'SECRET'}]])assert.deepEqual(failedAssertions(rows),['BCRED_ASSERT_RESULT_SHAPE'])
})
test('success checks ledger, exact role transition and no business writes',async()=>{
 const c=fake(),r=await diagnose(c,user);assert.equal(r.code,'BCRED_CONNECTION_READONLY_VERIFIED')
 assert.ok(c.calls.includes('SET LOCAL ROLE matching_contract_worker'))
 assert.doesNotMatch(c.calls.join('\n').replace(/'(?:''|[^'])*'/g,"''"),/\b(COMMIT|INSERT|UPDATE|DELETE|GRANT|CREATE|ALTER|CALL)\b|private\./)
})
test('pre-BEGIN errors skip rollback; cleanup cannot replace failed assertion',async()=>{
 const c=fake('tcp_connect'),r=await diagnose(c,user);assert.equal(r.stage,'tcp_connect');assert.ok(!c.calls.includes('ROLLBACK'))
 const d=fake('session_identity'),q=d.query;d.query=async s=>{if(s==='ROLLBACK')throw Error('SECRET');return q(s)}
 const x=await diagnose(d,user);assert.equal(x.stage,'identity_and_permissions');assert.equal(x.cleanup.rollback,'failed')
})
test('disconnect failure is never a successful verification',async()=>{assert.equal((await diagnose(fake('end'),user)).code,'BCRED_DIAGNOSTIC_FAILED')})
test('strict endpoint, session, CA, TLS and secret-free environment options',async()=>{
 const config={host:'aws-1-eu-central-1.pooler.supabase.com',project:'exampleprojectrefabc',port:5432,database:'postgres',mode:'session',password:'A'.repeat(43)}
 const options=await optionsFor(config,user,{})
 assert.equal(options.user,user+'.exampleprojectrefabc');assert.equal(options.ssl.rejectUnauthorized,true);assert.equal(options.ssl.servername,config.host)
 for(const patch of [{port:6543},{host:'foreign'},{mode:'transaction'},{password:''}])await assert.rejects(optionsFor({...config,...patch},user,{}))
 for(const env of [{PGSSLMODE:'disable'},{NODE_DEBUG:'pg'},{HTTPS_PROXY:'foreign'}])await assert.rejects(optionsFor(config,user,env))
})
test('durable bundle is exclusive, pinned and rejects bad pins before any config read',async()=>{
 await mkdir('.local/beta-readiness',{recursive:true,mode:0o700});const root=await mkdtemp(resolve('.local/beta-readiness/diagnostic-test-'))
 try{
  const result=await prepareDiagnostic(root+'/bundle');await assert.rejects(prepareDiagnostic(root+'/bundle'))
  const manifest=JSON.parse(await readFile(root+'/bundle/manifest.json'));assert.equal(manifest.kind,'beyuno-login-diagnostic-v2')
  const child=spawnSync(process.execPath,[root+'/bundle/scripts/login-diagnostic/probe.mjs','--check-config','0'.repeat(64),user],{encoding:'utf8'})
  assert.equal(child.status,1);assert.equal(JSON.parse(child.stdout).stage,'manifest');assert.equal(child.stderr,'')
  assert.equal(result.old_bundle_recovered,false)
  const config=root+'/test.json';await writeFile(config,'{"synthetic":true}',{mode:0o600});assert.equal((await privateConfig(config)).synthetic,true)
  await chmod(config,0o644);await assert.rejects(privateConfig(config))
 }finally{await rm(root,{recursive:true})}
})
