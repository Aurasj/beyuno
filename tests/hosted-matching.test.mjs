import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {readFile} from 'node:fs/promises'
import {spawnSync} from 'node:child_process'
import {hostedConfig,createHostedTransport,login,project} from '../scripts/hosted-matching/transport.mjs'
import {hostedMain,parseHostedCommand} from '../scripts/hosted-matching.mjs'

const env = {BEYUNO_MATCHING_HOST:`db.${project}.supabase.co`,BEYUNO_MATCHING_USER:login,
  BEYUNO_MATCHING_PASSWORD:'fake_password_not_a_real_secret',BEYUNO_MATCHING_CA_FILE:'/run/secrets/cloud-ca.pem'}
const cert = async () => '-----BEGIN CERTIFICATE-----\nfake public certificate\n-----END CERTIFICATE-----'
class FakeClient extends EventEmitter {
  calls=[]; ended=0; connected=0; fail=null; valid=true
  async connect(){this.connected++}
  async end(){this.ended++}
  async query(sql,args){
    this.calls.push({sql,args})
    if (this.fail?.(sql)) throw Error('private SQL credentials must not escape')
    if (sql.startsWith('select current_database') || sql.startsWith('select current_user=')) return {rows:[{verified:this.valid}]}
    return {command:sql,rows:[]}
  }
}
async function ready(){const c=new FakeClient(),t=createHostedTransport(c);await t.check();return {c,t}}

test('configuration binds direct cloud host, exact login, certificate validation and budgets',async()=>{
  const c=await hostedConfig(env,cert)
  assert.equal(c.host,`db.${project}.supabase.co`);assert.equal(c.user,login)
  assert.equal(c.ssl.rejectUnauthorized,true);assert.equal(c.ssl.servername,c.host)
  assert.equal(c.port,5432);assert.equal(c.database,'postgres');assert.equal(c.connectionString,undefined)
  assert.equal(c.connectionTimeoutMillis,5000);assert.equal(c.query_timeout,20000)
})
test('local, foreign, owner, pooled and TLS/environment overrides are rejected before connection',async()=>{
  for(const patch of [{BEYUNO_MATCHING_HOST:'127.0.0.1'},{BEYUNO_MATCHING_HOST:'other.supabase.co'},
    {BEYUNO_MATCHING_HOST:'aws-0-eu.pooler.supabase.com'},{BEYUNO_MATCHING_USER:'postgres'},
    {BEYUNO_MATCHING_PASSWORD:''},{BEYUNO_MATCHING_CA_FILE:'relative.pem'},
    {PGSSLMODE:'disable'},{PGOPTIONS:'-c role=postgres'},{NODE_TLS_REJECT_UNAUTHORIZED:'0'}]) {
    await assert.rejects(hostedConfig({...env,...patch},cert),/HOSTED_CONFIGURATION_REJECTED/)
  }
  await assert.rejects(hostedConfig(env,async()=> 'PRIVATE KEY'),/HOSTED_CA_REJECTED/)
})
test('CLI admits only explicit check or one bounded iteration; no publish, scheduler or test root',()=>{
  for(const command of ['--check','--once'])assert.equal(parseHostedCommand([command]),command)
  for(const args of [[],['--publish'],['--once','--release'],['--once','--scope','uuid'],['--loop']])assert.throws(()=>parseHostedCommand(args))
})
test('read-only check rolls back, checks narrow catalog privileges, assumes only worker role',async()=>{
  const {c}=await ready()
  assert.equal(c.calls[0].sql,'BEGIN READ ONLY');assert.equal(c.calls.at(-1).sql,'ROLLBACK')
  assert.ok(!c.calls.some(x=>x.sql==='COMMIT'))
  assert.match(c.calls[1].sql,/not m.admin_option and not m.inherit_option and m.set_option/)
  assert.match(c.calls[1].sql,/has_table_privilege/);assert.match(c.calls[1].sql,/has_schema_privilege/)
  assert.match(c.calls[1].sql,/pg_stat_ssl/);assert.equal(c.calls[1].args[2].length,7)
  assert.ok(c.calls.some(x=>x.sql==='SET LOCAL ROLE matching_contract_worker'))
})
test('failed identity check blocks all mutating transactions and sanitizes failure',async()=>{
  const c=new FakeClient();c.valid=false;const t=createHostedTransport(c)
  await assert.rejects(t.check(),e=>e.message==='HOSTED_TRANSACTION_FAILED')
  await assert.rejects(t.transaction(()=>{}),/HOSTED_TRANSPORT_NOT_READY/)
  assert.ok(!c.calls.some(x=>x.sql==='BEGIN'))
})
test('one client owns BEGIN, work and COMMIT, no implicit transaction replay',async()=>{
  const {c,t}=await ready();c.calls=[]
  assert.equal(await t.transaction(async connection=>{assert.equal(connection,c);await connection.query('work');return 7}),7)
  assert.deepEqual(c.calls.map(x=>x.sql),['BEGIN','work','COMMIT'])
})
test('work failure rolls back exactly once, never commits, never prints driver data',async()=>{
  const {c,t}=await ready();c.calls=[];c.fail=s=>s==='work'
  await assert.rejects(t.transaction(c=>c.query('work')),e=>e.message==='HOSTED_TRANSACTION_FAILED')
  assert.deepEqual(c.calls.map(x=>x.sql),['BEGIN','work','ROLLBACK']);assert.equal(t.uncertain,false)
})
test('lost COMMIT acknowledgment poisons transport; failure recording and retries are blocked',async()=>{
  const {c,t}=await ready();c.calls=[];c.fail=s=>s==='COMMIT'
  await assert.rejects(t.transaction(async()=>1),/HOSTED_OUTCOME_UNCERTAIN/)
  assert.equal(c.calls.filter(x=>x.sql==='COMMIT').length,1);assert.equal(t.uncertain,true)
  const before=c.calls.length
  await assert.rejects(t.transaction(()=>{}),/HOSTED_OUTCOME_UNCERTAIN/)
  await assert.rejects(t.check(),/HOSTED_OUTCOME_UNCERTAIN/)
  assert.equal(c.calls.length,before)
})
test('rollback failure and asynchronous socket errors fail closed',async()=>{
  const {c,t}=await ready();c.fail=s=>s==='ROLLBACK'
  await assert.rejects(t.transaction(()=>{throw Error('secret')}),/HOSTED_OUTCOME_UNCERTAIN/)
  const other=await ready();other.c.emit('error',Error('secret network data'))
  await assert.rejects(other.t.transaction(()=>{}),/HOSTED_OUTCOME_UNCERTAIN/)
})
test('concurrent transaction calls cannot overlap on one connection',async()=>{
  const {t}=await ready();let finish
  const first=t.transaction(()=>new Promise(resolve=>{finish=resolve}))
  await Promise.resolve()
  await assert.rejects(t.transaction(()=>{}),/HOSTED_TRANSPORT_NOT_READY/)
  finish();await first
})
test('socket failure during work prevents COMMIT and an unexpected commit receipt is uncertain',async()=>{
  const {c,t}=await ready();c.calls=[]
  await assert.rejects(t.transaction(async()=>{c.emit('error',Error('private'));return 1}),/HOSTED_OUTCOME_UNCERTAIN/)
  assert.ok(!c.calls.some(x=>x.sql==='COMMIT'))
  const other=await ready(),query=other.c.query.bind(other.c)
  other.c.query=async(sql,args)=>sql==='COMMIT'?{command:'ROLLBACK'}:query(sql,args)
  await assert.rejects(other.t.transaction(async()=>1),/HOSTED_OUTCOME_UNCERTAIN/)
})
test('actual CLI rejection outputs only a fixed error without credentials and never connects',()=>{
  const result=spawnSync(process.execPath,['scripts/hosted-matching.mjs','--check'],{
    encoding:'utf8',env:{...process.env,BEYUNO_MATCHING_HOST:'rejected.invalid',BEYUNO_MATCHING_PASSWORD:'private_marker_do_not_print'},
  })
  assert.equal(result.status,1);assert.equal(result.stdout,'')
  assert.deepEqual(JSON.parse(result.stderr),{code:'HOSTED_MATCHING_NOT_CONFIRMED',action:'stop_and_inspect_no_automatic_retry'})
  assert.doesNotMatch(result.stderr,/private_marker|rejected.invalid/)
})
test('check command never invokes matching; client always closes',async()=>{
  let c;class Captured extends FakeClient{constructor(){super();c=this}}
  const r=await hostedMain(['--check'],{}, {ClientClass:Captured,configure:async()=>({}),iterate:()=>assert.fail('matching dispatched')})
  assert.equal(r.status,'HOSTED_MATCHING_CONNECTION_VERIFIED');assert.equal(c.ended,1)
})
test('once reuses runner, fixes null root and release false, and sanitizes result',async()=>{
  let calls=0
  const r=await hostedMain(['--once'],{}, {ClientClass:FakeClient,configure:async()=>({}),iterate:async options=>{
    calls++;assert.equal(options.root,null);assert.equal(options.release,false)
    assert.equal(typeof options.backend.tick,'function');return {status:'disabled',private_data:'never log'}
  }})
  assert.equal(calls,1);assert.deepEqual(r,{status:'disabled',publication:'not_dispatched'})
})
test('failed iteration is not automatically retried and client closes',async()=>{
  let calls=0,c;class Captured extends FakeClient{constructor(){super();c=this}}
  await assert.rejects(hostedMain(['--once'],{}, {ClientClass:Captured,configure:async()=>({}),iterate:async()=>{calls++;throw Error('private')}}))
  assert.equal(calls,1);assert.equal(c.ended,1)
})
test('hosted entry has no activation SQL, continuous scheduling or local-runtime access',async()=>{
  const source=await readFile(new URL('../scripts/hosted-matching.mjs',import.meta.url),'utf8')
  assert.doesNotMatch(source,/release: true|setInterval|\.publish\(|clockSql|execFile|process\.env\.VITE/)
  assert.match(source,/release: false/)
})
