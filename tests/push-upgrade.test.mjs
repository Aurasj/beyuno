// Focused offline source/SQL-construction and process fakes. No Docker or SQL.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {upgradeSql,verifySql,installedSql,routines,tables,operations,marker,readonlyMarker} from '../scripts/push/upgrade.mjs'
import {main,diagnostics} from '../scripts/push/install.mjs'
import {pushMigration as candidate,approvedLedgers} from '../scripts/linux-dev/schema.mjs'
import {sqlLiteral as q} from '../scripts/matching-worker-local-db.mjs'
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8')
const source=read('supabase/pending-migrations/'+candidate.filename)
const privacy=read('supabase/pending-migrations/20261022010000_account_privacy.sql')
const realtime=read('supabase/pending-migrations/20261022030000_chat_realtime_notifications.sql')
const migrations=Object.keys(JSON.parse(read('scripts/linux-fresh/migrations.json'))).map(name=>({name,data:Buffer.from(read('supabase/migrations/'+name))}))
const sql=upgradeSql(source,privacy,realtime,migrations)
test('candidate and dependencies are byte pinned; 54 and 55 ledgers are explicit',()=>{
 assert.equal(candidate.sha256,'441f46324ff2fe6b3c083c404dbd9f70d0768a293e13cb035808d447c83cb774')
 assert.equal(createHash('sha256').update(source).digest('hex'),candidate.sha256)
 for(const change of [[source+' ',privacy,realtime],[source,privacy+' ',realtime],[source,privacy,realtime+' ']])assert.throws(()=>upgradeSql(...change,migrations),/P55_SOURCE_CHANGED/)
 for(const i of [3,4])assert.ok(sql.includes(q(JSON.stringify(approvedLedgers(migrations)[i]))))
 assert.ok(sql.includes('array['+q(source)+']::text[]'))
 assert.equal(routines.length,19);assert.equal(tables.length,7)
})
test('one atomic bounded transaction preserves then installs ledger before commit, with exact acknowledgments',()=>{
 assert.match(sql,/begin isolation level serializable;/)
 assert.match(sql,/transaction_timeout='60s'/);assert.match(sql,/lock_timeout='5s'/);assert.match(sql,/statement_timeout='30s'/)
 assert.ok(sql.indexOf('P55_OP_BEFORE_SNAPSHOT')<sql.indexOf('P55_OP_CANDIDATE'))
 assert.ok(sql.indexOf('P55_PRESERVATION')<sql.indexOf('P55_OP_LEDGER'))
 assert.ok(sql.indexOf('P55_END_LEDGER')<sql.lastIndexOf('commit;'))
 assert.ok(sql.endsWith(`commit;select '${marker}';\n`))
 assert.doesNotMatch(sql,/lock table|alter role|disable trigger|truncate|beta_initialize_clean\(/i)
})
test('preservation includes all old data, grants, policies, constraints, publications and privacy ledgers',()=>{
 for(const term of ['auth','storage','public','private','existing_policies','existing_triggers','existing_constraints','table_security','publication_tables','publication_schemas','routines','relacl','relrowsecurity','relforcerowsecurity'])assert.ok(sql.includes(term),term)
 assert.match(sql,/sha256\(convert_to\(coalesce\(jsonb_agg/)
 assert.match(sql,/pg_temp.p55_snapshot\(\) is distinct from \(select evidence from pg_temp.p55_before\)/)
 // Only exact new FK triggers and new explicit triggers are excluded. Existing
 // account/conversation table triggers and constraints remain in the snapshot.
 assert.match(sql,/k.oid=trigger_row.tgconstraint/)
 assert.match(sql,/p.oid='public.export_my_personal_data\(\)'::regprocedure then to_jsonb\(p\)-'prosrc'/)
 assert.doesNotMatch(sql,/variable_conflict|use_column|use_variable/)
 assert.match(sql,/errcode=sqlstate,message='P55_SNAPSHOT_FAILED'/)
})
test('preflight rejects partial state and requires original export, native functions and installation privileges',()=>{
 const before=verifySql(source,privacy,realtime,migrations,{before:true})
 for(const term of ['P55_PARTIAL_INSTALL','P55_ORIGINAL_EXPORT','P55_DEPENDENCY_FUNCTION','P55_REQUIRED_COLUMN','P55_MIGRATION_PRIVILEGES','P55_PRIVACY_BOUNDARY','P55_NATIVE_DEPENDENCY','P54_NATIVE_FUNCTION_IDENTITY','P55_PUBLICATION_BOUNDARY'])assert.ok(before.includes(term),term)
 assert.match(before,/rolname='postgres' and rolcreaterole and not rolsuper/)
 assert.match(before,/auth.sessions/);assert.match(before,/not_after/);assert.match(before,/onboarding_completed_at/)
 assert.match(before,/puballtables/);assert.match(before,/pg_publication_namespace/)
 assert.match(before,/beyuno_local_push_worker/)
})
test('postcheck enforces exact bodies/owners, empty search paths, ACLs, role boundaries, triggers and RLS',()=>{
 const after=installedSql(source)
 for(const term of ['prosrc','proowner','prosecdef','provolatile','proconfig','P55_FUNCTION_ACL','P55_TABLE_SECURITY','P55_WORKER_ROLE','P55_TRIGGERS','pg_auth_members','rolreplication','confdeltype','convalidated','aclexplode'])assert.ok(after.includes(term),term)
 assert.match(after,/\['search_path=','search_path=""'\]/)
 assert.match(after,/member='push_delivery_backend'::regrole/)
 assert.match(after,/tgtype<>e.kind/)
 assert.match(after,/push_privacy',21/)
 assert.match(after,/push_config_guard',19/)
})
test('fresh installation cannot activate delivery: no keys, no subscriptions, no events or worker invocation',()=>{
 const after=installedSql(source)
 for(const table of tables)assert.ok(after.includes('private.'+table),table)
 assert.match(after,/not enabled and public_key is null and application_origin='http:\/\/localhost:5173'/)
 assert.match(after,/P55_DELIVERY_NOT_DISABLED_EMPTY/)
 const code=read('scripts/push/install.mjs')
 assert.doesNotMatch(code,/runWorker|createSender|web-push|fetch\(|writeFile|unlink|cleanup\(|recovery\(/)
})
test('read-only preflight/postcheck/reconciliation never invoke lifecycle, token or notification RPCs',()=>{
 for(const options of [{before:true},{},{reconcile:true}]){
  const input=verifySql(source,privacy,realtime,migrations,options)
  assert.match(input,/^begin isolation level repeatable read read only;/)
  assert.match(input,/transaction_timeout='30s'/)
  const statements=input.replace(/'(?:''|[^'])*'/g,"''") // Source bodies are catalog comparison literals, never executed.
  assert.doesNotMatch(statements,/\b(?:insert into|update |delete from|create (?:or replace )?function|grant |set role|perform private\.|execute )\b/i)
  assert.match(input,/P55_SESSION_PRESENT/)
 }
 const reconcile=verifySql(source,privacy,realtime,migrations,{reconcile:true})
 assert.ok(reconcile.includes(q(JSON.stringify(approvedLedgers(migrations)[3]))))
 assert.ok(reconcile.includes(q(JSON.stringify(approvedLedgers(migrations)[4]))))
 assert.match(reconcile,/select 'web_push_55_reconciled_'\|\|count\(\*\)::text from supabase_migrations.schema_migrations;rollback;/)
})
function fake({flag='--inspect-read-only',result,changedRuntime=false,changedSource=false}={}){
 const calls=[],out=[],errors=[];let inspection=0
 const identity={daemonId:'fake-daemon',containerId:'a'.repeat(64),policyDigest:'b'.repeat(64)}
 const dependencies={invocation:()=>calls.push('invocation'),inspect:async()=>{inspection++;return{docker:{identity:changedRuntime&&inspection===2?{...identity,containerId:'c'.repeat(64)}:identity,psqlCommand:app=>{calls.push(app);return{file:'/fake/docker',args:['fixed'],cwd:'/fake',env:{PATH:'/fake'}}}},migrations}},receipts:()=>calls.push('receipts'),realtime:()=>({version:'2.143.4',containerId:'fake-native'}),read:path=>read(path)+(changedSource&&path.endsWith(candidate.filename)?' ':''),execute:(_file,args,options)=>{calls.push({args,options});return result??{status:0,stdout:flag==='--install'?marker:flag==='--reconcile-read-only'?'web_push_55_reconciled_55':readonlyMarker}},log:s=>out.push(JSON.parse(s)),error:s=>errors.push(JSON.parse(s))}
 return{calls,out,errors,run:args=>main(args??[flag],dependencies)}
}
test('CLI validates terminal, sources, receipts and repeated runtime before controlled SQL dispatch',async()=>{
 for(const flag of ['--inspect-read-only','--install','--verify-read-only','--reconcile-read-only']){
  const f=fake({flag});assert.equal(await f.run(),0);assert.equal(f.out[0].ledger,flag==='--inspect-read-only'?54:55)
  assert.equal(f.out[0].external_notifications,'not_dispatched');assert.equal(f.out[0].project,'beyuno-linux-fresh');assert.equal(f.out[0].realtime,'2.143.4')
  assert.equal(f.calls.filter(c=>c==='receipts').length,2)
  const execution=f.calls.find(c=>typeof c==='object');assert.ok(execution)
  assert.deepEqual(execution.args,['fixed','-v','VERBOSITY=verbose'])
  assert.equal(execution.options.timeout,120000);assert.deepEqual(execution.options.env,{PATH:'/fake'})
  assert.match(execution.options.input,/P54_LIVE_TENANT/)
  if(flag==='--install')assert.equal(f.out[0].existingData,'unchanged_in_install_transaction')
  if(flag==='--reconcile-read-only')assert.equal(f.out[0].original_install_preservation,'not_reestablished_by_reconciliation')
 }
})
test('unknown arguments, modified source and runtime changes stop without SQL',async()=>{
 for(const options of [{changedSource:true},{changedRuntime:true}]){
  const f=fake(options);assert.equal(await f.run(),1);assert.equal(f.calls.some(c=>typeof c==='object'),false);assert.equal(f.errors[0].sql_dispatch,'not_reached')
 }
 const f=fake();assert.equal(await f.run(['--install','--force']),1);assert.deepEqual(f.calls,[])
})
test('timeouts and lost commit acknowledgment are uncertain, never retried or reported rolled back',async()=>{
 for(const result of [{status:1,stdout:'P55_OP_CANDIDATE',stderr:'ERROR:  42501: SECRET_SQL_OR_TOKEN'}, {status:null,error:Error('PRIVATE'),signal:'SIGTERM',stdout:'P55_OP_COMMIT'}, {status:0,stdout:'P55_OP_COMMIT\nwrong acknowledgment'}]){
  const f=fake({flag:'--install',result});assert.equal(await f.run(),1);assert.equal(f.errors[0].mutation_outcome,'unconfirmed')
  assert.equal(f.calls.filter(c=>typeof c==='object').length,1);assert.equal(f.out.length,0)
  assert.doesNotMatch(JSON.stringify(f.errors),/SECRET_SQL_OR_TOKEN|PRIVATE|wrong acknowledgment/)
 }
 const f=fake({result:{status:1,stderr:'ERROR:  42501: PRIVATE'}});assert.equal(await f.run(),1);assert.equal(f.errors[0].mutation_outcome,'not_dispatched')
})
test('diagnostics whitelist fixed operations and SQLSTATE only',()=>{
 for(const op of operations)assert.deepEqual(diagnostics({stdout:'sensitive\nP55_OP_'+op+'\nP55_OP_SECRET',stderr:'ERROR:  42501: PRIVATE_SQL_AND_PASSWORD'}),{operation:'P55_OP_'+op,sqlstate:'42501',condition:'P55_SQL_FAILURE_UNIDENTIFIED'})
 assert.equal(diagnostics({stderr:'ERROR:  P0001: P55_SNAPSHOT_FAILED\nCONTEXT: private sql'}).condition,'P55_SNAPSHOT_FAILED')
 assert.equal(diagnostics({stderr:'ERROR:  P0001: P55_SNAPSHOT_FAILED private-value\n'}).condition,'P55_SQL_FAILURE_UNIDENTIFIED')
 assert.deepEqual(diagnostics({stdout:'P55_OP_SECRET',stderr:'credential=private'}),{operation:'not_reached',sqlstate:null,condition:'P55_SQL_FAILURE_UNIDENTIFIED'})
})
