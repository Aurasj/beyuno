// Offline only. No OAuth, network, SQL, private configuration or account creation.
import test from 'node:test'
import assert from 'node:assert/strict'
import {loadTs} from './load-ts.mjs'
const {GOOGLE_REAUTH_KEY,beginGoogleDeletionReauthentication,consumeGoogleReauthReturn,googleDeletionSession,hasReturnedGoogleReauth}=await loadTs('../src/privacy/google-reauth.ts')
const {createPrivacyService}=await loadTs('../src/privacy/privacy-service.ts')
const user='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222',prior='33333333-3333-4333-8333-333333333333',fresh='44444444-4444-4444-8444-444444444444'
const at=1800000000000,receipt='a'.repeat(64),callback='https://beyuno.example.invalid/auth/callback'
const context={origin:'https://beyuno.example.invalid',supabaseUrl:'https://exampleprojectrefabc.supabase.co',development:false}
function fixture(options={}){
 const calls=[],values=new Map(),storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>{if(options.storageFailure)throw Error('private');values.set(k,v)},removeItem:k=>values.delete(k)}
 let current={access_token:'SYNTHETIC_TOKEN_NOT_REAL',user:{id:user}},sid=prior,amr=[{method:'oauth',timestamp:at/1000}]
 const identity={id:user,email:'synthetic@example.invalid',email_confirmed_at:'2026-11-12',is_anonymous:false,identities:[{provider:'google'}]}
 const auth={
  async getUser(){calls.push('user');return {data:{user:options.wrongUser?{...identity,id:other}:options.notGoogle?{...identity,identities:[{provider:'email'}]}:identity},error:options.userDenied?{}:null}},
  async getSession(){calls.push('session');return {data:{session:current},error:null}},
  async getClaims(){calls.push('claims');return {data:{claims:{sub:options.wrongSubject?other:user,session_id:options.badSession?'bad':sid,amr}},error:options.claimsDenied?{}:null}},
  async signInWithOAuth(args){calls.push('oauth');assert.equal(args.provider,'google');assert.equal(args.options.redirectTo,callback);assert.equal(args.options.skipBrowserRedirect,true);return {data:{url:'https://exampleprojectrefabc.supabase.co/auth/v1/authorize?provider=google&redirect_to='+encodeURIComponent(callback)+'&code_challenge='+'A'.repeat(43)+'&code_challenge_method=s256'},error:options.oauthDenied?{}:null}},
  async signOut(){calls.push('logout');return {error:null}},
 }
 const client={auth,rpc(name,args){calls.push(name);if(name==='get_public_registration_policy')return {abortSignal:()=>Promise.resolve({data:{mode:'public_open_beta',enabled:false,google_enabled:true},error:null})};assert.equal(name,'request_my_account_deletion');assert.deepEqual(args,{p_confirmation:'DELETE',p_receipt:receipt});return {setHeader(k,v){assert.equal(k,'Authorization');assert.equal(v,'Bearer '+current.access_token);return Promise.resolve({data:{state:'queued',erasure_complete:false},error:options.rpcDenied?{}:null})}}}}
 const opts={storage,now:()=>at},navigate=()=>calls.push('navigate')
 return {client,calls,storage,values,opts,session:()=>current,
  fresh(){sid=fresh;current={...current,access_token:'SYNTHETIC_FRESH_TOKEN_NOT_REAL'}},setAmr:v=>amr=v,
  async begin(){await beginGoogleDeletionReauthentication(client,user,context,{...opts,navigate})},
  seed(state='waiting'){storage.setItem(GOOGLE_REAUTH_KEY,JSON.stringify({user,previous_session:prior,created:at,expires:at+300000,state,returned_session:state==='returned'?fresh:null}))}
 }
}
test('callback absent intent has no side effects or authentication requests',async()=>{
 const f=fixture();assert.equal(await consumeGoogleReauthReturn(f.client,f.session(),f.opts),null);assert.deepEqual(f.calls,[])
})
test('callback requires a new fresh same-user Google session; StrictMode safe and never deletes',async()=>{
 const f=fixture();f.seed();assert.equal(await consumeGoogleReauthReturn(f.client,f.session(),f.opts),null);f.fresh()
 assert.equal(await consumeGoogleReauthReturn(f.client,f.session(),f.opts),'/account-privacy');assert.equal(await consumeGoogleReauthReturn(f.client,f.session(),f.opts),'/account-privacy');assert.equal(hasReturnedGoogleReauth(user,f.opts),true);assert.ok(!f.calls.includes('request_my_account_deletion'))
 const text=f.storage.getItem(GOOGLE_REAUTH_KEY);assert.ok(!text.includes('SYNTHETIC'));assert.ok(!text.includes('access_token'))
})
for(const option of [{wrongUser:true},{notGoogle:true},{userDenied:true},{claimsDenied:true},{wrongSubject:true},{badSession:true}])test('unsafe Google identity or unverifiable claims denied '+JSON.stringify(option),async()=>{
 const f=fixture(option);f.seed();f.fresh();assert.equal(await consumeGoogleReauthReturn(f.client,f.session(),f.opts),null);await assert.rejects(googleDeletionSession(f.client,user,f.opts));assert.ok(!f.calls.includes('request_my_account_deletion'))
})
for(const amr of [[],[{method:'password',timestamp:at/1000}],[{method:'oauth',timestamp:at/1000-301}],[{method:'oauth',timestamp:at/1000+100}],[{method:'oauth',timestamp:'1800000000'}]])test('old/future/non-OAuth AMR denied '+JSON.stringify(amr),async()=>{
 const f=fixture();f.seed();f.fresh();f.setAmr(amr);assert.equal(await consumeGoogleReauthReturn(f.client,f.session(),f.opts),null)
})
test('expired, malformed or redirected intents cannot navigate or dispatch',async()=>{
 const f=fixture();f.fresh()
 for(const value of [null,{}, {user,previous_session:prior,created:at-300001,expires:at-1,state:'waiting',returned_session:null}, {user,previous_session:prior,created:at,expires:at+300000,state:'waiting',returned_session:null,returnTo:'https://evil.invalid'}]){
 f.storage.setItem(GOOGLE_REAUTH_KEY,JSON.stringify(value));assert.equal(await consumeGoogleReauthReturn(f.client,f.session(),f.opts),null)
 }
})
test('a changed returned session cannot be reused',async()=>{
 const f=fixture();f.seed('returned');assert.equal(await consumeGoogleReauthReturn(f.client,f.session(),f.opts),null);await assert.rejects(googleDeletionSession(f.client,user,f.opts))
})
test('explicit typed deletion and receipt required before any Google auth checks',async()=>{
 const f=fixture(),service=createPrivacyService(f.client)
 for(const [c,r]of [['delete',receipt],['DELETE','bad']])await assert.rejects(service.requestDeletionWithGoogle(user,c,r,f.opts),/privacy_confirmation_required/)
 assert.deepEqual(f.calls,[])
})
test('Google deletion pins the fresh token and existing server RPC; clears intent only after acceptance',async()=>{
 const f=fixture();f.seed();f.fresh();await consumeGoogleReauthReturn(f.client,f.session(),f.opts);const service=createPrivacyService(f.client)
 assert.equal((await service.requestDeletionWithGoogle(user,'DELETE',receipt,f.opts)).state,'queued');assert.equal(f.calls.filter(x=>x==='request_my_account_deletion').length,1);assert.equal(f.calls.filter(x=>x==='logout').length,1);assert.equal(f.storage.getItem(GOOGLE_REAUTH_KEY),null)
})
test('rejected server authorization remains unconfirmed and retains intent/receipt recovery',async()=>{
 const f=fixture({rpcDenied:true});f.seed();f.fresh();await consumeGoogleReauthReturn(f.client,f.session(),f.opts)
 await assert.rejects(createPrivacyService(f.client).requestDeletionWithGoogle(user,'DELETE',receipt,f.opts),/privacy_request_unconfirmed/);assert.ok(f.storage.getItem(GOOGLE_REAUTH_KEY));assert.ok(!f.calls.includes('logout'))
})
test('storage unavailable cannot establish a reauthentication intent',async()=>{
 const f=fixture({storageFailure:true});await assert.rejects(f.begin(),/privacy_google_reauthentication_required/);assert.ok(!f.calls.includes('oauth'));assert.ok(!f.calls.includes('navigate'))
})

test('reauth start pins only user/session navigation metadata and canonical OAuth callback',async()=>{
 const f=fixture();await f.begin();assert.equal(f.calls.filter(x=>x==='oauth').length,1);assert.equal(f.calls.filter(x=>x==='navigate').length,1);const value=JSON.parse(f.storage.getItem(GOOGLE_REAUTH_KEY));assert.equal(value.user,user);assert.equal(value.previous_session,prior);assert.equal(value.state,'waiting');assert.ok(!JSON.stringify(value).includes('SYNTHETIC'));assert.ok(!f.calls.includes('request_my_account_deletion'))
})
test('OAuth start rejection clears only the nonsecret intent and never deletes',async()=>{
 const f=fixture({oauthDenied:true});await assert.rejects(f.begin());assert.equal(f.storage.getItem(GOOGLE_REAUTH_KEY),null);assert.ok(!f.calls.includes('navigate'));assert.ok(!f.calls.includes('request_my_account_deletion'))
})
