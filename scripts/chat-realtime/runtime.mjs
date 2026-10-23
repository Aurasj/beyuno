// Metadata only. Reuses the enrolled daemon/project checks; never container exec.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {freshTarget,validateContainer} from '../local-docker.mjs'
import {STATE,STAGE,SOCKET,PROJECT,controlledEnvironment} from '../linux-fresh/policy.mjs'
export const imageRefs=['supabase/realtime:v2.143.4','public.ecr.aws/supabase/realtime:v2.143.4','ghcr.io/supabase/cli/realtime:v2.143.4-r0@sha256:902db0b55daecaf2f0c9fa50f4c73606be267d4f1eb004185be1bc00549ca2e6']
export function validateRealtime(c,db){
 validateContainer(c,freshTarget,'realtime')
 assert.ok(imageRefs.includes(c.Config.Image),'P54_REALTIME_IMAGE')
 assert.match(c.Image,/^sha256:[a-f0-9]{64}$/)
 assert.equal(c.HostConfig.Privileged,false);assert.ok(!c.HostConfig.CapAdd?.length&&!c.HostConfig.Devices?.length&&!c.HostConfig.PidMode)
 assert.equal(c.HostConfig.NetworkMode,'supabase_network_'+PROJECT)
 const networks=Object.keys(c.NetworkSettings.Networks);assert.deepEqual(networks,['supabase_network_'+PROJECT])
 assert.equal(c.NetworkSettings.Networks[networks[0]].NetworkID,db.NetworkSettings.Networks[networks[0]].NetworkID)
 assert.deepEqual(c.Mounts,[]);assert.ok(!Object.keys(c.HostConfig.PortBindings??{}).length)
 const env={};for(const entry of c.Config.Env??[]){const i=entry.indexOf('=');assert.ok(i>0&&!Object.hasOwn(env,entry.slice(0,i)));env[entry.slice(0,i)]=entry.slice(i+1)}
 assert.equal(env.DB_HOST,'supabase_db_'+PROJECT,'P54_REALTIME_DATABASE');assert.equal(env.DB_PORT,'5432');assert.equal(env.DB_NAME,'postgres')
 assert.equal(env.DB_USER,'supabase_admin');assert.equal(env.DB_AFTER_CONNECT_QUERY,'SET search_path TO _realtime')
 assert.ok(!env.SELF_HOST_TENANT_NAME||env.SELF_HOST_TENANT_NAME==='realtime-dev','P54_REALTIME_TENANT')
 assert.ok(!env.SELF_HOST_TENANT_DB_HOST||env.SELF_HOST_TENANT_DB_HOST===env.DB_HOST,'P54_REALTIME_TENANT_DATABASE')
 assert.ok(!env.SELF_HOST_TENANT_DB_PORT||env.SELF_HOST_TENANT_DB_PORT==='5432','P54_REALTIME_TENANT_PORT')
 assert.ok(!env.DATABASE_URL&&!env.DB_REPLICA_HOST&&!env.NODE_OPTIONS&&!env.LD_PRELOAD&&!env.LD_LIBRARY_PATH,'P54_REALTIME_OVERRIDE')
 return {version:'2.143.4',privateChannelAuthorization:'native_rls',containerId:c.Id,imageId:c.Image}
}
export function inspectRealtime(identity,run=spawnSync){
 const inspect=kind=>{
  const r=run('/usr/bin/docker',['--config',STATE+'/docker','--host',SOCKET,'inspect','supabase_'+kind+'_'+PROJECT],{cwd:STAGE,env:controlledEnvironment(),encoding:'utf8',timeout:10000,maxBuffer:2*1024*1024,stdio:['ignore','pipe','pipe']})
  assert.ok(!r.error&&!r.signal&&r.status===0,'P54_SERVICE_INSPECTION')
  const values=JSON.parse(r.stdout);assert.equal(values.length,1);return values[0]
 }
 const db=inspect('db');validateContainer(db,freshTarget);assert.equal(db.Id,identity.containerId)
 return validateRealtime(inspect('realtime'),db)
}

// Service configuration only; no tenant secrets/settings are selected. Public
// channels, when enabled globally, use a separate native routing namespace.
// Beyuno always sends/subscribes privately; public names receive no Beyuno hints.
export const liveTenantSql=`do $tenant$ begin
 if (select count(*) from _realtime.tenants)<>1
 or not exists(select 1 from _realtime.tenants where external_id='realtime-dev' and suspend=false and private_only is not null)
 then raise exception 'P54_LIVE_TENANT';end if;
 if to_regclass(format('realtime.messages_%s',to_char(current_timestamp at time zone 'utc','YYYY_MM_DD'))) is null
 then raise exception 'P54_LIVE_PARTITION';end if;end $tenant$;`
