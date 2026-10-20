// Terminal tooling only. Context names are never evidence of a safe target.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {statSync,realpathSync,readFileSync} from 'node:fs'
import {homedir} from 'node:os'
import {fileURLToPath} from 'node:url'

export const legacyTarget=Object.freeze({project:'dating-app',dbPort:'55322',apiPort:'55321'})
export const freshTarget=Object.freeze({project:'beyuno-linux-fresh',dbPort:'56322',apiPort:'56321'})
const root=fileURLToPath(new URL('../',import.meta.url))
export function validateSocket(host,{platform=process.platform,home=homedir(),uid=process.getuid?.()}={}) {
 const unix=['/var/run/docker.sock','/run/docker.sock',`${home}/.docker/desktop/docker.sock`,`/run/user/${uid}/docker.sock`]
 const pipes=['npipe:////./pipe/docker_engine','npipe:////./pipe/dockerDesktopLinuxEngine']
 assert.ok(platform==='win32'?pipes.includes(host):unix.some(p=>host===`unix://${p}`),'local_docker_socket_required')
 return host
}
export function validateContainer(c,target,kind='db') {
 assert.equal(c.Name,`/supabase_${kind}_${target.project}`,'unexpected_container_name')
 assert.match(c.Id,/^[a-f0-9]{64}$/,'container_id_required')
 assert.equal(c.Config?.Labels?.['com.supabase.cli.project'],target.project,'unexpected_local_project')
 assert.equal(c.State?.Running,true,'container_not_running')
 assert.ok(c.NetworkSettings?.Networks?.[`supabase_network_${target.project}`],'project_network_required')
 if(kind==='db') {
  assert.match(c.Config.Image,/^(?:public\.ecr\.aws\/)?supabase\/postgres:17[.-]/,'postgres_17_required')
  const mounts=c.Mounts.filter(m=>m.Destination==='/var/lib/postgresql/data')
  assert.equal(mounts.length,1,'database_volume_required')
  assert.equal(mounts[0].Type,'volume','database_bind_mount_rejected')
  assert.equal(mounts[0].Name,`supabase_db_${target.project}`,'unexpected_database_volume')
  assert.equal(mounts[0].RW,true,'writable_database_volume_required')
 }
 const port=kind==='db'?['5432/tcp',target.dbPort]:kind==='kong'?['8000/tcp',target.apiPort]:null
 if(port) {
  const bindings=c.NetworkSettings.Ports?.[port[0]]
  assert.ok(bindings?.length&&bindings.every(p=>p.HostPort===port[1]&&['127.0.0.1','::1','0.0.0.0','::'].includes(p.HostIp)),'unexpected_local_port')
 }
 return c
}
export function connectLocalDocker(target=legacyTarget,{exec=execFileSync,socketInfo=statSync}={}) {
 assert.ok(target===legacyTarget||target===freshTarget,'fixed_local_target_required')
 if(process.env.NODE_ENV==='production')throw Error('development_only')
 for(const key of ['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH','DOCKER_SSH_COMMAND'])if(process.env[key])throw Error('remote_docker_override_rejected')
 assert.equal(realpathSync('.'),realpathSync(root),'repository_working_directory_required')
 assert.match(readFileSync(new URL('../supabase/config.toml',import.meta.url),'utf8'),/^project_id = "dating-app"$/m)
 const options={encoding:'utf8',timeout:10000,stdio:['ignore','pipe','pipe']}
 const host=validateSocket(JSON.parse(exec('docker',['context','inspect','--format','{{json .Endpoints.docker.Host}}'],options).trim()))
 if(host.startsWith('unix://')) {
  const socket=socketInfo(host.slice(7))
  assert.ok(socket.isSocket()&&[0,process.getuid()].includes(socket.uid),'trusted_local_socket_required')
 }
 const call=args=>exec('docker',['--host',host,...args],options)
 const info=JSON.parse(call(['info','--format','{{json .}}']))
 assert.equal(info.OSType,'linux','linux_daemon_required');assert.ok(info.ID,'daemon_identity_required')
 const inspect=kind=>validateContainer(JSON.parse(call(['inspect',`supabase_${kind}_${target.project}`]))[0],target,kind)
 const db=inspect('db')
 const volume=JSON.parse(call(['volume','inspect',`supabase_db_${target.project}`]))[0]
 assert.equal(volume.Name,`supabase_db_${target.project}`)
 assert.equal(volume.Driver,'local','local_volume_required')
 assert.ok(!volume.Options||Object.keys(volume.Options).length===0,'remote_volume_options_rejected')
 const network=JSON.parse(call(['network','inspect',`supabase_network_${target.project}`]))[0]
 assert.equal(network.Name,`supabase_network_${target.project}`)
 assert.equal(network.Driver,'bridge');assert.equal(network.Scope,'local')
 return {host,db,inspect,psqlArgs:()=>['--host',host,'exec','-i',db.Id,'psql','-X','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose','-Atq']}
}
