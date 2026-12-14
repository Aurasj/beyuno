import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,rm,readFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {zipFunctions} from '@netlify/zip-it-and-ship-it'
import {previewSpecs,createConnectivityProbe,preparePreviewEnvironment} from '../scripts/login-diagnostic/preview-connectivity.mjs'
import {prepareConnectivityPreviews,originalPin} from '../scripts/login-diagnostic/prepare-preview.mjs'
const now=Date.now(),nonce='a'.repeat(64),expiresAt=new Date(now+60000).toISOString()
const host='aws-1-eu-central-1.pooler.supabase.com',project='exampleprojectrefabc',id='000000000000000000000002'
const context={site:{id:'00000000-0000-4000-8000-000000000017'},deploy:{id,context:'deploy-preview',published:false}}
const config={host,project,mode:'session',port:5432,database:'postgres',password:'synthetic-password-only-43-characters-long'}
const request=(name,patch={})=>new Request('https://'+id+'--beyuno.netlify.invalid/.netlify/functions/beyuno-db-'+name+'-probe',{headers:{Authorization:'Bearer '+nonce},...patch})
const environment=async login=>Object.fromEntries((await preparePreviewEnvironment(login,config,{nonce,expiresAt,now,env:{}})).map(v=>[v.key,v.value]))

for(const [login,spec]of Object.entries(previewSpecs))test('isolated '+spec.name+' draft carries exactly one credential and dispatches only its fixed read-only probe',async()=>{
 const entries=await preparePreviewEnvironment(login,config,{nonce,expiresAt,now,env:{}})
 assert.ok(entries.every(v=>v.scopes.length===1&&v.scopes[0]==='functions'))
 assert.deepEqual(entries.filter(v=>v.is_secret).map(v=>v.key).sort(),['BEYUNO_DB_DIAGNOSTIC_NONCE',spec.password].sort())
 const env=Object.fromEntries(entries.map(v=>[v.key,v.value]));let calls=0
 const handler=createConnectivityProbe(login,{now:()=>now,ClientClass:class{constructor(o){assert.equal(o.ssl.rejectUnauthorized,true);assert.equal(o.ssl.servername,host);assert.equal(o.port,5432);assert.equal(o.user,login+'.'+project)}},inspect:async(_,selected)=>{
  calls++;assert.equal(selected,login);return {code:'BCRED_CONNECTION_READONLY_VERIFIED',ledger:56,business_dispatch:'not_reached',read_only:true,cleanup:{rollback:'ok',disconnect:'ok'}}
 }})
 const r=await handler(request(spec.name),context,env);assert.equal(r.status,200);assert.equal(calls,1)
 assert.equal((await r.json()).read_only,true);assert.match(r.headers.get('cache-control'),/no-store/)
 assert.ok(!entries.some(v=>/VITE_|STORAGE|KEK|CA_FILE/.test(v.key)))
})
test('production, other sites/deploy IDs, browser origins, bodies, aliases and bad nonces are rejected before configuration',async()=>{
 const login='beyuno_matching_login',env=await environment(login)
 const handler=createConnectivityProbe(login,{now:()=>now,configure(){assert.fail('configuration forbidden')}})
 const variants=[
  [request('matching'),{...context,deploy:{...context.deploy,published:true}}],
  [request('matching'),{...context,deploy:{...context.deploy,context:'production'}}],
  [request('matching'),{...context,site:{id:'foreign'}}],
  [request('matching'),{...context,deploy:{...context.deploy,id:'b'.repeat(24)}}],
  [request('matching',{headers:{Authorization:'Bearer '+nonce,Origin:'https://beyuno.example.invalid'}}),context],
  [request('matching',{method:'POST',body:'private input'}),context],
  [request('photo'),context],
  [request('matching',{headers:{Authorization:'Bearer '+'b'.repeat(64)}}),context],
  [new Request('https://beyuno.netlify.invalid/.netlify/functions/beyuno-db-matching-probe'),context],
 ]
 for(const [req,ctx]of variants)assert.equal((await handler(req,ctx,env)).status,403)
})
test('all activation flags and foreign credentials fail closed; expiry rejects stale/far-future deployments',async()=>{
 const login='beyuno_matching_login',env=await environment(login)
 const handler=createConnectivityProbe(login,{now:()=>now,configure(){assert.fail('configuration forbidden')}})
 for(const patch of [
  {BEYUNO_MATCHING_ENABLED:'owner-approved'},{BEYUNO_PHOTO_FUNCTIONS_ENABLED:'owner-approved'},{BEYUNO_INGRESS_ENABLED:'owner-approved'},
  {BEYUNO_PUSH_ENABLED:'owner-approved'},{BEYUNO_PHOTO_DB_PASSWORD:'foreign-secret'},
  {BEYUNO_DB_DIAGNOSTIC_EXPIRES_AT:new Date(now-1).toISOString()},
  {BEYUNO_DB_DIAGNOSTIC_EXPIRES_AT:new Date(now+1800001).toISOString()},
  {BEYUNO_DB_DIAGNOSTIC_ENABLED:undefined},
 ])assert.equal((await handler(request('matching'),context,{...env,...patch})).status,403)
})
test('foreign LOGIN identity, invalid endpoint, transaction mode and TLS overrides cannot dispatch',async()=>{
 const login='beyuno_matching_login',env=await environment(login)
 const handler=createConnectivityProbe(login,{now:()=>now,inspect(){assert.fail('SQL forbidden')}})
 for(const patch of [{BEYUNO_MATCHING_USER:'postgres.'+project},{BEYUNO_MATCHING_HOST:'foreign'},
  {BEYUNO_MATCHING_PORT:'6543'},{BEYUNO_MATCHING_CONNECTION_MODE:'transaction'},{NODE_TLS_REJECT_UNAUTHORIZED:'0'}]){
  const r=await handler(request('matching'),context,{...env,...patch});assert.equal(r.status,503);assert.doesNotMatch(await r.text(),/foreign|postgres\.|synthetic-password/)
 }
})
test('diagnostic failure and cleanup results remain sanitized and never cause a retry',async()=>{
 let calls=0;const login='beyuno_matching_login',env=await environment(login)
 const handler=createConnectivityProbe(login,{now:()=>now,ClientClass:class{},inspect:async()=>{calls++;return {code:'BCRED_DIAGNOSTIC_FAILED',stage:'identity_and_permissions',failed_assertions:['BCRED_ASSERT_DATABASE_HOP_TLS'],cleanup:{rollback:'ok',disconnect:'ok'}}}})
 const r=await handler(request('matching'),context,env);assert.equal(r.status,503);assert.equal(calls,1)
 const result=await r.json();assert.deepEqual(result.failed_assertions,['BCRED_ASSERT_DATABASE_HOP_TLS']);assert.equal(result.cleanup.disconnect,'ok')
 const broken=createConnectivityProbe(login,{now:()=>now,configure(){throw Error('SECRET')}})
 assert.doesNotMatch(await (await broken(request('matching'),context,env)).text(),/SECRET/)
})
test('environment preparation never accepts foreign or unsafe credentials and retains distinct passwords',async()=>{
 await assert.rejects(preparePreviewEnvironment('postgres',config,{nonce,expiresAt,now,env:{}}))
 await assert.rejects(preparePreviewEnvironment('beyuno_matching_login',{...config,port:6543},{nonce,expiresAt,now,env:{}}))
 await assert.rejects(preparePreviewEnvironment('beyuno_matching_login',config,{nonce:'bad',expiresAt,now,env:{}}))
 for(const login of Object.keys(previewSpecs)){
  const rows=await preparePreviewEnvironment(login,{...config,password:login+'-unique-synthetic-password'},{nonce,expiresAt,now,env:{}})
  assert.equal(rows.find(v=>v.key===previewSpecs[login].password).value,login+'-unique-synthetic-password')
 }
})
test('all four official packages contain one unscheduled probe, original SQL/TLS sources and public CA, with no credentials or business modules',async()=>{
 await mkdir('.local/beta-readiness',{recursive:true,mode:0o700});const root=await mkdtemp(resolve('.local/beta-readiness/connectivity-test-'))
 try{
  const prepared=await prepareConnectivityPreviews(root+'/set');await assert.rejects(prepareConnectivityPreviews(root+'/set'))
  const set=JSON.parse(await readFile(root+'/set/manifest.json'));assert.equal(Object.keys(set.bundles).length,4)
  for(const spec of Object.values(previewSpecs)){
   const bundle=root+'/set/'+spec.name,bytes=await readFile(bundle+'/manifest.json'),manifest=JSON.parse(bytes)
   assert.equal(createHash('sha256').update(bytes).digest('hex'),set.bundles[spec.name]);assert.equal(manifest.source_login_manifest,originalPin)
   const output=await zipFunctions(bundle+'/functions',root+'/output-'+spec.name,{basePath:bundle,archiveFormat:'none',config:{'*':{nodeBundler:'nft',nodeVersion:'24.x',externalNodeModules:['pg'],includedFiles:['scripts/login-diagnostic/*.mjs','scripts/serverless/postgres.mjs','netlify/certs/supabase-prod-ca.pem','package.json']}}})
   assert.deepEqual(output.map(v=>v.name),['beyuno-db-'+spec.name+'-probe']);assert.equal(output[0].schedule,undefined)
   const packagedCA=await readFile(output[0].path+'/netlify/certs/supabase-prod-ca.pem')
   assert.equal(createHash('sha256').update(packagedCA).digest('hex'),'700723581420dd1ac98fd7e9ac529f0ef210eadcaf87fc868a3ad7d114c2f3b7')
   assert.ok(![...output[0].inputs,...output[0].includedFiles].some(p=>/\.beyuno-credentials|hosted-photo|push\/worker|photo-ingress|matching-iteration|\.env(?:\.|$)|private-photo/.test(p)))
   const child=spawnSync(process.execPath,[resolve('scripts/netlify-proof/invoke.mjs'),output[0].path,bundle+'/package.json'],{env:{PATH:process.env.PATH,BEYUNO_NETLIFY_PROOF:'local-only'},encoding:'utf8',timeout:15000})
   assert.equal(child.status,0,child.stderr);assert.equal(JSON.parse(child.stdout).results[0].status,403)
   const login=manifest.login
   const script=`import {pathToFileURL} from 'node:url';globalThis.fetch=()=>{throw Error('network forbidden')};
    const {createConnectivityProbe,preparePreviewEnvironment}=await import(pathToFileURL(${JSON.stringify(output[0].path+'/scripts/login-diagnostic/preview-connectivity.mjs')}).href);
    const env=Object.fromEntries((await preparePreviewEnvironment(${JSON.stringify(login)},${JSON.stringify(config)},{nonce:${JSON.stringify(nonce)},expiresAt:new Date(Date.now()+60000).toISOString(),env:{}})).map(v=>[v.key,v.value]));
    let calls=0;const handler=createConnectivityProbe(${JSON.stringify(login)},{ClientClass:class{},inspect:async()=>{calls++;return {code:'BCRED_CONNECTION_READONLY_VERIFIED',read_only:true}}});
    const response=await handler(new Request(${JSON.stringify('https://'+id+'--beyuno.netlify.invalid/.netlify/functions/beyuno-db-'+spec.name+'-probe')},{headers:{Authorization:${JSON.stringify('Bearer '+nonce)}}}),${JSON.stringify(context)},env);
    console.log(JSON.stringify({status:response.status,calls,result:await response.json()}));`
   const configured=spawnSync(process.execPath,['--input-type=module','-e',script],{env:{PATH:process.env.PATH},encoding:'utf8',timeout:15000})
   assert.equal(configured.status,0,configured.stderr);assert.equal(JSON.parse(configured.stdout).status,200);assert.equal(JSON.parse(configured.stdout).calls,1)
   const html=await readFile(bundle+'/public/index.html','utf8');assert.doesNotMatch(html,/password|nonce|PRIVATE KEY|sb_secret_|script/i)
  }
  assert.equal(prepared.secrets_written,false)
 }finally{await rm(root,{recursive:true})}
})
test('installed deploy-specific environment support is Functions-only and explicitly secret',async()=>{
 const helpers=await import('../node_modules/netlify-cli/dist/utils/env/deploy-env-vars.js')
 const rows=helpers.parseDeployEnvVar('--secret-env')('SYNTHETIC_PASSWORD=fixture-only')
 assert.deepEqual(rows,[{key:'SYNTHETIC_PASSWORD',value:'fixture-only',is_secret:true,scopes:['functions']}])
 // Do not execute the CLI with real secrets in argv. A future uploader must pass
 // these equivalent objects directly to the deploy API in memory after approval.
})
