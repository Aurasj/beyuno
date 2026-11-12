// Single-purpose owner command. Imports perform no Docker or database I/O.
import assert from 'node:assert/strict'
import {execFileSync,execFile} from 'node:child_process'
import {randomBytes,createHash} from 'node:crypto'
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,lstatSync,realpathSync,unlinkSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {verifiedMigrations,verifiedInputs} from './linux-fresh/project.mjs'
import {newScenario,createSql} from './linux-dev/scenario.mjs'
import {upgradeSql,upgradeOperations} from './disclosure-notice/upgrade.mjs'
import {validate55} from './push/disposable.mjs'
import {validate56} from './photo-ingress/disposable.mjs'
import {validatePushOnce} from './push/one-shot-disposable.mjs'
import {validate54,validateDump,dumpCommand} from './chat-realtime/disposable.mjs'
import {operations as realtime54Operations} from './chat-realtime/upgrade.mjs'
import {imageRefs as realtimeImages} from './chat-realtime/runtime.mjs'
import {noticeMigration} from './linux-dev/schema.mjs'
import {solverDigest} from './matching-shadow-precomputation.mjs'
export const CANDIDATE='0f649c0411dbffe457b973e7c3dfa2d1172e8588fe924b3402b89eae4bb81c56'
export const IMAGE_REFS=Object.freeze({db:['public.ecr.aws/supabase/postgres:17.11.0.004'],auth:['public.ecr.aws/supabase/gotrue:v2.197.0','supabase/gotrue:v2.197.0'],storage:['public.ecr.aws/supabase/storage-api:v1.82.1','supabase/storage-api:v1.82.1'],realtime:realtimeImages})
const ROOT='/home/developer/Projects/beyuno',SOCKET='unix:///run/docker.sock',LABEL='io.beyuno.privacy52.owner'
const q=v=>"'"+String(v).replaceAll("'","''")+"'",hash=v=>createHash('sha256').update(v).digest('hex')
const A='10000000-0000-4000-8000-000000000001',B='10000000-0000-4000-8000-000000000002'
export function names(nonce){assert.match(nonce,/^[a-f0-9]{24}$/);return Object.fromEntries(['net','db','auth','storage','realtime'].map(k=>[k,`beyuno-p52-${nonce}-${k}`]))}
export function rejectEnvironment(env){for(const k of Object.keys(env))if(/^(DOCKER_|SUPABASE_|PG|CONTAINERD_|NODE_OPTIONS$|NODE_PATH$|LD_|HTTP_PROXY$|HTTPS_PROXY$|ALL_PROXY$|NODE_USE_ENV_PROXY$)/i.test(k))throw Error('P52_AMBIENT_OVERRIDE');assert.notEqual(env.NODE_ENV,'production')}
function roleIdentitySql(nonce,role,superuser){names(nonce);return `do $identity$ begin if current_database()<>'postgres' or current_user<>${q(role)} or session_user<>${q(role)} or current_setting('role')<>'none' or current_setting('cluster_name')<>${q('beyuno-p52-'+nonce)} or current_setting('server_version_num')::int/10000<>17 or not exists(select 1 from pg_roles where rolname=current_user and rolsuper=${superuser}) then raise exception 'P52_DATABASE_IDENTITY';end if;end $identity$;`}
export function identitySql(nonce){return roleIdentitySql(nonce,'postgres',false)}
export function bootstrapCredentialsSql(nonce,password){
 assert.match(password,/^[a-f0-9]{64}$/)
 // Only these two fresh-cluster service passwords need the native bootstrap role.
 return `begin;set local lock_timeout='5s';set local statement_timeout='15s';${roleIdentitySql(nonce,'supabase_admin',true)}
 do $$begin if not exists(select 1 from pg_roles where rolname='supabase_auth_admin') or not exists(select 1 from pg_roles where rolname='supabase_storage_admin') or to_regprocedure('auth.uid()') is null then raise exception 'P52_BASE_SCHEMA_MISSING';end if;end$$;
 alter role supabase_auth_admin password ${q(password)};alter role supabase_storage_admin password ${q(password)};commit;`
}
export function sqlTestDiagnostics(error,source){
 // Only literal identifiers from the reviewed checks.sql may leave this process.
 const failures=new Set([...source.matchAll(/pg_temp\.p52_(ok|denied)\('([A-Z][A-Z0-9_]*)'/g)].map(([,kind,label])=>'P52_'+(kind==='ok'?'ASSERT_':'DENIAL_')+label))
 failures.add('P52_POSTCOMMIT_STATE')
 const literals=prefix=>new Set([...source.matchAll(new RegExp("^select 'P52_"+prefix+"_([A-Z_]+)';$",'gm'))].map(([,name])=>'P52_'+prefix+'_'+name))
 const steps=literals('STEP'),passes=literals('PASS'),lines=String(error?.stdout??'').split(/\r?\n/)
 const stderr=String(error?.stderr??''),header=stderr.match(/^(?:psql:<stdin>:\d+:[ \t]*)?ERROR:[ \t]+([A-Z0-9]{5}):[ \t]+([^\r\n]*)\r?$/m)
 const failure=header?.[1]==='P0001'&&failures.has(header[2])?header[2]:'P52_SQL_TEST_FAILURE_UNIDENTIFIED'
 const stepIndex=lines.findLastIndex(v=>steps.has(v))
 const result={failure,step:stepIndex<0?'not_reached':lines[stepIndex],passedChecks:lines.filter(v=>passes.has(v))}
 const operations=literals('OP'),operation=lines.slice(stepIndex+1).filter(v=>operations.has(v)).at(-1)
 if(stepIndex>=0&&operation)result.operation=operation
 if(failure.startsWith('P52_DENIAL_')){
  const detail=stderr.match(/^DETAIL:[ \t]+P52_EXPECTED=(42501|PT409) P52_OBSERVED=(NO_ERROR|[A-Z0-9]{5})\r?$/m)
  if(detail){result.expectedSqlstate=detail[1];result.observedSqlstate=detail[2]}
 }
 return result
}
// Fixed upgrade phase markers are diagnostic SELECTs, not SQL/data output.
export function notice53UpgradeDiagnostics(error){
 // Retain parsing of the previous fixed lock marker for historical diagnostics.
 const operations=new Set([...upgradeOperations.map(v=>'P53_OP_'+v),'P53_OP_TABLE_WRITE_EXCLUSION_LOCKS'])
 const operation=String(error?.stdout??'').split(/\r?\n/).filter(v=>operations.has(v)).at(-1)??'not_reached'
 const stderr=String(error?.stderr??'')
 const lock=operation==='P53_OP_TABLE_WRITE_EXCLUSION_LOCKS'&&/^(?:psql:<stdin>:\d+:[ \t]*)?ERROR:[ \t]+42501:[ \t]+P53_TABLE_LOCK_PERMISSION\r?$/m.test(stderr)
 const result={operation}
 if(lock){
  result.failure='P53_TABLE_LOCK_PERMISSION'
  const schema=stderr.match(/^DETAIL:[ \t]+(P53_SCHEMA_(?:AUTH|STORAGE|PUBLIC|PRIVATE))\r?$/m)?.[1]
  if(schema)result.schema=schema
 }
 return result
}
export function realtime54SqlDiagnostics(error){
 const allowed=new Set([...realtime54Operations.map(v=>'P54_OP_'+v),
  ...['NATIVE_JOIN_PROBES','RPC_TRIGGER_AND_PAYLOAD','REVOCATION','ROLLBACK','CONNECTION_AND_END'].map(v=>'P54_STEP_'+v)])
 const operation=String(error?.stdout??'').split(/\r?\n/).filter(v=>allowed.has(v)).at(-1)??'not_reached'
 // SQLSTATE is retained separately; a catalog diagnostic can have any error
 // class, including 42702. Never expose the original PostgreSQL message/context.
 const header=String(error?.stderr??'').match(/^(?:psql:<stdin>:\d+:[ \t]*)?ERROR:[ \t]+([A-Z0-9]{5}):[ \t]+([^\r\n]*)\r?$/m)
 const assertion=header?.[2]==='P54_SNAPSHOT_CATALOG_FAILED'?header[2]
  :header?.[1]==='P0001'&&/^P54_ASSERT_[A-Z0-9_]+$/.test(header[2])?header[2]:'P54_SQL_FAILURE_UNIDENTIFIED'
 return {operation,assertion}
}
export function inspectResource(call,kind,target){
 assert.ok(['net','db','auth','storage','realtime'].includes(kind));assert.ok(typeof target==='string'&&(/^[a-f0-9]{64}$/.test(target)||new RegExp('^beyuno-p52-[a-f0-9]{24}-'+kind+'$').test(target)),'P52_RESOURCE_TARGET_REJECTED')
 try{const result=JSON.parse(call([kind==='net'?'network':'container','inspect',target]));assert.ok(Array.isArray(result)&&result.length===1&&result[0]&&typeof result[0]==='object','P52_INSPECTION_RESPONSE_REJECTED');return result[0]}
 catch(e){
  // A matching server not-found response proves absence; permissions, transport,
  // timeouts, malformed JSON and errors about another target never do.
  const messages=[`No such object: ${target}`,`No such ${kind==='net'?'network':'container'}: ${target}`]
  if(kind==='net')messages.push(`network ${target} not found`)
  const stderr=String(e.stderr??'').trim()
  if(e.status===1&&!e.signal&&!e.code&&String(e.stdout??'').trim()==='[]'&&messages.some(v=>[v,'Error: '+v,'Error response from daemon: '+v].includes(stderr)))return null
  throw e
 }
}
export function validateContainer(c,m,kind,running=false){
 assert.equal(c.Id,m.ids[kind]);assert.equal(c.Name,'/'+names(m.nonce)[kind]);assert.equal(c.Config.Labels[LABEL],m.nonce)
 assert.equal(c.Config.Labels['com.supabase.cli.project'],'beyuno-p52-'+m.nonce);assert.equal(c.Image,m.images[kind].id)
 assert.ok([m.ids.net,names(m.nonce).net].includes(c.HostConfig.NetworkMode));assert.equal(c.HostConfig.Privileged,false)
 assert.ok(!c.HostConfig.CapAdd?.length&&!c.HostConfig.Devices?.length&&!c.HostConfig.PidMode&&!c.HostConfig.VolumesFrom?.length)
 assert.ok(!c.HostConfig.PublishAllPorts&&!Object.keys(c.HostConfig.PortBindings??{}).length&&!c.HostConfig.Binds?.length)
 assert.equal(c.HostConfig.RestartPolicy.Name,'no')
 // Docker's --tmpfs is stored separately from inspected bind/volume mounts.
 assert.deepEqual(c.HostConfig.Tmpfs,kind==='db'?{'/var/lib/postgresql/data':'rw,nosuid,nodev,size=1g'}:{'/tmp':'rw,nosuid,nodev,size=64m'})
 assert.deepEqual(c.Mounts,[]);assert.ok(!c.HostConfig.Mounts?.length)
 if(kind!=='db')assert.equal(c.HostConfig.ReadonlyRootfs,true)
 if(kind==='realtime'){assert.deepEqual(c.Config.Entrypoint,['/bin/sh']);assert.deepEqual(c.Config.Cmd,dumpCommand)}
 const keys=Object.keys(c.NetworkSettings.Networks);assert.equal(keys.length,1);assert.ok([m.ids.net,names(m.nonce).net].includes(keys[0]));const net=c.NetworkSettings.Networks[keys[0]]
 assert.ok(!net.NetworkID||net.NetworkID===m.ids.net)
 if(running){assert.equal(c.State.Running,true);assert.equal(net.NetworkID,m.ids.net);assert.equal(c.RestartCount,0)}
 if(kind==='db'){
  assert.deepEqual(c.Config.Cmd,m.images.db.cmd.concat(['-c','cluster_name=beyuno-p52-'+m.nonce]))
  if(m.startedAt)assert.equal(c.State.StartedAt,m.startedAt,'P52_DATABASE_RESTARTED')
 }
 return c
}
export function validateNetwork(n,m){assert.equal(n.Id,m.ids.net);assert.equal(n.Name,names(m.nonce).net);assert.equal(n.Labels[LABEL],m.nonce);assert.equal(n.Labels['com.supabase.cli.project'],'beyuno-p52-'+m.nonce);assert.equal(n.Internal,true);assert.equal(n.Driver,'bridge');assert.ok(Object.keys(n.Containers??{}).every(id=>Object.values(m.ids).includes(id)),'P52_UNOWNED_NETWORK_MEMBER')}
function readManifest(path){
 assert.match(path,/^\/tmp\/beyuno-p52-[A-Za-z0-9]+\/run\.json$/);const dir=path.slice(0,-9),s=lstatSync(dir),f=lstatSync(path)
 assert.equal(realpathSync(dir),dir);assert.ok(s.isDirectory()&&s.uid===process.getuid()&&(s.mode&0o777)===0o700)
 assert.ok(f.isFile()&&!f.isSymbolicLink()&&f.nlink===1&&f.uid===process.getuid()&&(f.mode&0o777)===0o600)
 const m=JSON.parse(readFileSync(path,'utf8'));names(m.nonce);assert.equal(m.schema,1);assert.equal(m.candidate,CANDIDATE)
 for(const [kind,img] of Object.entries(m.images)){assert.ok(IMAGE_REFS[kind]?.includes(img.ref));assert.match(img.id,/^sha256:[a-f0-9]{64}$/)}
 for(const [kind,id] of Object.entries(m.ids)){assert.ok(['net','db','auth','storage','realtime'].includes(kind));assert.match(id,/^[a-f0-9]{64}$/)}
 assert.ok(m.pending===null||['net','db','auth','storage','realtime'].includes(m.pending));return m
}
function client(dir,m){
 const env={PATH:'/usr/bin:/bin',HOME:dir,LANG:'C.UTF-8',LC_ALL:'C.UTF-8'},args=['--config',dir+'/docker','--host',SOCKET]
 const call=(a,input,timeout=120000)=>execFileSync('/usr/bin/docker',args.concat(a),{env,cwd:ROOT,input,encoding:'utf8',timeout,maxBuffer:8*1024*1024,stdio:['pipe','pipe','pipe']}).trim()
 const callAsync=(a,input)=>new Promise((resolve,reject)=>{
  const child=execFile('/usr/bin/docker',args.concat(a),{env,cwd:ROOT,encoding:'utf8',timeout:120000,maxBuffer:8*1024*1024},(error,stdout,stderr)=>{
   if(error){error.stderr=stderr;reject(error)}else resolve(stdout.trim())
  });child.stdin.end(input)
 })
 const daemon=()=>assert.equal(call(['info','--format','{{.ID}}']),m.daemon,'P52_DAEMON_CHANGED')
 const resource=(kind,target=m.ids[kind])=>inspectResource(call,kind,target)
 const inspect=kind=>{const result=resource(kind);assert.ok(result,'P52_RESOURCE_MISSING');return result}
 const owned=(kind,running=false)=>{daemon();validateNetwork(inspect('net'),m);return validateContainer(inspect(kind),m,kind,running)}
 const absent=kind=>resource(kind)===null
 return {call,callAsync,daemon,inspect,owned,absent,resource}
}
export async function runDisposable({notice53=false,realtime54=false,push55=false,pushOnce=false,ingress56=false}={}){
 if(ingress56)push55=true
 if(pushOnce)push55=true
 if(push55)realtime54=true
 rejectEnvironment(process.env);assert.equal(process.platform,'linux');assert.notEqual(process.getuid(),0);assert.equal(process.cwd(),ROOT)
 assert.ok(process.stdin.isTTY&&process.stderr.isTTY,'P52_OWNER_TERMINAL_REQUIRED');assert.equal(realpathSync('/run/docker.sock'),'/run/docker.sock');assert.ok(lstatSync('/run/docker.sock').isSocket())
 const migrations=await verifiedMigrations(),inputs=await verifiedInputs(),source=readFileSync(ROOT+'/supabase/pending-migrations/20261022010000_account_privacy.sql','utf8')
 assert.equal(hash(source),CANDIDATE,'P52_CANDIDATE_CHANGED');const tests=readFileSync(new URL('./account-privacy/disposable/checks.sql',import.meta.url),'utf8')
 const dir=mkdtempSync('/tmp/beyuno-p52-');mkdirSync(dir+'/docker',{mode:0o700})
 const path=dir+'/run.json',m={schema:1,nonce:randomBytes(12).toString('hex'),candidate:CANDIDATE,daemon:null,ids:{},images:{},pending:null,stage:'images'}
 const save=()=>writeFileSync(path,JSON.stringify(m,null,2)+'\n',{mode:0o600}),d=client(dir,m)
 m.daemon=d.call(['info','--format','{{.ID}}']);assert.match(m.daemon,/^[A-Za-z0-9:-]{12,128}$/);save()
 const stage=s=>{m.stage=s;delete m.migration;save();console.log(JSON.stringify({stage:s,record:path}))}
 function dispatchSql(role,body){
  d.owned('db',true) // Proof before *every* SQL dispatch, including identity SQL.
  return d.call(['exec','-i','-e','PGAPPNAME=beyuno_disposable_privacy52',m.ids.db,'psql','-X','-h','/var/run/postgresql','-U',role,'-d','postgres','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose','-Atq'],body)
 }
 const sql=body=>dispatchSql('postgres',identitySql(m.nonce)+'\n'+body)
 try{
  for(const [kind,refs] of Object.entries(IMAGE_REFS)){
   if(kind==='realtime'&&!realtime54)continue
   let image,ref;for(ref of refs){try{image=JSON.parse(d.call(['image','inspect',ref]))[0];break}catch{/* Local cache only. */}}
   assert.ok(image,'P52_LOCAL_IMAGE_MISSING');assert.match(image.Id,/^sha256:[a-f0-9]{64}$/)
   assert.ok(Object.keys(image.Config.Volumes??{}).every(v=>kind==='db'&&v==='/var/lib/postgresql/data'),'P52_UNEXPECTED_IMAGE_VOLUME')
   m.images[kind]={ref,id:image.Id,cmd:image.Config.Cmd}
  }
  assert.equal(m.images.db.cmd[0],'postgres','P52_UNREVIEWED_DB_COMMAND');save()
  console.log(JSON.stringify({project:'beyuno-p52-'+m.nonce,resources:names(m.nonce),images:Object.fromEntries(Object.entries(m.images).map(([k,v])=>[k,{ref:v.ref,id:v.id}])),publishedPorts:[],volumes:[],databaseStorage:'tmpfs',record:path}))
  const n=names(m.nonce),labels=['--label',LABEL+'='+m.nonce,'--label','com.supabase.cli.project=beyuno-p52-'+m.nonce]
  stage('create-isolated-network');d.daemon();m.pending='net';save()
  m.ids.net=d.call(['network','create','--driver','bridge','--internal',...labels,n.net]);m.pending=null;save();validateNetwork(d.inspect('net'),m)
  const password=randomBytes(32).toString('hex'),secret=randomBytes(32).toString('hex'),url=user=>`postgresql://${user}:${password}@${n.db}:5432/postgres?sslmode=disable`
  const envs={db:{POSTGRES_PASSWORD:password,POSTGRES_DB:'postgres',POSTGRES_USER:'supabase_admin',POSTGRES_HOST:'/var/run/postgresql',PGDATA:'/var/lib/postgresql/data'},
   auth:{GOTRUE_DB_DRIVER:'postgres',GOTRUE_DB_DATABASE_URL:url('supabase_auth_admin'),GOTRUE_DB_NAMESPACE:'auth',GOTRUE_JWT_SECRET:secret,GOTRUE_SITE_URL:'http://privacy52.invalid',API_EXTERNAL_URL:'http://privacy52.invalid',GOTRUE_LOG_LEVEL:'error'},
   storage:{DATABASE_URL:url('supabase_storage_admin'),DATABASE_POOL_URL:url('supabase_storage_admin'),PGRST_JWT_SECRET:secret,ANON_KEY:'p52-only',SERVICE_KEY:'p52-only',STORAGE_BACKEND:'file',FILE_STORAGE_BACKEND_PATH:'/tmp/p52',GLOBAL_S3_BUCKET:'p52',TENANT_ID:'p52',REGION:'local',DB_INSTALL_ROLES:'false',DB_ALLOW_MIGRATION_REFRESH:'false',PG_QUEUE_ENABLE:'false',PG_QUEUE_WORKERS_ENABLE:'false',VECTOR_ENABLED:'false',VECTOR_DATABASE_CREATE:'false',VECTOR_STORE_MIGRATIONS_ENABLED:'false',ICEBERG_ENABLED:'false'}}
  for(const kind of ['db','auth','storage',...(realtime54?['realtime']:[])]){
   d.daemon();validateNetwork(d.inspect('net'),m);const envfile=dir+'/'+kind+'.env'
   writeFileSync(envfile,Object.entries(envs[kind]??{}).map(([k,v])=>k+'='+v).join('\n')+'\n',{flag:'wx',mode:0o600})
   const extra=kind==='db'?['--tmpfs','/var/lib/postgresql/data:rw,nosuid,nodev,size=1g']:['--read-only','--tmpfs','/tmp:rw,nosuid,nodev,size=64m','--entrypoint',kind==='auth'?'/usr/local/bin/auth':kind==='realtime'?'/bin/sh':'/usr/local/bin/node']
   const command=kind==='db'?m.images.db.cmd.concat(['-c','cluster_name=beyuno-p52-'+m.nonce]):kind==='auth'?['migrate']:kind==='realtime'?dumpCommand:['-e',"require('/app/dist/internal/database/migrations/index.js').runMigrationsOnTenant({databaseUrl:process.env.DATABASE_URL}).then(()=>process.exit(0),()=>process.exit(1))"]
   m.pending=kind;save();m.ids[kind]=d.call(['create','--pull=never','--name',n[kind],'--hostname',n[kind],'--network',m.ids.net,'--restart=no','--log-opt','max-size=2m','--security-opt','no-new-privileges',...labels,'--env-file',envfile,...extra,m.images[kind].id,...command]);m.pending=null;save();d.owned(kind)
  }
  function startNew(kind,attach=false){const c=d.owned(kind);assert.equal(c.State.Status,'created','P52_PREVIOUSLY_STARTED_CONTAINER');assert.equal(c.State.Running,false);assert.equal(c.RestartCount,0);d.call(['start',...(attach?['--attach']:[]),m.ids[kind]])}
  stage('initialize-empty-supabase-postgres');startNew('db')
  const end=Date.now()+120000;let ready=false
  while(Date.now()<end){d.owned('db',true);try{d.call(['exec',m.ids.db,'pg_isready','-h','127.0.0.1','-U','postgres','-d','postgres'],undefined,5000);ready=true;break}catch{await new Promise(r=>setTimeout(r,1000))}}
  assert.ok(ready,'P52_DATABASE_NOT_READY');m.startedAt=d.inspect('db').State.StartedAt;save()
  stage('bootstrap-service-credentials');dispatchSql('supabase_admin',bootstrapCredentialsSql(m.nonce,password))
  for(const kind of ['auth','storage']){stage('base-schema-'+kind);sql('select 1;');startNew(kind,true);assert.equal(d.inspect(kind).State.ExitCode,0)}
  stage('original-51-migrations');sql('create schema if not exists supabase_migrations;create table if not exists supabase_migrations.schema_migrations(version text primary key,statements text[],name text);')
  for(const file of migrations){m.migration=file.name;save();sql(`begin;set local lock_timeout='5s';set local statement_timeout='30s';${file.data.toString()}\ninsert into supabase_migrations.schema_migrations values(${q(file.name.slice(0,14))},array[${q(file.data.toString())}],${q(file.name.slice(15,-4))});commit;`)}
  sql(inputs.seed.toString());sql("do $$begin if exists(select 1 from auth.users) or exists(select 1 from storage.objects) then raise exception 'P52_NONEMPTY_BASELINE';end if;end$$;")
  stage('new-disposable-fixtures');const scenario=newScenario('pair');scenario.status='pending'
  sql('begin;'+createSql(scenario,await solverDigest())+'commit;')
  sql(`begin;insert into auth.users(id,email,aud,role,created_at,updated_at,email_confirmed_at,is_anonymous,raw_app_meta_data,raw_user_meta_data)
   select id,id::text||'@privacy52.invalid','authenticated','authenticated',clock_timestamp(),clock_timestamp(),clock_timestamp(),false,'{}'::jsonb,jsonb_build_object('birth_date','1990-01-01','age_confirmed',true,'terms_accepted',true,'terms_version','dev-0.1') from unnest(array[${q(A)},${q(B)}]::uuid[]) id;
   insert into auth.identities(id,provider_id,user_id,identity_data,provider,created_at,updated_at)
   select gen_random_uuid(),id::text,id,jsonb_build_object('sub',id,'email',email),'email',clock_timestamp(),clock_timestamp() from auth.users where id in(${q(A)}::uuid,${q(B)}::uuid);
   update public.profiles set first_name='Disposable',gender='woman',city='Fictional city',bio='Disposable privacy SQL fixture',onboarding_completed_at=clock_timestamp() where id in(${q(A)}::uuid,${q(B)}::uuid);commit;`)
  stage('candidate-compilation-and-data-preservation')
  sql(`create function pg_temp.p52_snapshot() returns jsonb language plpgsql as $snapshot$
   declare t record;h text;result jsonb:='{}';begin
   for t in select n.nspname,c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in('auth','storage','public','private') and c.relkind in('r','p') and not(n.nspname='private' and c.relname in('account_deletions','account_deletion_objects')) order by 1,2 loop
   execute format('select encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),''[]''::jsonb)::text,''UTF8'')),''hex'') from %I.%I t',t.nspname,t.relname) into h;
   result:=result||jsonb_build_object(t.nspname||'.'||t.relname,h);end loop;return result;end$snapshot$;
   create temp table p52_before as select pg_temp.p52_snapshot() evidence;
   ${source}
   do $$begin if (select evidence from p52_before) is distinct from pg_temp.p52_snapshot() then raise exception 'P52_MIGRATION_CHANGED_DATA';end if;end$$;
   insert into supabase_migrations.schema_migrations values('20261022010000',array[${q(source)}],'account_privacy');`)
  stage('sql-authorization-and-trigger-tests')
  const output=sql(`do $$begin perform set_config('p52.a',${q(A)},false);perform set_config('p52.b',${q(B)},false);perform set_config('p52.fixture',${q(scenario.users[0].id)},false);perform set_config('p52.round',${q(scenario.root)},false);end$$;\n`+tests)
  assert.ok(output.endsWith('P52_SQL_TESTS_PASSED'),'P52_TEST_ACK_MISSING');m.tests=output.split('\n').filter(v=>/^P52_PASS_[A-Z_]+$/.test(v));m.status='sql_passed';save()
  if(notice53||realtime54){
   stage('notice53-disposable-fixtures')
   sql(readFileSync(new URL('./disclosure-notice/disposable-before.sql',import.meta.url),'utf8'))
   stage('notice53-upgrade-and-preservation')
   sql(upgradeSql(readFileSync(ROOT+'/supabase/pending-migrations/'+noticeMigration.filename,'utf8'),migrations,migrations.find(f=>f.name==='20261015040000_informed_disclosure_enrollment.sql').data.toString()))
   stage('notice53-enrollment-and-authorization')
   const output53=sql(readFileSync(new URL('./disclosure-notice/disposable-after.sql',import.meta.url),'utf8'))
   assert.ok(output53.endsWith('P53_SQL_TESTS_PASSED'),'P53_TEST_ACK_MISSING')
   m.notice53={candidate:noticeMigration.sha256,tests:output53.split('\n').filter(v=>/^P53_PASS_[A-Z0-9_]+$/.test(v))};save()
  }
  if(realtime54){
   stage('realtime54-native-schema')
   d.owned('realtime');assert.equal(d.inspect('realtime').State.Status,'created')
   const dump=d.call(['start','--attach',m.ids.realtime])+'\n'
   assert.equal(d.inspect('realtime').State.ExitCode,0);validateDump(dump)
   // Native upstream schema bootstrap requires its native owner. Identity is
   // re-established immediately before dispatch, only in this new tmpfs cluster.
   dispatchSql('supabase_admin',roleIdentitySql(m.nonce,'supabase_admin',true)+`\ndo $$begin if to_regclass('realtime.messages') is not null then raise exception 'P54_NATIVE_ALREADY_PRESENT';end if;end$$;\n`+dump)
   // A partition is ordinarily created by the Realtime service. Create today's
   // disposable partition only, under its native owner, not in the live project.
   dispatchSql('supabase_admin',roleIdentitySql(m.nonce,'supabase_admin',true)+`\nbegin;do $$begin execute format('create table realtime.%I partition of realtime.messages for values from (%L) to (%L)',
    'messages_'||to_char(clock_timestamp() at time zone 'utc','YYYY_MM_DD'),(current_timestamp at time zone 'utc')::date,((current_timestamp at time zone 'utc')::date+1));end$$;commit;`)
   m.realtime54=await validate54({sql,migrations,stage});save()
  }
  if(push55){m.push55=await validate55({sql,migrations,stage});save()}
  if(pushOnce){m.pushOnce=await validatePushOnce({sql,migrations,stage});save()}
  if(ingress56){
   const parallel=bodies=>Promise.all(bodies.map(body=>{
    d.owned('db',true);
    return d.callAsync(['exec','-i','-e','PGAPPNAME=beyuno_disposable_ingress56',m.ids.db,'psql','-X','-h','/var/run/postgresql','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose','-Atq'],identitySql(m.nonce)+'\n'+body)
   }));
   m.ingress56=await validate56({sql,stage,parallel});save()
  }
  console.log(JSON.stringify({status:'disposable_sql_passed',tests:m.tests,candidate:CANDIDATE,...(m.notice53?{notice53:m.notice53}:{}),...(m.realtime54?{realtime54:m.realtime54}:{}),...(m.push55?{push55:m.push55}:{}),...(m.pushOnce?{pushOnce:m.pushOnce}:{}),...(m.ingress56?{ingress56:m.ingress56}:{}),liveProject:'not_accessed',record:path}))
 }catch(error){
  m.status='failed';m.sqlstate=error.stderr?.match(/(?:ERROR|FATAL):\s+([A-Z0-9]{5}):/)?.[1]??null
  if(m.stage==='sql-authorization-and-trigger-tests')m.sqlTest=sqlTestDiagnostics(error,tests)
  if(m.stage.startsWith('notice53-')){
   // Only a fixed literal assertion label from these reviewed SQL files may leave.
   const allowed=new Set(['P53_START_LEDGER','P53_START_FUNCTIONS','P53_INSTALLED_FUNCTIONS','P53_IDENTITY','P53_SEALS','P53_PRESERVATION','P53_VERSION','P53_END_LEDGER'])
   for(const file of ['disposable-before.sql','disposable-after.sql'])for(const match of readFileSync(new URL('./disclosure-notice/'+file,import.meta.url),'utf8').matchAll(/p53_test\.ok\('([A-Z_]+)'/g))allowed.add('P53_ASSERT_'+match[1])
   const label=String(error.stderr??'').match(/ERROR:\s+P0001:\s+(P53_[A-Z_]+)(?:\r?\n|$)/)?.[1]
   const diagnostic=notice53UpgradeDiagnostics(error)
   m.notice53Failure=diagnostic.failure??(allowed.has(label)?label:'P53_SQL_FAILURE_UNIDENTIFIED')
   m.notice53Operation=diagnostic.operation
   if(diagnostic.schema)m.notice53Schema=diagnostic.schema
  }
  if(m.stage.startsWith('realtime54-'))m.realtime54Failure=realtime54SqlDiagnostics(error)
  if(m.stage.startsWith('push-once-'))m.pushOnceFailure=error.pushOnceDiagnostic??{operation:'not_reached',assertion:'PUSH_ONCE_CHECK_NOT_CONFIRMED'}
  save();console.error(JSON.stringify({status:'failed',stage:m.stage,migration:m.migration??null,sqlstate:m.sqlstate,code:/^P52_[A-Z_]+$/.test(error.message)?error.message:'P52_COMMAND_OR_SQL_FAILED',...(m.pushOnceFailure?{pushOnceFailure:m.pushOnceFailure}:{}),...(m.realtime54Failure?{realtime54Failure:m.realtime54Failure}:{}),...(m.sqlTest?{sqlTest:m.sqlTest}:{}),...(m.notice53Failure?{notice53Failure:m.notice53Failure,notice53Operation:m.notice53Operation,...(m.notice53Schema?{notice53Schema:m.notice53Schema}:{})}:{}),record:path}));process.exitCode=1
 }
 finally{try{cleanup(path)}catch{console.error(JSON.stringify({code:'P52_CLEANUP_UNCONFIRMED',record:path}));process.exitCode=1}}
}
export function cleanup(path){
 rejectEnvironment(process.env);const m=readManifest(path),dir=path.slice(0,-9),d=client(dir,m)
 const save=()=>writeFileSync(path,JSON.stringify(m,null,2)+'\n',{mode:0o600})
 cleanupResources(m,d,save)
 for(const kind of ['db','auth','storage','realtime']){const p=dir+'/'+kind+'.env';try{const s=lstatSync(p);assert.ok(s.isFile()&&!s.isSymbolicLink()&&s.uid===process.getuid()&&s.nlink===1);unlinkSync(p)}catch(e){if(e.code!=='ENOENT')throw e}}
 m.cleaned=true;save();console.log(JSON.stringify({cleanup:'verified_removed',record:path}))
}
// The existing exact-resource loop, separated only to exercise it with fakes.
export function cleanupResources(m,d,save){
 if(m.pending&&!m.ids[m.pending]){
  d.daemon();const found=d.resource(m.pending,names(m.nonce)[m.pending])
  if(found){assert.equal((found.Labels??found.Config.Labels)[LABEL],m.nonce);m.ids[m.pending]=found.Id}
  m.pending=null;save()
 }
 for(const kind of ['auth','storage','realtime','db'])if(m.ids[kind]){d.daemon();if(!d.absent(kind)){d.owned(kind);d.call(['rm','--force',m.ids[kind]]);assert.ok(d.absent(kind),'P52_REMOVAL_UNCONFIRMED')}delete m.ids[kind];save()}
 if(m.ids.net){d.daemon();if(!d.absent('net')){validateNetwork(d.inspect('net'),m);d.call(['network','rm',m.ids.net]);assert.ok(d.absent('net'),'P52_REMOVAL_UNCONFIRMED')}delete m.ids.net;save()}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{const args=process.argv.slice(2);if(args.length===1&&args[0]==='--run')await runDisposable();else if(args.length===2&&args[0]==='--run'&&args[1]==='--notice53')await runDisposable({notice53:true});else if(args.length===2&&args[0]==='--run'&&args[1]==='--realtime54')await runDisposable({realtime54:true});else if(args.length===2&&args[0]==='--run'&&args[1]==='--push55')await runDisposable({push55:true});else if(args.length===2&&args[0]==='--run'&&args[1]==='--ingress56')await runDisposable({ingress56:true});else if(args.length===2&&args[0]==='--run'&&args[1]==='--push-once')await runDisposable({pushOnce:true});else if(args.length===2&&args[0]==='--cleanup')cleanup(args[1]);else throw Error('P52_EXPLICIT_COMMAND_REQUIRED')}catch{console.error('P52_STOPPED: no retry or broad cleanup; inspect the private run record.');process.exitCode=1}}
