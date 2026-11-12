import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {readFile,mkdtemp,rm,readdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {zipFunctions} from '@netlify/zip-it-and-ship-it'
import {createIngressDatabase} from '../scripts/photo-ingress/database.mjs'
import {ingressConfig,runIngress} from '../scripts/photo-ingress/runtime.mjs'
import {createQuarantineStorage} from '../scripts/photo-ingress/storage.mjs'
import {ingressVerifier} from '../scripts/photo-ingress/auth.mjs'
import {filename,version,sha256} from '../scripts/photo-ingress/candidate.mjs'
import ledger from '../scripts/photo-ingress/ledger.json' with {type:'json'}
import {user,session,id} from './fixtures/photo-ingress-fakes.mjs'
const key='56000000-0000-4000-8000-000000000003.bin'
function databaseFixture(){
  const calls=[];let failed=false,roleValid=true
  const client=new EventEmitter();client.release=broken=>{calls.push(['release',broken])}
  const pool=new EventEmitter();pool.connect=async()=>client
  client.query=async(sql,args)=>{
    calls.push([sql,args])
    if(sql==='COMMIT'&&failed)throw Error('private password query text')
    if(sql.includes('as verified'))return {rows:[{verified:roleValid}]}
    if(sql.includes('select version,name,'))return {rows:[{version,name:'photo_ingress_quarantine',hash:sha256}]}
    return {command:sql,rows:[{value:{state:'uploading'}}]}
  }
  return {calls,pool,client,loseAck(){failed=true},denyRole(){roleValid=false},
    create:options=>createIngressDatabase(pool,{ledger:[[version,'photo_ingress_quarantine',sha256]],sourceHash:sha256,...options})}
}
test('parameterized journal scopes exact actor/request and commits before returning; no arbitrary SQL',async()=>{
  const f=databaseFixture(),db=f.create();await db.check();await db.beginChunk(id,{user,session},0,'a'.repeat(64),29)
  const calls=f.calls.filter(([q])=>q.includes('photo_ingress_command(')&&q.startsWith('select'))
  assert.equal(calls.length,1);assert.deepEqual(calls[0][1],['begin',user,session,id,JSON.stringify({index:0,hash:'a'.repeat(64),bytes:29})])
  assert.ok(f.calls.some(([q])=>q==='SET LOCAL ROLE photo_ingress_backend'));assert.ok(f.calls.some(([q])=>q==='COMMIT'))
})
test('lost COMMIT acknowledgment poisons the entire invocation; no follow-up mutation or automatic retry',async()=>{
  const f=databaseFixture(),db=f.create();await db.check();f.loseAck()
  await assert.rejects(db.claim(id,{user,session}),/INGRESS_DATABASE_UNCONFIRMED/)
  const count=f.calls.length;await assert.rejects(db.chunkUncertain(id,0),/INGRESS_DATABASE_UNCONFIRMED/);assert.equal(f.calls.length,count)
  assert.ok(f.calls.some(([q,broken])=>q==='release'&&broken))
})
test('operator cannot execute actor/gallery operations; inspections use READ ONLY transactions',async()=>{
  const f=databaseFixture(),db=f.create({operator:true});await db.check();f.calls.length=0
  await db.summary();assert.ok(f.calls.some(([q])=>q==='BEGIN READ ONLY'));assert.ok(!f.calls.some(([q])=>q==='COMMIT'))
  const count=f.calls.length;await assert.rejects(db.claim(id,{user,session}),/DATABASE/);assert.equal(f.calls.length,count)
})
test('unexpected role and changed connection state fail closed before journal dispatch',async()=>{
  const f=databaseFixture();f.denyRole();const db=f.create()
  await assert.rejects(db.check(),/DATABASE/);await assert.rejects(db.read(id,{user,session}),/DATABASE/)
  assert.ok(!f.calls.some(([q])=>q.startsWith('select private.photo_ingress_command')))
})
test('configuration pins cloud, restricted login and TLS; secrets are not public variables',async()=>{
  const env={BEYUNO_INGRESS_ENABLED:'owner-approved',BEYUNO_INGRESS_DB_HOST:'db.exampleprojectrefabc.supabase.co',
    BEYUNO_INGRESS_DB_USER:'beyuno_ingress_login',BEYUNO_INGRESS_DB_PASSWORD:'test-only-password-000000',BEYUNO_INGRESS_DB_CA_FILE:'/run/secrets/ca.pem',
    BEYUNO_INGRESS_STORAGE_SECRET_KEY:'sb_secret_fake_test_only',BEYUNO_INGRESS_KEK:'a'.repeat(64),BEYUNO_INGRESS_PUBLISHABLE_KEY:'sb_publishable_fake'}
  const read=async()=> '-----BEGIN CERTIFICATE-----\nsynthetic\n-----END CERTIFICATE-----'
  const config=await ingressConfig(env,false,read);assert.equal(config.db.ssl.rejectUnauthorized,true);assert.equal(config.db.max,1);assert.equal(config.key.length,32);config.key.fill(0)
  for(const patch of [{BEYUNO_INGRESS_ENABLED:undefined},{BEYUNO_INGRESS_DB_USER:'postgres'},{BEYUNO_INGRESS_DB_HOST:'127.0.0.1'},
    {BEYUNO_INGRESS_KEK:'bad'},{PGHOST:'foreign'},{NODE_TLS_REJECT_UNAUTHORIZED:'0'}])await assert.rejects(ingressConfig({...env,...patch},false,read),/CONFIGURATION/)
  const cleanup=await ingressConfig({...env,BEYUNO_INGRESS_CLEANUP_DB_USER:'beyuno_ingress_cleanup_login',BEYUNO_INGRESS_CLEANUP_DB_PASSWORD:'another-test-password-000',BEYUNO_INGRESS_KEK:undefined},true,read)
  assert.equal(cleanup.key,null);assert.equal(cleanup.db.user,'beyuno_ingress_cleanup_login')
})
test('disabled runtime handler returns sanitized unavailable without connecting or dispatching provider calls',async()=>{
  class NoPool{constructor(){throw Error('must not connect')}}
  const r=await runIngress(new Request('https://beyuno.example.invalid/api/private-photo/ingress/'+id),{}, {PoolClass:NoPool,request:async()=>{throw Error('must not fetch')}})
  assert.equal(r.status,503);assert.equal(r.headers.get('cache-control'),'no-store');assert.equal((await r.json()).physical_erasure_verified,false)
})
test('Storage transport sends encrypted immutable chunks to one private bucket only, without signed URLs',async()=>{
  const calls=[],s=createQuarantineStorage('sb_secret_fake',async(url,o)=>{
    calls.push({url,o});if(o.method==='POST')return new Response('{}')
    if(o.method==='DELETE')return Response.json([{name:key}])
    return Response.json({code:'NoSuchKey',statusCode:'404'},{status:400})
  })
  await s.put(key,Buffer.alloc(29));await s.remove(key);assert.equal(await s.absent(key),true)
  assert.ok(calls.every(c=>c.url.startsWith('https://exampleprojectrefabc.supabase.co/storage/v1/object/private-photo-quarantine')))
  assert.equal(calls[0].o.headers['x-upsert'],'false');assert.equal(calls[0].o.headers.Authorization,undefined);assert.equal(calls[0].o.redirect,'error')
  assert.deepEqual(JSON.parse(calls[1].o.body),{prefixes:[key]})
  const count=calls.length;for(const k of ['../foreign.bin','https://foreign.invalid','foreign.jpg'])await assert.rejects(s.put(k,Buffer.alloc(29)),/SCOPE/)
  assert.equal(calls.length,count)
})
test('provider failure, foreign deletion acknowledgment and generic 404 cannot clear cleanup debt',async()=>{
  for(const fn of [async()=>new Response('not found',{status:404}),async()=>Response.json({code:'AccessDenied'},{status:400}),async()=>Response.json({code:'InternalError'},{status:500})]){
    const s=createQuarantineStorage('sb_secret_fake',fn)
    try{assert.equal(await s.absent(key),false)}catch(e){assert.ok(e)}
  }
  const s=createQuarantineStorage('sb_secret_fake',async()=>Response.json([{name:'foreign.bin'}]))
  await assert.rejects(s.remove(key),/STORAGE_UNCONFIRMED/)
})
test('verified Auth bearer session is pinned; anonymous, mismatched and missing session claims are rejected',async()=>{
  const token=claims=>'e30.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.signature'
  let approved=true
  const verify=ingressVerifier('sb_publishable_fake',async url=>url.endsWith('/user')?
    (approved?Response.json({id:user,role:'authenticated',is_anonymous:false,email_confirmed_at:'2026-01-01'}):new Response(null,{status:401})):
    Response.json({available:false,enabled:false,dismissed:false}))
  assert.deepEqual(await verify(token({sub:user,role:'authenticated',session_id:session})),{user,session})
  for(const claims of [{sub:id,role:'authenticated',session_id:session},{sub:user,role:'authenticated'},{sub:user,role:'anon',session_id:session}])assert.equal(await verify(token(claims)),null)
  approved=false;assert.equal(await verify(token({sub:user,role:'authenticated',session_id:session})),null)
})
test('candidate hash and all 55 approved ledger pins remain exact; no Cloud installer is exposed',async()=>{
  const sql=await readFile(new URL('../supabase/pending-migrations/'+filename,import.meta.url),'utf8')
  assert.equal(createHash('sha256').update(sql).digest('hex'),sha256);assert.equal(ledger.length,55)
  assert.match(sql,/private\.photo_ingress_processed_fence/);assert.match(sql,/cleanup_attempts>=20/)
  assert.match(sql,/not coalesce\(prior.state/);assert.match(sql,/private\.photo_ingress_maintenance/)
})
test('actual Netlify packager includes Sharp child/native dependencies and excludes secret/evidence inputs',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'beyuno-ingress-package-'))
  try{
    const packaged=await zipFunctions(resolve('scripts/photo-ingress/functions'),dir,{basePath:process.cwd(),archiveFormat:'none',config:{'*':{nodeBundler:'nft',nodeVersion:'24.x',includedFiles:[
      'scripts/private-photo/decoder-child.mjs','scripts/private-photo/normalize.mjs','scripts/private-photo/limits.mjs','node_modules/sharp/**','node_modules/@img/**']}}})
    assert.equal(packaged.length,2);assert.ok(packaged.every(p=>p.runtimeAPIVersion===2&&p.bundler==='nft'))
    for(const p of packaged)for(const input of p.inputs??[]){
      assert.doesNotMatch(input,/(?:^|\/)(?:\.env[^/]*|\.local|dev-.*scenario\.json|runtime-approval\.json)(?:\/|$)/)
      assert.doesNotMatch(input,/scripts\/(?:linux-fresh|local-docker|matching-worker-local-db)/)
    }
    const files=[];async function walk(root){for(const e of await readdir(root,{withFileTypes:true})){const path=join(root,e.name);if(e.isDirectory())await walk(path);else files.push(path)}}await walk(dir)
    assert.ok(files.some(p=>p.endsWith('decoder-child.mjs')));assert.ok(files.some(p=>p.endsWith('.node')))
    assert.ok(!files.some(p=>p.includes('/supabase/pending-migrations/')))
    // Invoke the actual packaged v2 bootstrap with external network prohibited.
    const input=join(dir,'input.json');await (await import('node:fs/promises')).writeFile(input,'{"kind":"ingress"}')
    const child=spawnSync(process.execPath,[resolve('scripts/netlify-proof/invoke.mjs'),packaged.find(p=>p.name==='photo-ingress').path,input],{
      cwd:dir,env:{PATH:process.env.PATH,BEYUNO_NETLIFY_PROOF:'local-only'},encoding:'utf8',timeout:15000,maxBuffer:65536,
    })
    assert.equal(child.status,0,child.stderr)
    const result=JSON.parse(child.stdout)
    assert.equal(result.results[0].status,503);assert.equal(result.results[0].result.code,'INGRESS_UNAVAILABLE');assert.equal(result.child_processes,0)
  }finally{await rm(dir,{recursive:true})}
})
