import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {names,rejectEnvironment,validateContainer,validateNetwork,identitySql,bootstrapCredentialsSql,sqlTestDiagnostics,inspectResource,cleanupResources,CANDIDATE,IMAGE_REFS} from '../scripts/validate-privacy-disposable.mjs'
const nonce='a'.repeat(24),label='io.beyuno.privacy52.owner',id=k=>k.repeat(64)
const manifest=()=>({nonce,ids:{net:id('1'),db:id('2'),auth:id('3'),storage:id('4')},images:{db:{id:'sha256:'+id('5'),cmd:['postgres','-D','/etc/postgresql']},auth:{id:'sha256:'+id('6')},storage:{id:'sha256:'+id('7')}}})
function container(m,kind='db') {return {Id:m.ids[kind],Name:'/'+names(nonce)[kind],Image:m.images[kind].id,Config:{Labels:{[label]:nonce,'com.supabase.cli.project':'beyuno-p52-'+nonce},Cmd:kind==='db'?m.images.db.cmd.concat(['-c','cluster_name=beyuno-p52-'+nonce]):['migrate']},HostConfig:{NetworkMode:m.ids.net,Privileged:false,RestartPolicy:{Name:'no'},PortBindings:{},ReadonlyRootfs:kind!=='db',Tmpfs:kind==='db'?{'/var/lib/postgresql/data':'rw,nosuid,nodev,size=1g'}:{'/tmp':'rw,nosuid,nodev,size=64m'}},Mounts:[],NetworkSettings:{Networks:{[names(nonce).net]:{NetworkID:m.ids.net}}},State:{Running:true,StartedAt:'2026-10-21T00:00:00Z'},RestartCount:0}}
function network(m){return {Id:m.ids.net,Name:names(nonce).net,Labels:{[label]:nonce,'com.supabase.cli.project':'beyuno-p52-'+nonce},Internal:true,Driver:'bridge',Containers:{[m.ids.db]:{}}}}
test('fixed new resource namespace cannot select the existing Linux project',()=>{
 assert.equal(names(nonce).db,'beyuno-p52-'+nonce+'-db')
 for(const bad of ['beyuno-linux-fresh','../docker.sock','a'.repeat(23),'A'.repeat(24)])assert.throws(()=>names(bad))
 assert.ok(IMAGE_REFS.db.includes('public.ecr.aws/supabase/postgres:17.11.0.004'))
})
test('ambient Docker, database, loader, Supabase and proxy overrides fail closed',()=>{
 rejectEnvironment({PATH:'/usr/bin',USER:'developer',NODE_ENV:'development'})
 for(const key of ['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_CONFIG','SUPABASE_DB_URL','SUPABASE_ACCESS_TOKEN','PGHOST','PGSERVICEFILE','PGPASSWORD','CONTAINERD_ADDRESS','NODE_OPTIONS','NODE_PATH','LD_PRELOAD','HTTP_PROXY','https_proxy','ALL_PROXY','NODE_USE_ENV_PROXY'])assert.throws(()=>rejectEnvironment({[key]:'do-not-print-this'}),/P52_AMBIENT_OVERRIDE/)
 assert.throws(()=>rejectEnvironment({NODE_ENV:'production'}))
})
test('owned tmpfs-only DB and internal network accepted',()=>{const m=manifest();validateContainer(container(m),m,'db',true);validateNetwork(network(m),m)})
test('network ID and name representations retain the exact same network identity proof',()=>{const m=manifest(),c=container(m);c.HostConfig.NetworkMode=names(nonce).net;c.NetworkSettings.Networks={[m.ids.net]:{NetworkID:m.ids.net}};validateContainer(c,m,'db',true)})
test('migrators require private tmpfs and read-only root filesystems',()=>{const m=manifest();for(const kind of ['auth','storage']){const c=container(m,kind);validateContainer(c,m,kind);c.HostConfig.ReadonlyRootfs=false;assert.throws(()=>validateContainer(c,m,kind))}})
const badContainers={
 'live project name':c=>{c.Name='/supabase_db_beyuno-linux-fresh'},
 'live project label':c=>{c.Config.Labels['com.supabase.cli.project']='beyuno-linux-fresh'},
 'wrong ownership label':c=>{c.Config.Labels[label]='b'.repeat(24)},
 'wrong container ID':c=>{c.Id=id('a')},
 'wrong image':c=>{c.Image='sha256:'+id('b')},
 'host networking':c=>{c.HostConfig.NetworkMode='host'},
 'privilege':c=>{c.HostConfig.Privileged=true},
 'added capabilities':c=>{c.HostConfig.CapAdd=['SYS_ADMIN']},
 'devices':c=>{c.HostConfig.Devices=[{PathOnHost:'/dev/sda6'}]},
 'host pid namespace':c=>{c.HostConfig.PidMode='host'},
 'inherited volumes':c=>{c.HostConfig.VolumesFrom=['supabase_db_beyuno-linux-fresh']},
 'published API or DB port':c=>{c.HostConfig.PortBindings={'5432/tcp':[{HostPort:'56322'}]}},
 'publish all ports':c=>{c.HostConfig.PublishAllPorts=true},
 'host bind':c=>{c.HostConfig.Binds=['/home/docker-data:/db']},
 'Docker socket mount':c=>{c.Mounts.push({Type:'bind',Source:'/run/docker.sock',Destination:'/run/docker.sock'})},
 'existing named volume':c=>{c.Mounts=[{Type:'volume',Name:'supabase_db_beyuno-linux-fresh',Destination:'/var/lib/postgresql/data'}]},
 'missing database tmpfs':c=>{c.HostConfig.Tmpfs={}},
 'unexpected tmpfs target':c=>{c.HostConfig.Tmpfs['/extra']='rw'},
 'unexpected mount specification':c=>{c.HostConfig.Mounts=[{Type:'bind',Source:'/home/docker-data',Target:'/data'}]},
 'extra network':c=>{c.NetworkSettings.Networks['supabase_network_beyuno-linux-fresh']={}},
 'wrong network identity':c=>{c.NetworkSettings.Networks[names(nonce).net].NetworkID=id('9')},
 'restarted DB':c=>{c.RestartCount=1},
 'stopped DB':c=>{c.State.Running=false},
 'wrong PostgreSQL cluster':c=>{c.Config.Cmd=['postgres','-c','cluster_name=beyuno-linux-fresh']},
 'restart policy':c=>{c.HostConfig.RestartPolicy.Name='always'},
}
for(const [description,change] of Object.entries(badContainers))test('rejects '+description+' before SQL dispatch',()=>{const m=manifest(),c=container(m);change(c);let dispatched=false;assert.throws(()=>{validateContainer(c,m,'db',true);dispatched=true});assert.equal(dispatched,false)})
test('changed start epoch is rejected independently of restart counter',()=>{const m=manifest();m.startedAt='another-epoch';assert.throws(()=>validateContainer(container(m),m,'db',true))})
test('network rejects external access, live alias and foreign members',()=>{const m=manifest();for(const change of [n=>{n.Internal=false},n=>{n.Name='supabase_network_beyuno-linux-fresh'},n=>{n.Id=id('a')},n=>{n.Containers[id('b')]={}},n=>{n.Labels[label]='wrong'},n=>{n.Labels['com.supabase.cli.project']='beyuno-linux-fresh'},n=>{n.Driver='overlay'}]){const n=network(m);change(n);assert.throws(()=>validateNetwork(n,m))}})
test('SQL identity gate is bound to fresh cluster, major version and non-superuser database owner',()=>{const sql=identitySql(nonce);for(const required of ["current_database()<>'postgres'","current_user<>'postgres'","session_user<>'postgres'","current_setting('role')<>'none'","cluster_name","beyuno-p52-"+nonce,"server_version_num","<>17","rolsuper=false"])assert.ok(sql.includes(required));assert.throws(()=>identitySql("'; arbitrary SQL"))})
test('reserved service passwords use only the native bootstrap role inside a bounded identity-checked transaction',()=>{
 const sql=bootstrapCredentialsSql(nonce,'f'.repeat(64))
 for(const required of ['begin;',"current_user<>'supabase_admin'","session_user<>'supabase_admin'","current_database()<>'postgres'",'beyuno-p52-'+nonce,"current_setting('role')<>'none'",'rolsuper=true',"lock_timeout='5s'","statement_timeout='15s'",'auth.uid()','commit;'])assert.ok(sql.includes(required))
 assert.equal(sql.match(/alter role /g).length,2);assert.match(sql,/alter role supabase_auth_admin password/);assert.match(sql,/alter role supabase_storage_admin password/)
 assert.doesNotMatch(sql,/grant\b|alter (?:role|user) postgres|nosuperuser|supautils\./i)
 for(const bad of ['',"'; arbitrary SQL",'x'.repeat(64)])assert.throws(()=>bootstrapCredentialsSql(nonce,bad))
 assert.throws(()=>bootstrapCredentialsSql('beyuno-linux-fresh','f'.repeat(64)))
})
test('candidate bytes exactly match owner-reviewed SHA256',()=>{const source=readFileSync(new URL('../supabase/pending-migrations/20261022010000_account_privacy.sql',import.meta.url));assert.equal(createHash('sha256').update(source).digest('hex'),CANDIDATE)})
test('owner entry point has no existing project target, ports, mounts, pulling or arbitrary SQL arguments',()=>{
 const source=readFileSync(new URL('../scripts/validate-privacy-disposable.mjs',import.meta.url),'utf8')
 assert.match(source,/--host',SOCKET/);assert.match(source,/SOCKET='unix:\/\/\/run\/docker\.sock'/)
 assert.match(source,/--pull=never/);assert.match(source,/d\.owned\('db',true\).*\n.*m\.ids\.db,'psql'/)
 assert.match(source,/const sql=body=>dispatchSql\('postgres',identitySql\(m\.nonce\)\+'\\n'\+body\)/)
 assert.equal(source.match(/dispatchSql\('supabase_admin'/g).length,3)
 assert.match(source,/if\(realtime54\)\{[\s\S]*validateDump\(dump\)[\s\S]*roleIdentitySql\(m.nonce,'supabase_admin',true\)/)
 assert.match(source,/stage\('bootstrap-service-credentials'\);dispatchSql\('supabase_admin',bootstrapCredentialsSql\(m\.nonce,password\)\)/)
 assert.match(source,/POSTGRES_USER:'supabase_admin',POSTGRES_HOST:'\/var\/run\/postgresql'/)
 assert.match(source,/--network',m\.ids\.net/);assert.match(source,/m\.ids\.db,'psql'/)
 assert.match(source,/c\.State\.Status,'created','P52_PREVIOUSLY_STARTED_CONTAINER'/)
 assert.match(source,/--internal/);assert.match(source,/--tmpfs/);assert.match(source,/flag:'wx'/)
 assert.doesNotMatch(source,/\b(?:sudo|npx)\b|\['(?:pull|prune)'|--publish|--mount|--volume|supabase_db_beyuno-linux-fresh|56321|56322/)
 assert.match(source,/args\.length===1&&args\[0\]==='--run'/)
 assert.match(source,/d\.owned\(kind\);d\.call\(\['rm','--force',m\.ids\[kind\]\]\);assert\.ok\(d\.absent\(kind\)/)
})

const notFound=(kind,target)=>Object.assign(Error('not printed'),{status:1,signal:null,stdout:'[]\n',stderr:kind==='net'?`Error response from daemon: network ${target} not found\n`:`Error: No such container: ${target}\n`})
test('Docker network not-found response and container not-found responses establish exact-target absence',()=>{
 for(const kind of ['net','db','auth','storage']){
  const target=manifest().ids[kind],error=notFound(kind,target)
  assert.equal(inspectResource(()=>{throw error},kind,target),null)
  error.stderr=`Error: No such object: ${target}\n`
  assert.equal(inspectResource(()=>{throw error},kind,target),null)
 }
 const target=names(nonce).net
 assert.equal(inspectResource(()=>{throw notFound('net',target)},'net',target),null)
})
test('missing-resource classification rejects wrong targets, permissions, transport, timeouts and ambiguous output',()=>{
 const target=id('1')
 for(const changes of [{stderr:`Error response from daemon: network ${id('a')} not found`},{stderr:`Error response from daemon: network ${target} not found\npermission denied`},{stderr:'permission denied'},{stderr:'Cannot connect to the Docker daemon'},{code:'ETIMEDOUT'},{code:'ENOENT'},{signal:'SIGTERM'},{status:125},{stdout:''},{stdout:'[{}]'}]){
  const error=Object.assign(notFound('net',target),changes)
  assert.throws(()=>inspectResource(()=>{throw error},'net',target))
 }
 for(const output of ['[]','null','[null]','[{},{}]','not JSON'])assert.throws(()=>inspectResource(()=>output,'net',target))
 let calls=0
 assert.throws(()=>inspectResource(()=>{calls++;return '[]'},'net','supabase_network_beyuno-linux-fresh'))
 assert.equal(calls,0)
})
function cleanupFake(m,{empty=false,networkProbeFailure=false,foreign=false,wrongOwner=false,wrongDaemon=false}={}){
 const remaining=new Map(empty?[]:Object.entries(m.ids).map(([k,v])=>[v,k])),calls=[],saved=[]
 const call=args=>{
  calls.push(args)
  const inspect=args[1]==='inspect',target=inspect?args[2]:args.at(-1),kind=remaining.get(target)
  if(inspect){
   if(!kind){if(networkProbeFailure&&args[0]==='network')throw Object.assign(notFound('net',target),{stderr:'permission denied'});throw notFound(args[0]==='network'?'net':'db',target)}
   if(kind==='net'){const n=network(m);n.Containers=Object.fromEntries([...remaining].filter(([,k])=>k!=='net').map(([v])=>[v,{}]));if(foreign)n.Containers[id('e')]={};return JSON.stringify([n])}
   const c=container(m,kind);if(wrongOwner)c.Config.Labels[label]='wrong';return JSON.stringify([c])
  }
  assert.ok(args[0]==='rm'||args[0]==='network'&&args[1]==='rm','unexpected cleanup command')
  assert.ok(kind,'only owned fake resources may be removed');remaining.delete(target);return target
 }
 const resource=(kind,target=m.ids[kind])=>inspectResource(call,kind,target)
 const d={call,resource,daemon(){assert.equal(wrongDaemon,false,'P52_DAEMON_CHANGED')},inspect:kind=>{const r=resource(kind);assert.ok(r);return r},absent:kind=>resource(kind)===null}
 d.owned=kind=>{d.daemon();validateNetwork(d.inspect('net'),m);return validateContainer(d.inspect(kind),m,kind)}
 return {d,calls,remaining,saved,save:()=>saved.push(structuredClone(m))}
}
test('cleanup confirms network absence after removal and checkpoints all four exact IDs',()=>{
 const m=manifest(),original={...m.ids},f=cleanupFake(m)
 cleanupResources(m,f.d,f.save)
 assert.deepEqual(m.ids,{});assert.equal(f.remaining.size,0);assert.equal(f.saved.length,4)
 assert.deepEqual(f.calls.filter(a=>a[0]==='rm'||a[1]==='rm'),[['rm','--force',original.auth],['rm','--force',original.storage],['rm','--force',original.db],['network','rm',original.net]])
})
test('net-only stale cleanup record with already-absent network reconciles without removal or SQL',()=>{
 const m=manifest();m.ids={net:m.ids.net};m.pending=null;m.status='failed';m.sqlstate='42501'
 const f=cleanupFake(m,{empty:true});cleanupResources(m,f.d,f.save)
 assert.deepEqual(m.ids,{});assert.equal(m.status,'failed');assert.equal(m.sqlstate,'42501');assert.equal(f.saved.length,1)
 assert.deepEqual(f.calls,[['network','inspect',id('1')]])
})
test('cleanup preserves uncertainty when post-removal network inspection is denied',()=>{
 const m=manifest(),f=cleanupFake(m,{networkProbeFailure:true})
 assert.throws(()=>cleanupResources(m,f.d,f.save));assert.deepEqual(m.ids,{net:id('1')});assert.equal(f.remaining.size,0);assert.equal(f.saved.length,3)
})
test('wrong ownership, daemon or foreign network members prevent removal',()=>{
 for(const options of [{foreign:true},{wrongOwner:true},{wrongDaemon:true}]){const m=manifest(),f=cleanupFake(m,options);assert.throws(()=>cleanupResources(m,f.d,f.save));assert.equal(f.remaining.size,4);assert.equal(f.saved.length,0);assert.ok(f.calls.every(a=>a[1]==='inspect'))}
})
test('uncertain create reconciles only its exact missing nonce name',()=>{
 const m=manifest();m.ids={};m.pending='net';const f=cleanupFake(m,{empty:true})
 cleanupResources(m,f.d,f.save);assert.equal(m.pending,null);assert.deepEqual(m.ids,{});assert.deepEqual(f.calls,[['network','inspect',names(nonce).net]])
})
test('fixed SQL inventory covers real constraints and explicitly distinguishes simulated effects',()=>{
 const sql=readFileSync(new URL('../scripts/account-privacy/disposable/checks.sql',import.meta.url),'utf8')
 for(const check of ['SCHEMA_AND_GRANTS','AUTHORIZATION_AND_SELF_EXPORT','SESSION_FRESHNESS_AND_FIXTURE_EXCLUSION','PHOTO_METADATA_FIXTURE','TRANSACTION_ROLLBACK','CLOSURE_AND_REPLAY_FENCES','ERASURE_METADATA_AND_DEFERRED_TRIGGERS','COMMITTED_STATE'])assert.ok(sql.includes('P52_PASS_'+check))
 for(const check of ['OTHER_SESSION','EXPIRED_SESSION','MISSING_SESSION','STALE_PASSWORD','REGISTERED_FIXTURE','PENDING_PHOTO','IDENTITY_DATA_REMAINS','FAILED_FINISH_ATOMIC','OTHER_ACCOUNTS_UNCHANGED','OTHER_IDENTITIES_UNCHANGED','PUBLICATION_SEALED','BETA_UNINITIALIZED'])assert.ok(sql.includes(check))
 assert.match(sql,/set constraints all immediate;\nselect 'P52_OP_ERASURE_COMMIT';\ncommit;/)
 assert.match(sql,/begin read only;/);assert.match(sql,/not a browser, Auth-server deletion or physical-file deletion test/)
 assert.doesNotMatch(sql,/beta_initialize_clean\s*\(|truncate\b|drop schema/i)
})
const checks=readFileSync(new URL('../scripts/account-privacy/disposable/checks.sql',import.meta.url),'utf8')
test('role escalation checks the client SET capability without assuming SET ROLE changes session_user',()=>{
 assert.match(checks,/p52_ok\('ROLE_ESCALATION',not pg_has_role\('authenticated','account_privacy_backend','SET'\)\)/)
 assert.doesNotMatch(checks,/p52_denied\('ROLE_ESCALATION'|'set role account_privacy_backend'/i)
 assert.match(checks,/p52_denied\('WORKER_CALL','authenticated','select private\.privacy_job/)
 assert.match(checks,/pg_has_role\('authenticated','account_privacy_backend','MEMBER'\)/)
 const candidate=readFileSync(new URL('../supabase/pending-migrations/20261022010000_account_privacy.sql',import.meta.url),'utf8')
 assert.match(candidate,/grant account_privacy_backend to postgres;/)
})
test('SQL failure diagnostics recognize every literal assertion and denial identifier',()=>{
 for(const [,kind,label] of checks.matchAll(/pg_temp\.p52_(ok|denied)\('([A-Z][A-Z0-9_]*)'/g)){
  const identifier='P52_'+(kind==='ok'?'ASSERT_':'DENIAL_')+label
  const parsed=sqlTestDiagnostics({stderr:'ERROR:  P0001: '+identifier+'\n'},checks)
  assert.equal(parsed.failure,identifier)
 }
 assert.equal(sqlTestDiagnostics({stderr:'psql:<stdin>:181: ERROR:  P0001: P52_POSTCOMMIT_STATE\n'},checks).failure,'P52_POSTCOMMIT_STATE')
})
test('SQL failure diagnostics track only reviewed section markers and passed categories',()=>{
 const markers=[...checks.matchAll(/^select '(P52_STEP_[A-Z_]+)';$/gm)].map(([,marker])=>marker)
 assert.equal(markers.length,9);assert.equal(new Set(markers).size,9)
 const pass=[...checks.matchAll(/^select '(P52_PASS_[A-Z_]+)';$/gm)].map(([,marker])=>marker)
 assert.equal(pass.length,8)
 for(const step of markers)assert.equal(sqlTestDiagnostics({stdout:step+'\n'},checks).step,step)
 const parsed=sqlTestDiagnostics({stdout:markers.join('\n')+'\n'+pass.join('\n')+'\nP52_STEP_UNREVIEWED\nP52_PASS_UNREVIEWED\n'},checks)
 assert.equal(parsed.step,'P52_STEP_COMMITTED_STATE');assert.deepEqual(parsed.passedChecks,pass)
 assert.deepEqual(sqlTestDiagnostics({},checks),{failure:'P52_SQL_TEST_FAILURE_UNIDENTIFIED',step:'not_reached',passedChecks:[]})
})
test('denial mismatch diagnostics distinguish no rejection from an unexpected SQLSTATE',()=>{
 assert.match(checks,/P52_EXPECTED=%s P52_OBSERVED=%s/)
 for(const observed of ['NO_ERROR','42501','PT409','23503']){
  const parsed=sqlTestDiagnostics({stderr:'ERROR:  P0001: P52_DENIAL_PENDING_PHOTO\nDETAIL:  P52_EXPECTED=PT409 P52_OBSERVED='+observed+'\n'},checks)
  assert.deepEqual(parsed,{failure:'P52_DENIAL_PENDING_PHOTO',step:'not_reached',passedChecks:[],expectedSqlstate:'PT409',observedSqlstate:observed})
 }
})
test('SQL diagnostics never expose raw output, SQL, user data or unreviewed identifiers',()=>{
 const secret='PRIVATE_PASSWORD_BEARER_EMAIL_LINK'
 for(const stderr of ['ERROR:  P0001: P52_ASSERT_'+secret+'\n','ERROR:  P0001: P52_ASSERT_ROLE_ESCALATION '+secret+'\n','CONTEXT: P52_ASSERT_ROLE_ESCALATION '+secret+'\n','ERROR:  42501: '+secret+'\nCONTEXT: P52_ASSERT_ROLE_ESCALATION\n']){
  const parsed=sqlTestDiagnostics({stdout:secret+'\n{"token":"'+secret+'"}\nP52_STEP_AUTHORIZATION_AND_SELF_EXPORT\nP52_PASS_SCHEMA_AND_GRANTS\n',stderr},checks)
  assert.deepEqual(parsed,{failure:'P52_SQL_TEST_FAILURE_UNIDENTIFIED',step:'P52_STEP_AUTHORIZATION_AND_SELF_EXPORT',passedChecks:['P52_PASS_SCHEMA_AND_GRANTS']})
  assert.equal(JSON.stringify(parsed).includes(secret),false)
 }
 const parsed=sqlTestDiagnostics({stderr:'ERROR:  P0001: P52_DENIAL_OTHER_SESSION\nDETAIL:  P52_EXPECTED=42501 P52_OBSERVED='+secret+'\n'},checks)
 assert.equal(parsed.failure,'P52_DENIAL_OTHER_SESSION');assert.equal(parsed.expectedSqlstate,undefined);assert.equal(JSON.stringify(parsed).includes(secret),false)
})
test('unknown SQL operations and interruptions retain progress without inventing a failure assertion',()=>{
 const parsed=sqlTestDiagnostics({stdout:'P52_STEP_PHOTO_METADATA_FIXTURE\n',stderr:'ERROR:  P0001: protected operation refused\nCONTEXT: SQL text omitted\n'},checks)
 assert.deepEqual(parsed,{failure:'P52_SQL_TEST_FAILURE_UNIDENTIFIED',step:'P52_STEP_PHOTO_METADATA_FIXTURE',passedChecks:[]})
 assert.equal(sqlTestDiagnostics({code:'ETIMEDOUT',stdout:'P52_STEP_TRANSACTION_ROLLBACK\n'},checks).failure,'P52_SQL_TEST_FAILURE_UNIDENTIFIED')
 const source=readFileSync(new URL('../scripts/validate-privacy-disposable.mjs',import.meta.url),'utf8')
 assert.match(source,/if\(m\.stage==='sql-authorization-and-trigger-tests'\)m\.sqlTest=sqlTestDiagnostics\(error,tests\)/)
 assert.doesNotMatch(source,/console\.(?:log|error)\(error(?:\.stdout|\.stderr|\.message)?\)/)
})
test('erasure correction preserves the previous six passing categories byte-for-byte',()=>{
 const prefix=checks.split("select 'P52_STEP_ERASURE_METADATA_AND_DEFERRED_TRIGGERS';")[0]
 assert.equal(createHash('sha256').update(prefix).digest('hex'),'cd110aceaf38c6c6713433065558ebeaa4af46958dd476ab06443ba84d557958')
})
test('Storage simulation first requires rejection and uses transaction-local scope for one ledger-owned metadata key',()=>{
 const section=checks.slice(checks.indexOf("select 'P52_OP_ERASURE_STORAGE_DIRECT_DELETE_REJECTION';"),checks.indexOf("select 'P52_OP_ERASURE_OBJECT_WORKER_ROLE';"))
 assert.match(section,/p52_denied\('RAW_STORAGE_DELETE','postgres',format\('delete from storage\.objects where bucket_id=%L and name=%L'/)
 assert.match(section,/p52_ok\('STORAGE_DELETE_PROTECTION_PRESENT'/)
 assert.match(section,/p52_ok\('STORAGE_GUARD_PRESERVED_OBJECT'/)
 const enabled=section.indexOf("set_config('storage.allow_delete_query','true',true)")
 assert.ok(enabled>section.indexOf("p52_ok('STORAGE_DELETE_OWNERSHIP'"))
 assert.ok(section.indexOf("p52_ok('STORAGE_METADATA_OWNER_CONTEXT'")<enabled)
 assert.match(section,/delete from storage\.objects o where o\.bucket_id='private-profile-photos' and o\.name=current_setting\('p52.key'\)/)
 assert.match(section,/d\.id=current_setting\('p52.request'\)::uuid and d\.user_id=current_setting\('p52.a'\)::uuid and k\.object_key=o\.name/)
 assert.match(section,/get diagnostics affected=row_count/);assert.match(section,/p52_ok\('STORAGE_EXACT_METADATA_DELETE',affected=1\)/)
 assert.equal(section.match(/set_config\('storage.allow_delete_query',coalesce\(prior,'false'\),true\)/g).length,2)
 assert.match(section,/exception when others then .*;raise;end;/)
 assert.match(section,/p52_ok\('STORAGE_DELETE_CONTEXT_RESTORED'/);assert.match(section,/p52_ok\('STORAGE_METADATA_ABSENT'/)
 assert.equal(checks.match(/set_config\('storage.allow_delete_query','true',true\)/g).length,1)
 assert.doesNotMatch(checks,/disable trigger|session_replication_role|alter (role|database|system)|set_config\('storage.allow_delete_query','true',false\)/i)
})
test('worker calls retain the limited role and definer boundary without direct deletion-table grants',()=>{
 assert.match(checks,/set local role account_privacy_backend;\nselect 'P52_OP_ERASURE_OBJECT_WORKER_CONTEXT';/)
 assert.match(checks,/set local role account_privacy_backend;\nselect pg_temp.p52_ok\('FINISH_ROLE_CONTEXT'/)
 assert.match(checks,/p52_ok\('WORKER_NO_DIRECT_DELETION_TABLE_ACCESS'/)
 const candidate=readFileSync(new URL('../supabase/pending-migrations/20261022010000_account_privacy.sql',import.meta.url),'utf8')
 for(const name of ['privacy_job','privacy_object_verified','privacy_finish_operational'])assert.match(candidate,new RegExp('create function private\\.'+name+'\\([^]*?language plpgsql security definer set search_path=\'\''))
 assert.match(candidate,/revoke all on private.account_deletions,private.account_deletion_objects from public,anon,authenticated,service_role,account_privacy_backend/)
 assert.doesNotMatch(candidate,/storage.allow_delete_query/)
})
test('worker context assertions inspect empty claims without requiring Auth or Storage schema privileges',()=>{
 for(const label of ['OBJECT_VERIFIER_ROLE_CONTEXT','FINISH_ROLE_CONTEXT']){
  const statement=checks.match(new RegExp("select pg_temp\\.p52_ok\\('"+label+"',([^;]+);"))?.[0]
  assert.ok(statement)
  for(const predicate of ["session_user='postgres'","current_user='account_privacy_backend'","current_setting('role')='account_privacy_backend'","current_setting('request.jwt.claims',true)::jsonb='{}'::jsonb","nullif(current_setting('request.jwt.claim.sub',true),'') is null"])assert.ok(statement.includes(predicate))
  assert.doesNotMatch(statement,/\b(?:auth|storage|private)\./)
 }
 const block=checks.slice(checks.indexOf("select 'P52_OP_ERASURE_OBJECT_WORKER_ROLE';"),checks.indexOf("select 'P52_OP_ERASURE_OBJECT_VERIFIED';"))
 assert.match(block,/set local role account_privacy_backend;\nselect 'P52_OP_ERASURE_OBJECT_WORKER_CONTEXT';/)
 assert.doesNotMatch(block,/\b(?:auth|storage|private)\.|set_config\(/)
 assert.match(checks,/select 'P52_OP_ERASURE_OBJECT_VERIFIED';\nselect private\.privacy_object_verified\(/)
 // Fix the test's caller-side assumption, never grant schema access or elevate
 // its assertion helper to make the mistaken auth.uid() call succeed.
 assert.doesNotMatch(checks,/grant\s+.*\b(?:auth|storage)\b|security definer/i)
})
test('worker-role diagnostics distinguish SET ROLE from caller-context evaluation without exposing SQL errors',()=>{
 const step='P52_STEP_ERASURE_METADATA_AND_DEFERRED_TRIGGERS',role='P52_OP_ERASURE_OBJECT_WORKER_ROLE',context='P52_OP_ERASURE_OBJECT_WORKER_CONTEXT'
 for(const [stdout,operation] of [[`${step}\n${role}\n`,role],[`${step}\n${role}\n${context}\n`,context]]){
  const result=sqlTestDiagnostics({stdout,stderr:'ERROR:  42501: permission denied for schema auth\nCONTEXT: PRIVATE SQL OR TOKEN\n'},checks)
  assert.deepEqual(result,{failure:'P52_SQL_TEST_FAILURE_UNIDENTIFIED',step,passedChecks:[],operation})
  assert.doesNotMatch(JSON.stringify(result),/permission denied|PRIVATE SQL OR TOKEN|schema auth/)
 }
})
test('every fixed erasure operation marker is sanitized and unknown markers cannot escape',()=>{
 const markers=[...checks.matchAll(/^select '(P52_OP_[A-Z_]+)';$/gm)].map(([,marker])=>marker)
 assert.ok(markers.length>=18);assert.equal(new Set(markers).size,markers.length)
 for(const operation of markers){
  const parsed=sqlTestDiagnostics({stdout:'P52_STEP_ERASURE_METADATA_AND_DEFERRED_TRIGGERS\n'+operation+'\nP52_OP_PRIVATE_BEARER_SECRET\n',stderr:'ERROR:  42501: PRIVATE SQL AND USER DATA\n'},checks)
  assert.deepEqual(parsed,{failure:'P52_SQL_TEST_FAILURE_UNIDENTIFIED',step:'P52_STEP_ERASURE_METADATA_AND_DEFERRED_TRIGGERS',passedChecks:[],operation})
 }
 const progressed=sqlTestDiagnostics({stdout:'P52_STEP_ERASURE_METADATA_AND_DEFERRED_TRIGGERS\nP52_OP_ERASURE_COMMIT\nP52_STEP_COMMITTED_STATE\n'},checks)
 assert.equal(progressed.operation,undefined)
 assert.equal(sqlTestDiagnostics({stdout:'P52_OP_ERASURE_AUTH_SOFT_DELETE\n'},checks).operation,undefined)
})
