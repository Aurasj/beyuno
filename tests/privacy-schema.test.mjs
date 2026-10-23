// Offline only: pure ledger comparison, SQL inspection and fake transports.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {approvedLedgers,assertMigrationLedger,migrationLedgerSql,ledgerRowsSql,privacyMigration,noticeMigration,chatRealtimeMigration} from '../scripts/linux-dev/schema.mjs'
import {privacyCatalogSql,inspectPrivacy,inspectVersions,validateCatalog,privacyInspectionMain} from '../scripts/inspect-privacy-schema.mjs'
import {liveRuntime} from '../scripts/linux-dev/runtime.mjs'
import {newScenario} from '../scripts/linux-dev/scenario.mjs'

const pins=JSON.parse(readFileSync(new URL('../scripts/linux-fresh/migrations.json',import.meta.url)))
const migrations=Object.keys(pins).map(name=>({name}))
const ledgers=approvedLedgers(migrations)
const candidate=()=>readFileSync(new URL('../supabase/pending-migrations/20261022010000_account_privacy.sql',import.meta.url))
const identity={daemonId:'fake-daemon',containerId:'a'.repeat(64),policyDigest:'b'.repeat(64)}
const services=[{id:identity.containerId,kind:'db'},{id:'c'.repeat(64),kind:'auth'},{id:'d'.repeat(64),kind:'storage'}]
const proof=()=>({readOnly:true,postgresVersion:'17.11',ledger:structuredClone(ledgers[0]),missingColumns:[],missingRoutines:[],privacyArtifacts:[0,0,0,0,0],seals:[true,true,true],security:[true,true,true,true,true],
 serviceSchemaVersions:{auth:['fake-migration'],storage:[[1,'fake-migration']]},extensions:[['fake']],roles:[['fake']],namespaces:[['fake']],memberships:[],defaultGrants:[],relations:[['fake']],columns:[['fake']],routines:[['fake']],triggers:[['fake']],policies:[['fake']],constraints:[['fake']]})

test('original 51 and exact source-pinned 52, 53 and pending 54 ledgers are accepted',()=>{
 for(const rows of ledgers)assert.equal(assertMigrationLedger(rows,migrations),rows.length)
 assert.equal(createHash('sha256').update(candidate()).digest('hex'),privacyMigration.sha256)
 assert.deepEqual(ledgers[1].slice(0,51),ledgers[0])
 assert.deepEqual(ledgers[2].slice(0,52),ledgers[1])
 assert.deepEqual(ledgers[3].slice(0,53),ledgers[2])
 assert.equal(createHash('sha256').update(readFileSync(new URL('../supabase/pending-migrations/'+chatRealtimeMigration.filename,import.meta.url))).digest('hex'),chatRealtimeMigration.sha256)
 assert.equal(createHash('sha256').update(readFileSync(new URL('../supabase/pending-migrations/'+noticeMigration.filename,import.meta.url))).digest('hex'),noticeMigration.sha256)
 const sql=migrationLedgerSql(migrations)
 for(const rows of ledgers)assert.ok(sql.includes(JSON.stringify(rows)))
 assert.match(ledgerRowsSql,/array_ndims\(statements\)=1/)
 assert.match(ledgerRowsSql,/array_lower\(statements,1\)=1 and cardinality\(statements\)=1/)
 assert.match(ledgerRowsSql,/sha256\(convert_to\(statements\[1\],'UTF8'\)\)/)
})
const rejected={
 'wrong migration hash':r=>{r[51][2]='0'.repeat(64)},
 'missing source hash':r=>{r[51][2]=null},
 'wrong identity':r=>{r[51][0]='20261022010001'},
 'wrong migration name':r=>{r[51][1]='another_migration'},
 'extra migration':r=>{r.push(['20261023010000','unknown',null])},
 'missing historical migration':r=>{r.splice(12,1)},
 'duplicate migration 52':r=>{r.push(r[51])},
 'duplicate replacing a historical migration':r=>{r[10]=r[9]},
 'renamed historical migration':r=>{r[0][1]='changed'},
}
for(const [name,mutate] of Object.entries(rejected))test('ledger rejects '+name,()=>{
 const rows=structuredClone(ledgers[1]);mutate(rows);assert.throws(()=>assertMigrationLedger(rows,migrations))
})
for(const [label,mutate] of Object.entries({
 '53 wrong hash':r=>r[52][2]='0'.repeat(64),
 '53 missing hash':r=>r[52][2]=null,
 '53 wrong version':r=>r[52][0]='20261022020001',
 '53 wrong name':r=>r[52][1]='wrong',
 '53 duplicate':r=>r.push(r[52]),
 '53 without 52':r=>r.splice(51,1),
 '53 reordered':r=>[r[50],r[51]]=[r[51],r[50]],
 '53 extra':r=>r.push(['20261023010000','unknown',null]),
 '53 missing history':r=>r.splice(3,1),
}))test('ledger rejects '+label,()=>{const rows=structuredClone(ledgers[2]);mutate(rows);assert.throws(()=>assertMigrationLedger(rows,migrations))})
test('all source-pinned ledger gates preserve scenario identity, events and private-state contracts',async()=>{
 for(const observed of ledgers){
  const s=newScenario();s.status='ready';s.identity={...identity,project:'beyuno-linux-fresh',endpoint:'http://127.0.0.1:56321'}
  const before=structuredClone(s);let dispatch=0,locks=0,released=0
  const rt=await liveRuntime({invocation(){},directory(){},checkFrontend(){},stateDirectory(){},
   inspect:async()=>({docker:{identity,psqlCommand:()=>({file:'/FAKE/docker',args:[]})},migrations}),
   readState:name=>name==='smoke.json'?{...identity,status:'verified_clean'}:name==='startup.json'?{...identity,status:'started'}:null,
   lock:()=>{locks++;return()=>released++},save:()=>assert.fail('NO_STATE_WRITES'),
   run:async(_command,{input})=>{dispatch++;assert.match(input,/begin read only;/);assert.ok(input.includes(migrationLedgerSql(migrations)));assert.ok(input.indexOf('do $ledger$')<input.indexOf('do $seal$'));assertMigrationLedger(observed,migrations);return 'mock'},
  })
  await rt.operation(s,'inspect',execute=>execute("select 'mock';",{readOnly:true}),{mutates:false})
  assert.deepEqual(s,before);assert.equal(dispatch,1);assert.equal(locks,1);assert.equal(released,1)
  await assert.rejects(rt.operation({...s,identity:{...s.identity,containerId:'wrong'}},'inspect',()=>{}, {mutates:false}),/scenario_runtime_changed/)
  assert.equal(dispatch,1);assert.equal(locks,1)
 }
})
test('catalog SQL is read-only and reads no account, message, Storage object or moderation rows',()=>{
 const sql=privacyCatalogSql(migrations)
 assert.match(sql,/^begin isolation level repeatable read read only;/);assert.match(sql,/rollback;$/)
 assert.match(sql,/transaction_read_only/);assert.match(sql,/current_database\(\)<>'postgres'/)
 assert.doesNotMatch(sql,/\b(?:insert into|delete from|update public\.|update private\.|create (?:table|function)|alter (?:table|role)|drop|truncate|notify|for (?:update|share))\b/i)
 assert.doesNotMatch(sql,/\b(?:from|join)\s+(?:auth\.(?!schema_migrations\b)|storage\.(?!migrations\b)|public\.|private\.(?!operational_boundary\b|beta_environment\b))/i)
 assert.doesNotMatch(sql,/perform\s|pg_advisory|(?:select|perform)\s+private\.\w+\(/i)
 assert.ok(sql.includes(migrationLedgerSql(migrations)))
 assert.doesNotMatch(readFileSync(new URL('../scripts/inspect-privacy-schema.mjs',import.meta.url),'utf8'),/writeFile|mkdir|acquire\(|saveScenario|readScenario|liveRuntime\(/)
})
test('catalog pre-install checks reject missing schema, partial migration, changed seals and actual 52 state',()=>{
 validateCatalog(proof(),migrations)
 for(const change of [p=>p.readOnly=false,p=>p.missingColumns=['auth.sessions.not_after'],p=>p.missingRoutines=['auth.jwt()'],p=>p.privacyArtifacts[0]=1,p=>p.seals[0]=false,p=>p.security[1]=false,p=>p.ledger=ledgers[1],p=>p.columns=[],p=>delete p.namespaces,p=>p.secret='not allowed',p=>p.serviceSchemaVersions.auth=[]]){
  const p=proof();change(p);assert.throws(()=>validateCatalog(p,migrations))
 }
})
function fakes(overrides={}){
 const calls=[]
 return {calls,options:{candidate,invocation:()=>calls.push('invocation'),
  inspect:async()=>{calls.push('runtime');return {docker:{identity,psqlCommand:()=>({file:'/FAKE/docker',args:['only-verified-container']})},migrations}},
  receipts:i=>{calls.push('receipts');assert.deepEqual(i,identity)},versions:async()=>{calls.push('versions');return services},
  run:async(c,{input})=>{calls.push('read-only-sql');assert.equal(c.file,'/FAKE/docker');assert.equal(input,privacyCatalogSql(migrations));return JSON.stringify(proof())},...overrides}}
}
test('read-only inspection rechecks identities and receipts, performs one query and writes no records',async()=>{
 const f=fakes(),result=await inspectPrivacy(f.options)
 assert.deepEqual(f.calls,['invocation','runtime','receipts','versions','read-only-sql','runtime','receipts','versions'])
 assert.equal(result.status,'catalog_collected_review_required');assert.equal(result.privacyInstalled,false);assert.equal(result.ledger,51)
})
test('invocation, candidate, runtime and receipt failures never dispatch SQL',async()=>{
 for(const overrides of [{invocation:()=>{throw Error('terminal')}},{candidate:()=>Buffer.from('changed')},{inspect:async()=>{throw Error('runtime')}},{receipts:()=>{throw Error('receipt')}}]){
  const f=fakes(overrides);await assert.rejects(inspectPrivacy(f.options));assert.ok(!f.calls.includes('read-only-sql'))
 }
})
test('changed database or service identity prevents a successful inspection report',async()=>{
 const before=fakes({versions:async()=>[{id:'wrong'}]});await assert.rejects(inspectPrivacy(before.options));assert.ok(!before.calls.includes('read-only-sql'))
 let n=0;const after=fakes({versions:async()=>++n===1?services:[...services,{id:'changed'}]});await assert.rejects(inspectPrivacy(after.options),/service_identity_changed/)
})
test('service inspection requests only fixed Docker metadata, never credentials or container execution',async()=>{
 const names=['db','auth','storage'],images=['postgres:17.11.0.004','gotrue:v2.197.0','storage-api:v1.82.1'];let count=0
 const run=async(command)=>{
  assert.ok(command.args.includes('inspect'));assert.ok(command.args.includes('unix:///run/docker.sock'));assert.ok(!command.args.includes('exec'))
  const template=command.args[command.args.indexOf('--format')+1];assert.doesNotMatch(template,/Env|Secret|Password/)
  const kind=names[count],image=images[count++];assert.equal(command.args.at(-1),'supabase_'+kind+'_beyuno-linux-fresh')
  return JSON.stringify({id:'a'.repeat(64),name:'/supabase_'+kind+'_beyuno-linux-fresh',image:'public.ecr.aws/supabase/'+image,imageId:'sha256:'+'b'.repeat(64),startedAt:'fake',running:true,project:'beyuno-linux-fresh'})
 }
 assert.equal((await inspectVersions(run)).length,3);assert.equal(count,3)
 await assert.rejects(inspectVersions(async()=>JSON.stringify({name:'/supabase_db_dating-app',project:'dating-app'})))
})
test('CLI accepts only the explicit read-only command and never relays raw errors',async()=>{
 const secret='PRIVATE_SQL_OR_CREDENTIAL',errors=[]
 for(const args of [[],['--run'],['--read-only','--url=cloud']])assert.equal(await privacyInspectionMain(args,{inspect:()=>assert.fail('NO_DISPATCH'),error:x=>errors.push(x)}),1)
 assert.equal(await privacyInspectionMain(['--read-only'],{inspect:async()=>{throw Error(secret)},error:x=>errors.push(x)}),1)
 assert.ok(errors.every(x=>!x.includes(secret)&&JSON.parse(x).code==='PRIVACY_CATALOG_INSPECTION_UNCONFIRMED'))
})

test('pending chat migration requires exact source and all historical predecessors',()=>{
 for(const mutate of [r=>r[53][2]='0'.repeat(64),r=>r[53][1]='wrong',r=>r.splice(52,1),r=>r.splice(51,1),r=>r.push(r[53]),r=>[r[52],r[53]]=[r[53],r[52]]]){
  const rows=structuredClone(ledgers[3]);mutate(rows);assert.throws(()=>assertMigrationLedger(rows,migrations))
 }
})
