// Offline only: no Docker, database connection, Auth, Storage or browser network.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {upgradeSql,verifySql,installedSql,marker,operations} from '../scripts/chat-realtime/upgrade.mjs'
import {diagnostics} from '../scripts/chat-realtime/install.mjs'
import {validateRealtime,imageRefs,inspectRealtime} from '../scripts/chat-realtime/runtime.mjs'
import {validateDump,dumpCommand} from '../scripts/chat-realtime/disposable.mjs'
import {names,validateContainer,cleanupResources,inspectResource,realtime54SqlDiagnostics} from '../scripts/validate-privacy-disposable.mjs'
import {approvedLedgers,chatRealtimeMigration as candidate} from '../scripts/linux-dev/schema.mjs'
import {sqlLiteral as q} from '../scripts/matching-worker-local-db.mjs'
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8')
const source=read('supabase/pending-migrations/'+candidate.filename)
const migrations=Object.keys(JSON.parse(read('scripts/linux-fresh/migrations.json'))).map(name=>({name}))
const sql=upgradeSql(source,migrations)
const id=n=>n.repeat(64),project='beyuno-linux-fresh',net='supabase_network_'+project
function fixture(){return {Id:id('1'),Name:'/supabase_realtime_'+project,Image:'sha256:'+id('2'),Config:{Image:imageRefs[0],Labels:{'com.supabase.cli.project':project},Env:['DB_HOST=supabase_db_'+project,'DB_PORT=5432','DB_NAME=postgres','DB_USER=supabase_admin','DB_AFTER_CONNECT_QUERY=SET search_path TO _realtime','DB_PASSWORD=never-print']},State:{Running:true},HostConfig:{Privileged:false,NetworkMode:net,PortBindings:{}},Mounts:[],NetworkSettings:{Networks:{[net]:{NetworkID:id('3')}}}}}
const db={NetworkSettings:{Networks:{[net]:{NetworkID:id('3')}}}}
test('corrected exact candidate accepts native false-private join probes without granting browser publishing',()=>{
 assert.equal(createHash('sha256').update(source).digest('hex'),candidate.sha256)
 assert.notEqual(candidate.sha256,'39c4732c70ac92523262b1346845f00890b4d2ac41dc33293ec91ea01545b8e2')
 assert.match(source,/Native Realtime authorization probes omit `private`/)
 assert.match(source,/using\(extension='broadcast' and private.chat_notification_receive\(topic\)\)/)
 assert.doesNotMatch(source,/using\(private and/)
 assert.match(source,/realtime.send\('\{\}'::jsonb,'changed',[^\n]+,true\)/)
 for(const kind of ['insert','update','delete'])assert.match(source,new RegExp('as restrictive for '+kind+' to anon,authenticated'))
 assert.throws(()=>upgradeSql(source+' ',migrations),/P54_SOURCE_CHANGED/)
})
test('atomic installation requires exact 53 predecessor and exact 54 successor ledger, storing original bytes',()=>{
 assert.match(sql,/begin isolation level serializable;/)
 assert.match(sql,/transaction_timeout='60s'/)
 assert.match(sql,/lock_timeout='5s'/)
 for(const i of [2,3])assert.ok(sql.includes(q(JSON.stringify(approvedLedgers(migrations)[i]))))
 assert.ok(sql.includes('array['+q(source)+']::text[]'))
 assert.ok(sql.endsWith(`commit;select '${marker}';\n`))
 assert.ok(sql.indexOf('P54_PRESERVATION')<sql.lastIndexOf('commit;'))
 assert.match(sql,/P54_PARTIAL_INSTALL/)
 // No role escalation, privilege grant or table lock added by the installer.
 const added=sql.replace(source.slice(source.indexOf('do $prerequisites$'),source.lastIndexOf('commit;')),'').replace(q(source),'')
 assert.doesNotMatch(added,/\bgrant\b|\bset role\b|lock table|alter role/i)
})
test('preservation compares all application/Auth/Storage data and existing security objects without returning row data',()=>{
 for(const term of ['auth','storage','public','private','routines','existing_policies','existing_triggers','table_security','publications','publication_tables','relacl','relrowsecurity','relforcerowsecurity'])assert.ok(sql.includes(term))
 assert.match(sql,/sha256\(convert_to\(coalesce\(jsonb_agg/)
 assert.match(sql,/select pg_temp.p54_snapshot\(\) evidence/)
 assert.match(sql,/is distinct from \(select evidence from pg_temp.p54_before\)/)
 assert.doesNotMatch(sql,/delete from|truncate|reset database|beta_initialize_clean\(/i)
})
test('snapshot trigger metadata uses an explicit alias distinct from its PL/pgSQL record',()=>{
 const snapshot=sql.match(/as \$snapshot\$([\s\S]*?)\$snapshot\$;/)?.[1]
 assert.ok(snapshot)
 assert.match(snapshot,/declare t record/)
 assert.match(snapshot,/'existing_triggers',\(select jsonb_agg\(to_jsonb\(trigger_row\) order by trigger_row\.oid\) from pg_catalog\.pg_trigger as trigger_row where trigger_row\.tgname not in\('chat_notification_message','chat_notification_relationship'\)\)/)
 // Dynamic SQL has a separate parser; only static expressions share t's scope.
 const catalog=snapshot.slice(snapshot.indexOf('return result'))
 assert.doesNotMatch(catalog,/to_jsonb\(t\)|\bt\.(?:oid|tgname)\b|from (?:pg_catalog\.)?pg_trigger t\b/)
 assert.doesNotMatch(snapshot,/variable_conflict|use_column|use_variable/)
 assert.match(catalog,/exception when others then\s+raise exception using errcode=sqlstate,message='P54_SNAPSHOT_CATALOG_FAILED'/)
 assert.ok(sql.indexOf('P54_OP_BEFORE_SNAPSHOT')<sql.indexOf('P54_OP_CANDIDATE'))
})
test('catalog SQL failures retain the failing operation and a fixed diagnostic for every SQLSTATE',()=>{
 for(const state of ['42702','42501','P0001'])for(const prefix of ['', 'psql:<stdin>:91: ']){
  const result=realtime54SqlDiagnostics({stdout:'sensitive output\nP54_OP_PRECONDITIONS\nP54_OP_BEFORE_SNAPSHOT\n',stderr:`${prefix}ERROR:  ${state}: P54_SNAPSHOT_CATALOG_FAILED\nCONTEXT: private SQL and data\n`})
  assert.deepEqual(result,{operation:'P54_OP_BEFORE_SNAPSHOT',assertion:'P54_SNAPSHOT_CATALOG_FAILED'})
 }
 const result=realtime54SqlDiagnostics({stdout:'P54_OP_PRESERVATION\n',stderr:'ERROR:  42702: P54_SNAPSHOT_CATALOG_FAILED\n'})
 assert.equal(result.operation,'P54_OP_PRESERVATION')
})
test('disposable diagnostics retain SQL test steps, reject unreviewed markers and hide raw errors',()=>{
 const steps=['NATIVE_JOIN_PROBES','RPC_TRIGGER_AND_PAYLOAD','REVOCATION','ROLLBACK','CONNECTION_AND_END']
 for(const step of steps){
  assert.deepEqual(realtime54SqlDiagnostics({stdout:`P54_OP_COMMIT\nP54_STEP_${step}\nP54_STEP_PRIVATE_SECRET\n`,stderr:'ERROR:  P0001: P54_ASSERT_WRONG_SESSION\n'}),{operation:'P54_STEP_'+step,assertion:'P54_ASSERT_WRONG_SESSION'})
 }
 for(const error of [undefined,{}, {stdout:'P54_OP_PRIVATE_SECRET',stderr:'password=secret'},
  {stderr:'ERROR:  42702: column "private-data" is ambiguous\n'},
  {stderr:'ERROR:  42702: P54_SNAPSHOT_CATALOG_FAILED secret\n'},
  {stderr:'ERROR:  42702: P54_ASSERT_PRIVATE_SECRET\n'},
  {stderr:'DETAIL:  P54_SNAPSHOT_CATALOG_FAILED\n'}]){
  assert.deepEqual(realtime54SqlDiagnostics(error),{operation:'not_reached',assertion:'P54_SQL_FAILURE_UNIDENTIFIED'})
 }
 const runner=read('scripts/validate-privacy-disposable.mjs')
 assert.match(runner,/m\.realtime54Failure=realtime54SqlDiagnostics\(error\)/)
})
test('read-only verification checks exact functions, policy expressions/roles, trigger binding and native function pins',()=>{
 const after=verifySql(source,migrations),before=verifySql(source,migrations,{before:true})
 for(const s of [after,before]){assert.match(s,/^begin read only;/);assert.match(s,/rollback;select 'chat_realtime_54_readonly_verified'/);assert.doesNotMatch(s,/\b(?:insert into|update |delete from|create |grant |set role)\b/i)}
 for(const term of ['prosrc','proowner','prosecdef','provolatile','proconfig','polroles','polpermissive','polcmd','polqual','polwithcheck','tgtype','tgenabled','tgfoid','P54_NATIVE_FUNCTION_IDENTITY','P54_MESSAGE_BOUNDARY'])assert.ok(after.includes(term),term)
 assert.ok(after.includes(installedSql(source)))
 assert.ok(before.includes(q(JSON.stringify(approvedLedgers(migrations)[2]))))
})
test('runtime validation accepts only fixed pinned local Realtime image and DB configuration',()=>{
 const result=validateRealtime(fixture(),db);assert.equal(result.version,'2.143.4');assert.equal(JSON.stringify(result).includes('never-print'),false)
 for(const change of [c=>c.Name='/supabase_realtime_windows',c=>c.Config.Image='supabase/realtime:latest',c=>c.Config.Labels['com.supabase.cli.project']='foreign',c=>c.State.Running=false,c=>c.Mounts=[{Type:'bind',Source:'/run/docker.sock'}],c=>c.HostConfig.PortBindings={'4000/tcp':[{}]},c=>c.HostConfig.NetworkMode='host',c=>c.HostConfig.Privileged=true,c=>c.NetworkSettings.Networks[net].NetworkID=id('4'),c=>c.Config.Env.push('DB_REPLICA_HOST=remote'),c=>c.Config.Env.push('DB_HOST=remote'),c=>c.Config.Env[0]='DB_HOST=remote',c=>c.Config.Env.push('DATABASE_URL=remote')]){
  const c=fixture();change(c);assert.throws(()=>validateRealtime(c,db))
 }
})
test('metadata-only probe has fixed inspect targets and does not container-exec or return environment values',()=>{
 const code=read('scripts/chat-realtime/runtime.mjs')
 assert.doesNotMatch(code,/'exec'|'psql'|fetch\(|console\./)
 assert.match(code,/controlledEnvironment\(\)/)
 const calls=[]
 assert.throws(()=>inspectRealtime({containerId:id('9')},(_file,args)=>{calls.push(args);return {status:0,stdout:JSON.stringify([{Name:'unexpected'}])}}))
 assert.equal(calls.length,1);assert.deepEqual(calls[0].slice(4),['inspect','supabase_db_'+project])
})
test('installer requires explicit owner terminal/runtime receipts, rechecks identity, never automatically retries or changes records',()=>{
 const code=read('scripts/chat-realtime/install.mjs')
 for(const term of ['localInvocation()','inspectFresh()','assertReceipts(docker.identity)','assert.deepEqual(again.docker.identity,docker.identity)','inspectRealtime(docker.identity)','--install','--inspect-read-only','--verify-read-only','result.status===0',".at(-1),readOnly?"] )assert.ok(code.includes(term),term)
 assert.doesNotMatch(code,/writeFile|unlink|cleanup\(|recover\(|console\.(?:log|error)\((?:result|source)/)
 assert.match(code,/mutation_outcome:readOnly\?'not_dispatched':dispatch==='attempted'\?'unconfirmed'/)
})
test('SQL diagnostics whitelist only fixed stages and SQLSTATE, not SQL errors or data',()=>{
 for(const name of operations){const r=diagnostics({stdout:'secret\nP54_OP_'+name,stderr:'ERROR:  42501: private data and SQL'});assert.deepEqual(r,{operation:'P54_OP_'+name,sqlstate:'42501'})}
 assert.deepEqual(diagnostics({stdout:'P54_OP_SECRET',stderr:'password=secret'}),{operation:'not_reached',sqlstate:null})
})
test('native artifact extraction is fixed and hash-pinned, never a fake send/authorize implementation',()=>{
 assert.deepEqual(dumpCommand.slice(0,1),['-c']);assert.match(dumpCommand[1],/tenant_db_dump_17.sql/)
 assert.throws(()=>validateDump('create function realtime.send() returns void as bogus'),/P54_NATIVE_DUMP_CHANGED/)
 const code=read('scripts/validate-privacy-disposable.mjs')
 assert.match(code,/if\(kind==='realtime'&&!realtime54\)continue/)
 assert.match(code,/validateDump\(dump\)/)
 assert.match(code,/roleIdentitySql\(m.nonce,'supabase_admin',true\)/)
 assert.match(code,/d\.owned\('realtime'\)/)
 assert.match(code,/if\(notice53\|\|realtime54\)/)
 assert.match(code,/await validate54\(\{sql,migrations,stage\}\)/)
 assert.doesNotMatch(code,/supabase_db_beyuno-linux-fresh|56321|--publish|--volume|--mount/)
})
test('added Realtime artifact container retains exact ownership and cleanup, with no live volumes or ports',()=>{
 const nonce='a'.repeat(24),label='io.beyuno.privacy52.owner'
 assert.equal(names(nonce).realtime,'beyuno-p52-'+nonce+'-realtime')
 const m={nonce,images:{realtime:{id:'sha256:'+id('2')}},ids:{realtime:id('1'),net:id('3')}}
 const c={...fixture(),Name:'/'+names(nonce).realtime,Config:{Labels:{[label]:nonce,'com.supabase.cli.project':'beyuno-p52-'+nonce},Entrypoint:['/bin/sh'],Cmd:dumpCommand},HostConfig:{NetworkMode:m.ids.net,Privileged:false,RestartPolicy:{Name:'no'},ReadonlyRootfs:true,Tmpfs:{'/tmp':'rw,nosuid,nodev,size=64m'},PortBindings:{}},NetworkSettings:{Networks:{[m.ids.net]:{NetworkID:m.ids.net}}}}
 validateContainer(c,m,'realtime')
 c.Config.Cmd=['-c','unexpected command'];assert.throws(()=>validateContainer(c,m,'realtime'));c.Config.Cmd=dumpCommand
 c.Mounts=[{Type:'volume',Name:'supabase_storage_beyuno-linux-fresh'}];assert.throws(()=>validateContainer(c,m,'realtime'));c.Mounts=[]
 const removed=[];cleanupResources(m,{daemon(){},absent(){return true},owned(){throw Error('must not inspect absent resources')},call(a){removed.push(a)}},()=>{})
 assert.deepEqual(m.ids,{});assert.deepEqual(removed,[])
 assert.throws(()=>inspectResource(()=>{throw Error('permission denied')},'realtime',id('1')))
})
test('disposable SQL exercises native admission, hostile permissive policies, RPC dispatch, revocation, rollback and Connections',()=>{
 const code=read('scripts/chat-realtime/disposable.sql')
 for(const label of ['NATIVE_BROADCAST_ONLY','PERMISSIVE_CANNOT_BYPASS','WRONG_SESSION','WRONG_USER','WRONG_CONVERSATION','MALFORMED_TOPIC','ANON_DENIED','PROBES_ROLLED_BACK','EXACT_RECIPIENT_SESSIONS','ONLY_EMPTY_HINT_WITH_NATIVE_RANDOM_ID','CLIENT_UPDATE_FENCED','BLOCK','END','SUSPENSION','DELETION','EXPIRY','REVOKED_SESSION','OTHER_SESSIONS_ONLY','NO_ROLLED_BACK_HINT','NO_ROLLED_BACK_MESSAGE','CONNECTION_ELIGIBLE','ENDED_CONNECTION','END_NO_HINT'])assert.ok(code.includes(label),label)
 assert.match(code,/realtime.authorize\(/);assert.match(code,/public.send_message\(/);assert.match(code,/public.end_conversation_connection/)
 assert.match(code,/rollback;\nselect 'P54_SQL_TESTS_PASSED'/)
 assert.doesNotMatch(code,/create (?:or replace )?function realtime\.|alter role|disable row level|beta_initialize_clean|beyuno-linux-fresh|56321/i)
})
