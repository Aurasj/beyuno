import test from 'node:test'
import assert from 'node:assert/strict'
import {evaluateAuthSettings,verifyAuthSettings,publicConfiguration,origin,endpoint} from '../scripts/login-diagnostic/auth-preflight.mjs'

const safe=()=>({disable_signup:true,external:{email:true,anonymous_users:false}})
const publicConfig={url:origin,publishableKey:'sb_publishable_offline_fixture'}
const json=value=>Response.json(value)
const verify=fetchImpl=>verifyAuthSettings(publicConfig,{fetchImpl,env:{}})

test('reproduces the old parser failure and verifies the authoritative anonymous_users field',async()=>{
 const settings=safe()
 assert.notEqual(settings.external.anonymous,false)
 const r=await verify(async(url,request)=>{
  assert.equal(url,endpoint);assert.equal(request.method,'GET');assert.equal(request.redirect,'manual');assert.equal(request.cache,'no-store')
  assert.deepEqual(Object.keys(request.headers).sort(),['Accept','apikey']);assert.equal(request.headers.apikey,publicConfig.publishableKey)
  assert.equal(request.signal.aborted,false);assert.ok(!Object.hasOwn(request,'body'))
  return json(settings)
 })
 assert.equal(r.code,'BCRED_AUTH_GATE_VERIFIED');assert.equal(r.http_status,200)
 assert.equal(r.global_signup_disabled,true);assert.equal(r.email_signup_disabled,true);assert.equal(r.anonymous_signin_disabled,true)
 assert.equal(r.email_auth_enabled,true);assert.equal(r.legacy_anonymous_field_present,false);assert.equal(r.postgres,'not_reached')
})
for(const status of [401,403])test('denied HTTP '+status+' is distinct and never exposes its body',async()=>{
 const r=await verify(async()=>new Response('SECRET',{status}))
 assert.equal(r.code,'BCRED_AUTH_HTTP_DENIED');assert.equal(r.http_status,status);assert.doesNotMatch(JSON.stringify(r),/SECRET/)
})
test('redirects, rate limits and server failures are not followed or retried',async()=>{
 for(const status of [302,429,503]){
  let calls=0
  const r=await verify(async()=>{calls++;return new Response('SECRET',{status,headers:{Location:'https://example.invalid/SECRET'}})})
  assert.equal(calls,1);assert.equal(r.code,'BCRED_AUTH_HTTP_STATUS');assert.equal(r.http_status,status);assert.doesNotMatch(JSON.stringify(r),/SECRET|example/)
 }
})
test('missing fields reject without treating absence as false or reporting signup enabled',async()=>{
 for(const [value,field]of [[{},'disable_signup'],[{disable_signup:true},'external'],[{disable_signup:true,external:{anonymous:false,email:true}},'external.anonymous_users'],[{disable_signup:true,external:{anonymous_users:false}},'external.email']]){
  const r=await verify(async()=>json(value));assert.equal(r.code,'BCRED_AUTH_FIELD_MISSING');assert.equal(r.field,field)
  assert.ok(!Object.hasOwn(r,'global_signup_disabled'));assert.ok(!Object.hasOwn(r,'failed_assertions'))
 }
})
test('root, nested and boolean schema mismatches fail closed',async()=>{
 for(const value of [null,[],false,{...safe(),disable_signup:'true'},{...safe(),external:null},{...safe(),external:[]},{...safe(),external:{email:true,anonymous_users:0}}]){
  const r=await verify(async()=>json(value));assert.equal(r.code,'BCRED_AUTH_SCHEMA_MISMATCH');assert.ok(!Object.hasOwn(r,'global_signup_disabled'))
 }
})
test('genuine unsafe signup and anonymous settings produce distinct failed assertions',async()=>{
 for(const [value,failed]of [[{...safe(),disable_signup:false},['BCRED_AUTH_SIGNUP_NOT_CLOSED']],
  [{...safe(),external:{email:true,anonymous_users:true}},['BCRED_AUTH_ANONYMOUS_SIGNIN_ENABLED']],
  [{disable_signup:false,external:{email:true,anonymous_users:true}},['BCRED_AUTH_SIGNUP_NOT_CLOSED','BCRED_AUTH_ANONYMOUS_SIGNIN_ENABLED']]]){
  const r=await verify(async()=>json(value));assert.equal(r.code,'BCRED_AUTH_UNSAFE_CONFIGURATION');assert.deepEqual(r.failed_assertions,failed)
 }
})
test('email provider enablement is separate from registration closure',()=>{
 for(const email of [true,false]){
  const r=evaluateAuthSettings({disable_signup:true,external:{email,anonymous_users:false}})
  assert.equal(r.code,'BCRED_AUTH_GATE_VERIFIED');assert.equal(r.email_signup_disabled,true);assert.equal(r.email_auth_enabled,email)
 }
 const r=evaluateAuthSettings({disable_signup:false,external:{email:false,anonymous_users:false}})
 assert.equal(r.email_signup_disabled,true);assert.equal(r.code,'BCRED_AUTH_UNSAFE_CONFIGURATION');assert.equal(r.global_signup_disabled,false)
})
test('malformed JSON, unexpected content type and oversized payloads are distinct',async()=>{
 for(const [response,code]of [[new Response('{SECRET',{headers:{'Content-Type':'application/json'}}),'BCRED_AUTH_MALFORMED_JSON'],
  [new Response('SECRET',{headers:{'Content-Type':'text/html'}}),'BCRED_AUTH_CONTENT_TYPE'],
  [new Response(' '.repeat(16385),{headers:{'Content-Type':'application/json'}}),'BCRED_AUTH_RESPONSE_TOO_LARGE']]){
  const r=await verify(async()=>response);assert.equal(r.code,code);assert.doesNotMatch(JSON.stringify(r),/SECRET/)
 }
})
test('DNS, TCP, TLS and unknown transport errors use only fixed codes',async()=>{
 for(const [code,expected]of [['ENOTFOUND','BCRED_AUTH_DNS_FAILURE'],['ECONNREFUSED','BCRED_AUTH_TCP_FAILURE'],['ERR_TLS_CERT_ALTNAME_INVALID','BCRED_AUTH_TLS_FAILURE'],['UND_ERR_CONNECT_TIMEOUT','BCRED_AUTH_TIMEOUT'],['SECRET','BCRED_AUTH_TRANSPORT_FAILURE']]){
  const r=await verify(async()=>{throw Object.assign(Error('SECRET'),{cause:{code}})})
  assert.equal(r.code,expected);assert.equal(r.stage,'transport');assert.doesNotMatch(JSON.stringify(r),/SECRET/)
 }
})
test('request and body timeouts are bounded without retry, even if fetch ignores abort',async()=>{
 let calls=0
 const r=await verifyAuthSettings(publicConfig,{env:{},timeoutMs:5,fetchImpl:()=>{calls++;return new Promise(()=>{})}})
 assert.equal(r.code,'BCRED_AUTH_TIMEOUT');assert.equal(r.stage,'transport');assert.equal(calls,1)
 let cancelled=false
 const b=await verifyAuthSettings(publicConfig,{env:{},timeoutMs:10,fetchImpl:async(_,options)=>{
  return new Response(new ReadableStream({start(c){options.signal.addEventListener('abort',()=>{cancelled=true;c.error(new Error('SECRET'))},{once:true})}}),{headers:{'Content-Type':'application/json'}})
 }})
 assert.equal(b.code,'BCRED_AUTH_TIMEOUT');assert.equal(b.stage,'body');assert.equal(cancelled,true)
})
test('wrong endpoint, private keys, TLS overrides and invalid deadlines cause no request',async()=>{
 const forbidden=()=>assert.fail('must not dispatch')
 for(const config of [{...publicConfig,url:'http://localhost:54321'},{...publicConfig,url:'https://example.invalid'},{...publicConfig,publishableKey:'sb_secret_fixture'}]){
  assert.equal((await verifyAuthSettings(config,{fetchImpl:forbidden,env:{}})).code,'BCRED_AUTH_CONFIGURATION_REJECTED')
 }
 for(const env of [{NODE_TLS_REJECT_UNAUTHORIZED:'0'},{NODE_EXTRA_CA_CERTS:'SECRET'},{NODE_OPTIONS:'SECRET'}]){
  assert.equal((await verifyAuthSettings(publicConfig,{fetchImpl:forbidden,env})).code,'BCRED_AUTH_CONFIGURATION_REJECTED')
 }
 assert.equal((await verifyAuthSettings(publicConfig,{fetchImpl:forbidden,env:{},timeoutMs:6001})).code,'BCRED_AUTH_CONFIGURATION_REJECTED')
})
test('unexpected response implementations cannot expose raw exception data',async()=>{
 assert.equal((await verify(async()=>({status:'SECRET'}))).code,'BCRED_AUTH_UNEXPECTED_ERROR')
 const r=await verify(async()=>({status:200,get headers(){throw Error('SECRET')}}))
 assert.equal(r.code,'BCRED_AUTH_UNEXPECTED_ERROR');assert.doesNotMatch(JSON.stringify(r),/SECRET/)
})
test('public configuration uses the exact site, builds scope and captured CLI output only',async()=>{
 let calls=0
 const c=await publicConfiguration({env:{},run:async(command,args,options)=>{
  calls++;assert.equal(command,'/home/developer/Projects/beyuno/node_modules/.bin/netlify')
  assert.deepEqual(args,['env:list','--site','00000000-0000-4000-8000-000000000017','--context','production','--scope','builds','--json'])
  assert.equal(options.timeout,20000);assert.equal(options.maxBuffer,262144)
  return {stdout:JSON.stringify({VITE_SUPABASE_URL:origin,VITE_SUPABASE_PUBLISHABLE_KEY:publicConfig.publishableKey,IGNORED:'SECRET'})}
 }})
 assert.deepEqual(c,publicConfig);assert.equal(calls,1)
})
test('CLI source failures and malformed/foreign configuration never expose output',async()=>{
 await assert.rejects(publicConfiguration({env:{},run:async()=>{throw Error('SECRET')}}),{message:'BCRED_AUTH_CONFIG_SOURCE_UNAVAILABLE'})
 for(const [stdout,code]of [['SECRET','BCRED_AUTH_CONFIG_SOURCE_MALFORMED'],['null','BCRED_AUTH_PUBLIC_CONFIG_REJECTED'],['{"VITE_SUPABASE_URL":"https://example.invalid"}','BCRED_AUTH_PUBLIC_CONFIG_REJECTED']]){
  await assert.rejects(publicConfiguration({env:{},run:async()=>({stdout})}),{message:code})
 }
})
