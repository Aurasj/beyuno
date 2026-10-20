// Pure validation and temporary filesystem tests; never contacts Docker or SQL.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,lstat,chmod,unlink,rmdir,symlink} from 'node:fs/promises'
import {join} from 'node:path'
import {validateSocket,validateContainer,connectLocalDocker,legacyTarget,freshTarget} from '../scripts/local-docker.mjs'
import {restrictedDirectory,writeRestrictedFile,verifyOwnerDirectory} from '../scripts/local-credentials.mjs'
import {parseFreshCommand} from '../scripts/linux-fresh.mjs'
import {verifiedMigrations,freshConfig} from '../scripts/linux-fresh/project.mjs'

function container(target=legacyTarget,kind='db') {
 return {Name:`/supabase_${kind}_${target.project}`,Id:'a'.repeat(64),Config:{Image:'public.ecr.aws/supabase/postgres:17.11.0',Labels:{'com.supabase.cli.project':target.project}},State:{Running:true},
  Mounts:[{Type:'volume',Name:`supabase_db_${target.project}`,Destination:'/var/lib/postgresql/data',RW:true}],
  NetworkSettings:{Networks:{[`supabase_network_${target.project}`]:{}},Ports:{'5432/tcp':[{HostPort:target.dbPort,HostIp:'127.0.0.1'}],'8000/tcp':[{HostPort:target.apiPort,HostIp:'127.0.0.1'}]}}}
}
test('only known local Unix sockets and Windows engine pipes are accepted',()=>{
 for(const host of ['unix:///var/run/docker.sock','unix:///run/docker.sock','unix:///home/test/.docker/desktop/docker.sock','unix:///run/user/1000/docker.sock'])assert.equal(validateSocket(host,{platform:'linux',home:'/home/test',uid:1000}),host)
 for(const host of ['npipe:////./pipe/docker_engine','npipe:////./pipe/dockerDesktopLinuxEngine'])validateSocket(host,{platform:'win32'})
 for(const host of ['tcp://127.0.0.1:2375','tcp://remote:2376','ssh://remote','unix://remote/run/docker.sock','unix:///tmp/proxy.sock','unix:///var/run/docker.sock?remote','npipe:////remote/pipe/docker_engine'])assert.throws(()=>validateSocket(host,{platform:'linux',home:'/home/test',uid:1000}))
 assert.throws(()=>validateSocket('npipe:////remote/pipe/docker_engine',{platform:'win32'}))
})
test('container identity, database image, network, volume and ports fail closed',()=>{
 validateContainer(container(),legacyTarget)
 validateContainer(container(freshTarget),freshTarget)
 assert.throws(()=>validateContainer(container(),freshTarget))
 const changes=[c=>c.Name='/wrong',c=>c.Id='wrong',c=>c.Config.Labels={},c=>c.State.Running=false,c=>c.Config.Image='postgres:17',c=>c.Config.Image='supabase/postgres:16.1',c=>c.Mounts=[],c=>c.Mounts[0].Type='bind',c=>c.Mounts[0].Name='protected-backup',c=>c.Mounts[0].RW=false,c=>c.NetworkSettings.Networks={},c=>c.NetworkSettings.Ports['5432/tcp'][0].HostPort='54322',c=>c.NetworkSettings.Ports['5432/tcp'][0].HostIp='192.0.2.1']
 for(const change of changes){const c=container();change(c);assert.throws(()=>validateContainer(c,legacyTarget))}
})
test('Docker discovery pins the local socket and container ID; remote volume drivers/options are rejected',{skip:process.platform!=='linux'},()=>{
 const calls=[],host='unix:///var/run/docker.sock'
 let volume={Name:'supabase_db_dating-app',Driver:'local',Options:null}
 const exec=(binary,args)=>{
  assert.equal(binary,'docker');calls.push(args)
  if(args[0]==='context')return JSON.stringify(host)
  assert.deepEqual(args.slice(0,2),['--host',host])
  if(args[2]==='info')return JSON.stringify({OSType:'linux',ID:'test-local-daemon'})
  if(args[2]==='inspect')return JSON.stringify([container()])
  if(args[2]==='volume')return JSON.stringify([volume])
  if(args[2]==='network')return JSON.stringify([{Name:'supabase_network_dating-app',Driver:'bridge',Scope:'local'}])
  assert.fail('unexpected Docker operation')
 }
 const socketInfo=()=>({isSocket:()=>true,uid:process.getuid()})
 const db=connectLocalDocker(legacyTarget,{exec,socketInfo})
 assert.deepEqual(db.psqlArgs().slice(0,5),['--host',host,'exec','-i','a'.repeat(64)])
 assert.ok(calls.every(a=>!a.includes('exec')),'validation must not execute SQL')
 volume={...volume,Driver:'nfs'};assert.throws(()=>connectLocalDocker(legacyTarget,{exec,socketInfo}))
 volume={...volume,Driver:'local',Options:{type:'nfs',device:':/remote'}};assert.throws(()=>connectLocalDocker(legacyTarget,{exec,socketInfo}))
 assert.throws(()=>connectLocalDocker(legacyTarget,{exec,socketInfo:()=>({isSocket:()=>false,uid:process.getuid()})}))
 assert.throws(()=>connectLocalDocker(legacyTarget,{exec,socketInfo:()=>({isSocket:()=>true,uid:process.getuid()+10000})}))
 for(const key of ['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH','DOCKER_SSH_COMMAND']) {
  const saved=process.env[key],before=calls.length
  try{process.env[key]='forbidden';assert.throws(()=>connectLocalDocker(legacyTarget,{exec,socketInfo}),/remote_docker_override_rejected/);assert.equal(calls.length,before)}
  finally{if(saved===undefined)delete process.env[key];else process.env[key]=saved}
 }
})
test('all 51 historical migrations match the pinned source manifest',async()=>{
 assert.equal((await verifiedMigrations()).length,51)
})
test('fresh mode requires explicit arguments and isolates every Supabase port',async()=>{
 assert.equal(parseFreshCommand(['--fresh-synthetic-linux','check']),'check')
 assert.equal(parseFreshCommand(['--fresh-synthetic-linux','prepare']),'prepare')
 for(const args of [[],['check'],['--fresh-synthetic-linux','acceptance'],['--fresh-synthetic-linux','check','--url','remote'],['--fresh-synthetic-linux','reset']])assert.throws(()=>parseFreshCommand(args))
 const config=freshConfig(await readFile(new URL('../supabase/config.toml',import.meta.url),'utf8'))
 assert.match(config,/project_id = "beyuno-linux-fresh"/)
 assert.doesNotMatch(config,/5532\d|inspector_port = 8083/)
 assert.match(config,/port = 56321/);assert.match(config,/port = 56322/)
})
test('Linux credentials enforce 0700/0600 and refuse loose permissions and symlinks',{skip:process.platform!=='linux'},async()=>{
 const dir=await restrictedDirectory(),file=join(dir,'test.txt'),link=join(dir,'link')
 try{
  assert.equal((await lstat(dir)).mode&0o7777,0o700)
  await writeRestrictedFile(file,'synthetic permission probe')
  assert.equal((await lstat(file)).mode&0o7777,0o600)
  assert.equal((await lstat(file)).uid,process.getuid())
  await assert.rejects(writeRestrictedFile(file,'overwrite forbidden'))
  await symlink(file,link);await assert.rejects(writeRestrictedFile(link,'symlink forbidden'))
  await chmod(dir,0o750);await assert.rejects(verifyOwnerDirectory(dir))
  await assert.rejects(writeRestrictedFile(join(dir,'forbidden'),'must never be written'))
  assert.equal(await readFile(file,'utf8'),'synthetic permission probe')
 }finally{await chmod(dir,0o700);await unlink(link).catch(()=>{});await unlink(file).catch(()=>{});await rmdir(dir)}
})
