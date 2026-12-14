import test from 'node:test'
import assert from 'node:assert/strict'
import {createDraftProbe} from '../scripts/login-diagnostic/netlify-probe.mjs'
import {mkdtemp,mkdir,rm} from 'node:fs/promises'
import {resolve} from 'node:path'
import {zipFunctions} from '@netlify/zip-it-and-ship-it'
import {prepareDiagnostic} from '../scripts/login-diagnostic/prepare.mjs'
import {spawnSync} from 'node:child_process'
const url='https://000000000000000000000002--beyuno.netlify.invalid/.netlify/functions/beyuno-login-probe'
const context={site:{id:'00000000-0000-4000-8000-000000000017'},deploy:{context:'deploy-preview',published:false}}
const env={BEYUNO_DB_DIAGNOSTIC_ENABLED:'owner-approved',BEYUNO_DB_DIAGNOSTIC_NONCE:'a'.repeat(64),BEYUNO_MATCHING_USER:'beyuno_matching_login.exampleprojectrefabc'}
const request=(target=url,headers={})=>new Request(target,{headers:{Authorization:'Bearer '+'a'.repeat(64),...headers}})
function fixture(){let clients=0,probes=0;const handler=createDraftProbe({ClientClass:class{constructor(){clients++}},configure:async()=>({}),inspect:async()=>{probes++;return {code:'BCRED_CONNECTION_READONLY_VERIFIED',ledger:56,read_only:true}}});return {handler,counts:()=>({clients,probes})}}
test('isolated authorized draft GET invokes one read-only diagnostic',async()=>{
 const f=fixture(),r=await f.handler(request(),context,env);assert.equal(r.status,200);assert.deepEqual(f.counts(),{clients:1,probes:1});assert.match(r.headers.get('cache-control'),/no-store/)
})
for(const name of ['production','wrong_site','wrong_nonce','origin','query','live_flag','missing_enable'])test(`draft admission rejects ${name} before configuration or connection`,async()=>{
 const f=fixture(),c=structuredClone(context),e={...env};let req=request()
 if(name==='production')c.deploy.context='production'
 if(name==='wrong_site')c.site.id='foreign'
 if(name==='wrong_nonce')req=request(url,{Authorization:'Bearer '+'b'.repeat(64)})
 if(name==='origin')req=request(url,{Origin:'https://beyuno.example.invalid'})
 if(name==='query')req=request(url+'?login=postgres')
 if(name==='live_flag')e.BEYUNO_MATCHING_ENABLED='owner-approved'
 if(name==='missing_enable')delete e.BEYUNO_DB_DIAGNOSTIC_ENABLED
 assert.equal((await f.handler(req,c,e)).status,403);assert.deepEqual(f.counts(),{clients:0,probes:0})
})
test('configuration errors do not expose private exceptions',async()=>{
 const handler=createDraftProbe({configure:()=>{throw Error('SECRET')}}),r=await handler(request(),context,env)
 assert.equal(r.status,503);assert.ok(!(await r.text()).includes('SECRET'))
})
test('isolated draft packages exactly one unscheduled read-only function and imports without secrets/network',async()=>{
 await mkdir('.local/beta-readiness',{mode:0o700,recursive:true});const root=await mkdtemp(resolve('.local/beta-readiness/draft-package-'))
 try{
  const bundle=root+'/bundle';await prepareDiagnostic(bundle)
  const packaged=await zipFunctions(bundle+'/functions',root+'/output',{basePath:bundle,archiveFormat:'none',config:{'*':{nodeBundler:'nft',nodeVersion:'24.x',externalNodeModules:['pg'],includedFiles:['scripts/login-diagnostic/*.mjs','scripts/serverless/postgres.mjs','netlify/certs/supabase-prod-ca.pem','package.json']}}})
  assert.deepEqual(packaged.map(x=>x.name),['beyuno-login-probe']);assert.equal(packaged[0].schedule,undefined)
  assert.ok(!packaged[0].inputs.some(p=>/\.beyuno-credentials|\.env(?:\.|$)|linux-fresh-state/.test(p)))
  const child=spawnSync(process.execPath,[resolve('scripts/netlify-proof/invoke.mjs'),packaged[0].path,bundle+'/package.json'],{env:{PATH:process.env.PATH,BEYUNO_NETLIFY_PROOF:'local-only'},encoding:'utf8',timeout:15000})
  assert.equal(child.status,0,child.stderr);const r=JSON.parse(child.stdout);assert.equal(r.child_processes,0);assert.equal(r.results[0].status,403)
 }finally{await rm(root,{recursive:true})}
})
