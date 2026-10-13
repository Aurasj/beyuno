import {spawn,execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {readFile,writeFile} from 'node:fs/promises'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
export const LAB='d2_atomic_lab_243_db',PROJECT='d2-atomic-lab-243',OWNER='dating-app-d2-243',VOLUME='d2_atomic_lab_243_data',NETWORK='d2_atomic_lab_243_network'
const compose=fileURLToPath(new URL('./compose.yaml',import.meta.url))
const composeArgs=['compose','--env-file',fileURLToPath(new URL('./environment.empty',import.meta.url)),'-f',compose,'-p',PROJECT]
let endpoint,containerId
export const q=v=>"'"+String(v).replaceAll("'","''")+"'"
export function localDocker() {
 if(process.env.DOCKER_HOST||process.env.DOCKER_CONTEXT)throw new Error('remote_override_rejected')
 endpoint=JSON.parse(execFileSync('docker',['context','inspect','--format','{{json .Endpoints.docker.Host}}'],{encoding:'utf8'}).trim())
 if(!/^(npipe|unix):\/\//.test(endpoint))throw new Error('local_docker_required')
}
export function docker(args,{input,timeout=20000}={}) {
 if(!endpoint)localDocker()
 return execFileSync('docker',['--host',endpoint,...args],{input,encoding:'utf8',timeout,stdio:['pipe','pipe','pipe']}).trim()
}
const inspect=(kind,name)=>JSON.parse(docker([kind,'inspect',name]))[0]
export function assertManifest(manifest,environment) {
 // Exact reviewed static manifest, with no interpolation. Avoid depending on a
 // slow Docker config plugin before enforcing the precreation safety boundary.
 if(createHash('sha256').update(manifest.replaceAll('\r\n','\n')).digest('hex')!=='bf4cd687c14761a57d50eea57ee0df0d5b905572ab161b3b66815ed68b434ff9'
  ||environment.split(/\r?\n/).some(line=>line.trim()&&!line.trim().startsWith('#')))throw new Error('reviewed_manifest_required')
 return true
}
export function reviewCompose() {return assertManifest(readFileSync(compose,'utf8'),readFileSync(new URL('./environment.empty',import.meta.url),'utf8'))}
export function guardResources({stopped=false}={}) {
 const c=inspect('container',LAB),dev=inspect('container','supabase_db_dating-app')
 if(c.Name!=='/'+LAB||c.Id===dev.Id||c.Config.Labels?.['research.owner']!==OWNER||c.Config.Labels?.['com.docker.compose.project']!==PROJECT)throw new Error('lab_identity_rejected')
 if(!stopped&&!c.State.Running)throw new Error('lab_not_running')
 const volumes=c.Mounts.filter(m=>m.Type==='volume')
 if(volumes.length!==1||volumes[0].Name!==VOLUME||dev.Mounts.some(m=>m.Source===volumes[0].Source)||c.Mounts.some(m=>m.Type==='bind'&&m.Destination!=='/lab/entrypoint.sh'))throw new Error('lab_mount_rejected')
 if(Object.keys(c.NetworkSettings.Networks).some(n=>n!==NETWORK)||Object.keys(c.HostConfig.PortBindings??{}).length)throw new Error('lab_network_rejected')
 for(const [kind,name] of [['volume',VOLUME],['network',NETWORK]])if(inspect(kind,name).Labels?.['research.owner']!==OWNER)throw new Error('lab_resource_collision')
 containerId=c.Id
 return {container_id:c.Id,image_id:c.Image,volume:VOLUME,network:NETWORK,host_ports:[],running:c.State.Running,memory_bytes:c.HostConfig.Memory,nano_cpus:c.HostConfig.NanoCpus}
}
export async function start() {
 localDocker()
 reviewCompose() // Validate mounts/names/bounds BEFORE Docker can initialize data.
 // Refuse collisions before compose can mutate anything by an existing name.
 for(const [kind,name] of [['container',LAB],['volume',VOLUME],['network',NETWORK]]) {
  let obj
  try {obj=inspect(kind,name)}catch(error){if(!/no such|not found/i.test(String(error.stderr)))throw error}
  if(obj) {
   const labels=obj.Config?.Labels??obj.Labels
   if(labels?.['research.owner']!==OWNER)throw new Error('existing_resource_not_lab_owned')
  }
 }
 docker([...composeArgs,'up','-d'],{timeout:30000})
 guardResources()
 await until(async()=>{
  try{return(await sql('select current_setting(\'cluster_name\');'))===PROJECT}catch{return false}
 },45000)
 const state=JSON.parse(await sql(`select jsonb_build_object('database',current_database(),'role',current_user,'system_id',(select system_identifier::text from pg_control_system()),'version',current_setting('server_version'),'cluster',current_setting('cluster_name'),'commit_tracking',current_setting('track_commit_timestamp'),'fsync',current_setting('fsync'),'synchronous_commit',current_setting('synchronous_commit'),'timezone',current_setting('TimeZone'));`))
 if(!state.version.startsWith('17.11')||state.cluster!==PROJECT||state.role!=='d2_lab_owner')throw new Error('lab_sql_identity_rejected')
 return {...guardResources(),...state}
}
export function sql(text,{raw=false,onOutput=()=>{}}={}) {
 guardResources()
 return new Promise((resolve,reject)=>{
  const child=spawn('docker',['--host',endpoint,'exec','-i',containerId,'psql','-X','-h','/tmp','-U','d2_lab_owner','-d','postgres','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose','-Atq'],{stdio:['pipe','pipe','pipe']})
  let stdout='',stderr='',timed=false
  const timer=setTimeout(()=>{timed=true;child.kill()},20000)
  child.stdout.on('data',d=>{stdout+=d;onOutput(stdout)})
  child.stderr.on('data',d=>{stderr+=d})
  child.on('error',reject)
  child.on('close',code=>{clearTimeout(timer);if(!raw&&(code!==0||timed))reject(new Error('lab_sql_'+(stderr.match(/(?:ERROR|FATAL):\s+([0-9A-Z]{5}):/)?.[1]??'failed')));else resolve(raw?{code,stdout,stderr,timed}:stdout.trim())})
  child.stdin.end(text)
 })
}
export async function until(check,timeout=6000) {
 const start=performance.now()
 while(performance.now()-start<timeout){const value=await check();if(value)return value;await new Promise(r=>setTimeout(r,70))}
 throw new Error('bounded_wait_expired')
}
export async function restart({crash=false}={}) {
 guardResources()
 const start=performance.now()
 if(crash)docker(['kill','--signal','KILL',containerId])
 else docker(['stop','-t','30',containerId],{timeout:40000})
 guardResources({stopped:true});docker(['start',containerId])
 await until(async()=>{try{return(await sql('select 1;'))==='1'}catch{return false}},45000)
 return performance.now()-start
}
export function stop() {guardResources({stopped:true});docker(['stop','-t','30',containerId],{timeout:40000});return guardResources({stopped:true})}
export function cleanup() {
 reviewCompose()
 guardResources({stopped:true})
 // All three exact resources verified first. No glob, prune or unrelated removal.
 docker([...composeArgs,'down','--volumes'],{timeout:30000})
}
export async function setup() {await sql(await readFile(new URL('./schema.sql',import.meta.url),'utf8'))}
export async function evidence(name,data) {await writeFile(new URL('./'+name,import.meta.url),JSON.stringify(data,null,2)+'\n')}
export async function existingReadOnly() {
 localDocker()
 const containers=JSON.parse(docker(['container','inspect',...docker(['ps','-aq','--filter','label=com.supabase.cli.project=dating-app']).split(/\s+/)]))
 const database=containers.find(c=>c.Name==='/supabase_db_dating-app')
 if(!database)throw new Error('expected_development_container_missing')
 const rows=docker(['exec','-i',database.Id,'psql','-X','-U','postgres','-d','postgres','-Atq','-v','ON_ERROR_STOP=1'],{input:`begin read only;
 select jsonb_build_object('version',current_setting('server_version'),'system_id',(select system_identifier::text from pg_control_system()),
 'settings',(select jsonb_object_agg(name,setting) from pg_settings where name in ('track_commit_timestamp','fsync','synchronous_commit','TimeZone','wal_level')),
 'ledger',(select jsonb_agg(version order by version) from supabase_migrations.schema_migrations),
 'fingerprints',(select jsonb_object_agg(label,jsonb_build_object('count',n,'hash',h)) from (
 select 'users' label,count(*) n,md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) h from auth.users t
 union all select 'profiles',count(*),md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.profiles t
 union all select 'preferences',count(*),md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by user_id),'')) from public.dating_preferences t
 union all select 'legal_documents',count(*),md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.legal_documents t
 union all select 'legal_acceptances',count(*),md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by id),'')) from public.legal_acceptances t
 union all select 'safety',count(*),md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by user_id),'')) from private.matching_account_state t
 union all select 'participation',count(*),md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' order by user_id),'')) from private.matching_participation t
 union all select 'private_functions',count(*),md5(string_agg(pg_get_functiondef(p.oid),'' order by p.oid)) from pg_proc p join pg_namespace ns on ns.oid=p.pronamespace where ns.nspname='private' and p.prokind='f'
 union all select 'migration_ledger',count(*),md5(string_agg(version||coalesce(name,'')||coalesce(statements::text,''),'' order by version)) from supabase_migrations.schema_migrations
 ) fingerprints));commit;`})
 return {database:JSON.parse(rows),containers:containers.map(c=>({id:c.Id,name:c.Name,image:c.Image,mounts:c.Mounts.map(m=>({type:m.Type,name:m.Name,destination:m.Destination,source:m.Source})),networks:Object.keys(c.NetworkSettings.Networks),ports:c.NetworkSettings.Ports})).sort((a,b)=>a.name.localeCompare(b.name))}
}
