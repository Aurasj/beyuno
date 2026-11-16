import test from 'node:test'
import assert from 'node:assert/strict'
import {loadTs} from './load-ts.mjs'
const {googleCallback,continueWithGoogle}=await loadTs('../src/auth/google-oauth.ts')
const {readRegistrationPolicy,readRegistrationStatus,completePublicRegistration}=await loadTs('../src/auth/public-registration.ts')
const {createDestinationResolver}=await loadTs('../src/auth/auth-destination.ts')
const origin='https://beyuno.example.invalid',cloud='https://exampleprojectrefabc.supabase.co',context={origin,supabaseUrl:cloud,development:false},id='00000000-0000-4000-8000-000000000001'
function fixture({policy={mode:'public_open_beta',enabled:true,google_enabled:true},state='pending',responseUrl,oauthError=null,sqlError=null,switchUser=false}={}){
 const calls=[],routes=[];let status=state,userCalls=0
 const client={auth:{
  async getUser(){userCalls++;return {data:{user:{id:switchUser&&userCalls>1?'other':id,email_confirmed_at:'2026-11-12'}},error:null}},
  async signInWithOAuth(args){calls.push({oauth:args});const u=new URL(cloud+'/auth/v1/authorize');for(const [k,v]of Object.entries({provider:'google',redirect_to:origin+'/auth/callback',code_challenge:'a'.repeat(43),code_challenge_method:'s256'}))u.searchParams.set(k,v);return {data:{url:responseUrl??u.href},error:oauthError}},
 },rpc(name,args){calls.push({name,args});return {abortSignal:async()=>{
  if(sqlError)return {data:null,error:{message:'SYNTHETIC_PRIVATE_SQL'}}
  if(name==='get_public_registration_policy')return {data:policy,error:null}
  if(name==='get_public_registration_status')return {data:{state:status,provider:'google',registration_open:true},error:null}
  if(name==='complete_public_registration'){status='complete';return {data:{state:'complete',recorded:true},error:null}}
  throw Error('unexpected operation')
 }}},from(){throw Error('Pending identity must not query a profile')}}
 return {client,calls,routes,navigate:url=>routes.push(url)}
}
const legal={schema_version:1,enabled:true,origin,supabase_url:cloud,terms:{version:'reviewed-test-terms',sha256:'a'.repeat(64),text:'Synthetic'},privacy:{version:'reviewed-test-privacy',sha256:'b'.repeat(64),text:'Synthetic'}}
const values={birthDate:'2000-01-01',ageConfirmed:true,termsAccepted:true,privacyAcknowledged:true}
test('OAuth has fixed callback and rejects untrusted sites/projects',()=>{
 assert.equal(googleCallback(context),origin+'/auth/callback')
 for(const patch of [{origin:'https://evil.invalid'},{origin:origin+'.evil.invalid'},{supabaseUrl:cloud+'.evil.invalid'},{development:true}])assert.throws(()=>googleCallback({...context,...patch}))
})
test('Google signup navigates only to validated Supabase PKCE authorize URL',async()=>{
 const f=fixture();await continueWithGoogle(f.client,context,'signup',f.navigate);assert.equal(f.routes.length,1);assert.equal(new URL(f.routes[0]).origin,cloud);assert.equal(f.calls.filter(c=>c.oauth).length,1)
 assert.deepEqual(f.calls.find(c=>c.oauth).oauth,{provider:'google',options:{redirectTo:origin+'/auth/callback',queryParams:{prompt:'select_account'},skipBrowserRedirect:true}})
 assert.ok(f.calls.every(c=>!['complete_public_registration','matching_start','set_dating_preference_consent'].includes(c.name)))
})
for(const policy of [{mode:'public_open_beta',enabled:false,google_enabled:false},{mode:'public_open_beta',enabled:false,google_enabled:true},{mode:'public_open_beta',enabled:true,google_enabled:false}])test('closed signup never starts Google auth '+JSON.stringify(policy),async()=>{
 const f=fixture({policy});await assert.rejects(continueWithGoogle(f.client,context,'signup',f.navigate));assert.equal(f.routes.length,0);assert.ok(!f.calls.some(c=>c.oauth))
})
test('existing Google login may work with registration closed, while server decides whether identity is existing',async()=>{
 const f=fixture({policy:{mode:'public_open_beta',enabled:false,google_enabled:true}});await continueWithGoogle(f.client,context,'login',f.navigate);assert.equal(f.routes.length,1)
})
for(const responseUrl of ['https://evil.invalid/','https://exampleprojectrefabc.supabase.co/auth/v1/authorize?provider=google&redirect_to=https://evil.invalid','https://exampleprojectrefabc.supabase.co/auth/v1/authorize?provider=google&redirect_to='+encodeURIComponent(origin+'/auth/callback')])test('unsafe or non-PKCE authorization response never redirects '+responseUrl.slice(-18),async()=>{
 const f=fixture({responseUrl});await assert.rejects(continueWithGoogle(f.client,context,'signup',f.navigate));assert.equal(f.routes.length,0)
})
test('OAuth errors remain generic and do not cause account linking or retries',async()=>{
 const f=fixture({oauthError:{message:'SYNTHETIC_GOOGLE_TOKEN'}});await assert.rejects(continueWithGoogle(f.client,context,'signup',f.navigate),e=>!e.message.includes('SYNTHETIC'));assert.equal(f.calls.filter(c=>c.oauth).length,1)
})
test('pending identity routes only to completion, without querying a profile',async()=>{
 const f=fixture();assert.deepEqual(await createDestinationResolver(f.client)({user:{id}}),{destination:'/signup'});assert.ok(f.calls.some(c=>c.name==='get_public_registration_status'))
})
test('unavailable registration RPC fails closed instead of inferring eligibility from email verification',async()=>{
 const f=fixture({sqlError:true});assert.ok((await createDestinationResolver(f.client)({user:{id}})).error)
})
test('completion sends exact legal hash/version and explicit separate choices',async()=>{
 const f=fixture();await completePublicRegistration(f.client,id,legal,values,id);const c=f.calls.find(c=>c.name==='complete_public_registration');assert.deepEqual(c.args,{p_birth_date:values.birthDate,p_terms_version:legal.terms.version,p_terms_sha256:legal.terms.sha256,p_privacy_version:legal.privacy.version,p_privacy_sha256:legal.privacy.sha256,p_age_confirmed:true,p_terms_accepted:true,p_privacy_acknowledged:true,p_request_id:id});assert.ok(!f.calls.some(c=>/preference|match|photo/.test(c.name??'')))
})
for(const key of ['ageConfirmed','termsAccepted','privacyAcknowledged'])test('missing explicit '+key+' never dispatches completion',async()=>{
 const f=fixture();await assert.rejects(completePublicRegistration(f.client,id,legal,{...values,[key]:false},id));assert.equal(f.calls.length,0)
})
test('a changed user cannot complete another identity; no uncertain write retry',async()=>{
 const f=fixture({switchUser:true});await assert.rejects(completePublicRegistration(f.client,id,legal,values,id));assert.equal(f.calls.filter(c=>c.name==='complete_public_registration').length,1)
})
test('malformed policy/status including invitation mode cannot open UI',()=>{
 for(const v of [null,{}, {mode:'invite_only',enabled:true,google_enabled:true},{mode:'public_open_beta',enabled:'true',google_enabled:true}])assert.throws(()=>readRegistrationPolicy(v))
 for(const v of [null,{state:'complete',provider:'google',registration_open:true,admin:true},{state:'admitted',provider:'google',registration_open:true}])assert.throws(()=>readRegistrationStatus(v))
})
test('duplicate PKCE method cannot downgrade S256 using query parsing differences',async()=>{
 const url=new URL(cloud+'/auth/v1/authorize');for(const [k,v]of Object.entries({provider:'google',redirect_to:origin+'/auth/callback',code_challenge:'a'.repeat(43),code_challenge_method:'s256'}))url.searchParams.append(k,v);url.searchParams.append('code_challenge_method','plain')
 const f=fixture({responseUrl:url.href});await assert.rejects(continueWithGoogle(f.client,context,'signup',f.navigate));assert.equal(f.routes.length,0)
})
