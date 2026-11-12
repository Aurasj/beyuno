import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdtemp,readFile,writeFile,rm,stat} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {loadTs} from './load-ts.mjs'
import {prepareRegistrationRelease} from '../scripts/registration-release.mjs'
const {validateRegistrationRelease,loadRegistrationRelease,sameRegistrationRelease}=await loadTs('../src/auth/registration-release.ts')
const hash=b=>createHash('sha256').update(b).digest('hex'),text='Fictional legal test material. This is NOT an approved document or a real service agreement. '.repeat(3)
const doc={version:'test-v1',text,sha256:hash(text)},release={schema_version:1,enabled:true,origin:'https://beyuno.example.invalid',supabase_url:'https://exampleprojectrefabc.supabase.co',terms:doc,privacy:doc}
const context={origin:release.origin,supabaseUrl:release.supabase_url,production:true}
test('repository remains closed; exact reviewed documents hash verbatim and return immutable public content',async()=>{
 const source=JSON.parse(await readFile('public/registration-release.json'));assert.deepEqual(source,{schema_version:1,enabled:false});assert.equal(await validateRegistrationRelease(source),null)
 const r=await validateRegistrationRelease(release);assert.equal(r.terms.text,text);assert.ok(Object.isFrozen(r)&&Object.isFrozen(r.terms))
 assert.equal(sameRegistrationRelease(r,r),true);assert.equal(sameRegistrationRelease(r,{...r,privacy:{...doc,version:'test-v2'}}),false)
})
test('tampered text, development versions, unknown fields and foreign targets cannot enable hosted signup',async()=>{
 for(const v of [{...release,enabled:'true'},{...release,origin:'https://other.invalid'},{...release,supabase_url:'http://127.0.0.1:56321'},{...release,admin:true},{...release,terms:{...doc,text:text+'x'}},{...release,terms:{...doc,version:'dev-0.1'}},{...release,privacy:{...doc,version:'draft-v1'}},{...release,privacy:{...doc,text:'short'}},{schema_version:1,enabled:false,terms:doc}])await assert.rejects(validateRegistrationRelease(v))
})
test('loader only reads canonical public JSON, omits credentials, never redirects and does not fetch on disallowed contexts',async()=>{
 let requests=0
 const request=async(url,options)=>{requests++;assert.equal(url,release.origin+'/registration-release.json');assert.equal(options.cache,'no-store');assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');assert.equal(options.headers,undefined);return Response.json(release)}
 assert.equal((await loadRegistrationRelease(context,{request})).terms.version,'test-v1')
 for(const c of [{...context,production:false},{...context,origin:'https://preview--beyuno.netlify.invalid'},{...context,supabaseUrl:'https://other.supabase.co'}])assert.equal(await loadRegistrationRelease(c,{request}),null)
 assert.equal(requests,1)
})
test('HTTP errors, SPA HTML, malformed/oversized input, cancellation and ignored-abort transport timeouts fail closed',async()=>{
 for(const response of [new Response('{}',{status:403}),new Response('<html>',{headers:{'Content-Type':'text/html'}}),Response.json({oops:true}),new Response('malformed',{headers:{'Content-Type':'application/json'}}),new Response('x'.repeat(262145),{headers:{'Content-Type':'application/json'}})])await assert.rejects(loadRegistrationRelease(context,{request:async()=>response}),/REGISTRATION_RELEASE_UNAVAILABLE/)
 const abort=new AbortController();abort.abort();assert.equal(await loadRegistrationRelease(context,{signal:abort.signal,request:()=>assert.fail('no request')}),null)
 await assert.rejects(loadRegistrationRelease(context,{request:()=>new Promise(()=>{}),timeoutMs:10}),/REGISTRATION_RELEASE_UNAVAILABLE/)
 await assert.rejects(loadRegistrationRelease(context,{timeoutMs:5001}),/TIMEOUT_REJECTED/)
})
test('owner preparer creates hash-pinned public material and bounded legal metadata SQL without enabling Auth or matching',async()=>{
 const root=await mkdtemp(join(tmpdir(),'beyuno-registration-'))
 try{
  await writeFile(join(root,'terms.txt'),text);await writeFile(join(root,'privacy.txt'),text)
  const config={approved:true,terms:{version:'test-v1',path:'terms.txt',sha256:hash(text)},privacy:{version:'test-v1',path:'privacy.txt',sha256:hash(text)}}
  const path=join(root,'config.json');await writeFile(path,JSON.stringify(config))
  await assert.rejects(prepareRegistrationRelease(path,'public/forbidden-registration-artifact'),/PUBLIC_OUTPUT_REJECTED/)
  const built=await prepareRegistrationRelease(path,join(root,'bundle')),m=JSON.parse(await readFile(join(built.root,'manifest.json')))
  assert.equal(built.cloudOperations,'not_executed');assert.equal(m.activation,'not_authorized');assert.equal((await stat(built.root)).mode&0o777,0o700)
  for(const [p,h]of Object.entries(m.hashes)){assert.equal(hash(await readFile(join(built.root,p))),h);assert.equal((await stat(join(built.root,p))).mode&0o777,0o600)}
  await validateRegistrationRelease(JSON.parse(await readFile(join(built.root,'registration-release.json'))))
  const sql=await readFile(join(built.root,'01-register-legal.sql'),'utf8'),verify=await readFile(join(built.root,'90-verify-legal.sql'),'utf8')
  assert.match(sql,/REGISTRATION_LEGAL_REGISTERED/);assert.match(sql,/pg_try_advisory_xact_lock/);assert.match(sql,/REGISTRATION_EXISTING_LEGAL_RECORDS/)
  assert.doesNotMatch(sql,/\b(?:grant|alter|drop|delete|update)\b/i);assert.doesNotMatch(sql,/beta_initialize_clean\(|operational_publish\(/)
  assert.match(verify,/repeatable read read only/);assert.ok(verify.endsWith('rollback;\n'))
  await assert.rejects(prepareRegistrationRelease(path,built.root),/OUTPUT_EXISTS/)
  await writeFile(join(root,'terms.txt'),text+'tamper');await assert.rejects(prepareRegistrationRelease(path,join(root,'other')),/HASH_CHANGED/)
  const unsafe=text+'sb_secret_FictionalOfflineSecretMustNotBePublished';await writeFile(join(root,'terms.txt'),unsafe)
  await writeFile(path,JSON.stringify({...config,terms:{...config.terms,sha256:hash(unsafe)}}));await assert.rejects(prepareRegistrationRelease(path,join(root,'other')),/SECRET_REJECTED/)
  await writeFile(path,JSON.stringify({...config,approved:false}));await assert.rejects(prepareRegistrationRelease(path,join(root,'other')),/OWNER_REVIEW_REQUIRED/)
 }finally{await rm(root,{recursive:true})}
})
