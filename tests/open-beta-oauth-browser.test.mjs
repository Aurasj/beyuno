// Built application + real Supabase SDK, exclusively intercepted local HTTP.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {resolve,extname,sep} from 'node:path'
import {createHash} from 'node:crypto'
const origin='https://beyuno.example.invalid',cloud='https://exampleprojectrefabc.supabase.co',id='00000000-0000-4000-8000-000000000001'
const text='Synthetic local Open Beta legal text. Not approved for real users. '.repeat(8),sha=s=>createHash('sha256').update(s).digest('hex'),doc={version:'offline-open-beta-v1',sha256:sha(text),text}
const release={schema_version:1,enabled:true,origin,supabase_url:cloud,terms:doc,privacy:doc}
test('Google PKCE registration in built app uses closed/public server gates and completion before onboarding',{skip:process.env.RUN_OPEN_BETA_BROWSER!=='1',timeout:60000},async t=>{
 const {chromium}=await import('playwright'),browser=await chromium.launch({headless:true}),root=resolve(process.env.BEYUNO_BROWSER_DIST??'dist')
 async function fixture({width=390,closed=false,cancel=false}={}){
  const context=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'}),calls=[],errors=[];let pending=true
  const user={id,aud:'authenticated',role:'authenticated',email:'synthetic@example.invalid',email_confirmed_at:'2026-11-12T12:00:00Z',confirmed_at:'2026-11-12T12:00:00Z',created_at:'2026-11-12T12:00:00Z',app_metadata:{provider:'google',providers:['google']},user_metadata:{},identities:[{provider:'google',id:'synthetic-google-sub',user_id:id}]}
  const jwt=[Buffer.from('{}').toString('base64url'),Buffer.from(JSON.stringify({sub:id,exp:Math.floor(Date.now()/1000)+3600,iat:Math.floor(Date.now()/1000),session_id:id,role:'authenticated'})).toString('base64url'),'synthetic-local-signature'].join('.')
  await context.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url()),json=(body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)})
   if(url.origin===cloud){
    calls.push({path:url.pathname,method:request.method(),body:request.method()==='POST'?request.postDataJSON():null})
    if(url.pathname==='/auth/v1/authorize'){assert.equal(url.searchParams.get('code_challenge_method'),'s256');assert.equal(url.searchParams.get('redirect_to'),origin+'/auth/callback');return route.fulfill({status:200,contentType:'text/html',body:'<script>location.replace('+JSON.stringify(origin+'/auth/callback?code=synthetic-local-code')+')</script>'})}
    if(url.pathname==='/auth/v1/token'){
     assert.equal(url.searchParams.get('grant_type'),'pkce');const body=request.postDataJSON();assert.equal(body.auth_code,'synthetic-local-code');assert.ok(body.code_verifier.length>=43)
     return cancel?json({error:'invalid_grant',error_description:'SYNTHETIC_PRIVATE_PROVIDER_TEXT'},400):json({access_token:jwt,refresh_token:'synthetic-local-refresh',token_type:'bearer',expires_in:3600,user})
    }
    if(url.pathname==='/auth/v1/user')return json(user)
    if(url.pathname==='/rest/v1/rpc/get_public_registration_policy')return json({mode:'public_open_beta',enabled:!closed,google_enabled:!closed})
    if(url.pathname==='/rest/v1/rpc/get_public_registration_status')return json({state:pending?'pending':'complete',provider:'google',registration_open:!closed})
    if(url.pathname==='/rest/v1/rpc/complete_public_registration'){
     const body=request.postDataJSON();assert.equal(closed,false);assert.equal(body.p_birth_date,'2000-01-01');assert.equal(body.p_privacy_acknowledged,true);assert.equal(body.p_terms_accepted,true);assert.equal(body.p_terms_sha256,doc.sha256);assert.equal(body.p_privacy_sha256,doc.sha256);pending=false;return json({state:'complete',recorded:true})
    }
    if(url.pathname==='/rest/v1/profiles'){assert.equal(pending,false,'pending identity cannot query profile');return json([{first_name:null,gender:null,gender_custom:null,city:null,bio:null,onboarding_completed_at:null}])}
    // Other onboarding reads are explicitly denied by this reduced local backend.
    if(url.pathname.startsWith('/rest/v1/rpc/'))return json({code:'42501',message:'Offline scope only'},403)
    errors.push('UNEXPECTED_CLOUD_PATH');return route.abort()
   }
   if(url.origin!==origin){errors.push('UNEXPECTED_PROVIDER_REQUEST');return route.abort()}
   if(url.pathname==='/registration-release.json')return json(release)
   const path=resolve(root,'.'+url.pathname);if(path!==root&&!path.startsWith(root+sep)){errors.push('PATH');return route.abort()}
   const ext=extname(path)
   try{return route.fulfill({status:200,contentType:ext?({'.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.webmanifest':'application/manifest+json','.ttf':'font/ttf'}[ext]??'application/octet-stream'):'text/html',body:await readFile(ext?path:resolve(root,'index.html'))})}catch{errors.push('MISSING_ASSET:'+url.pathname);return route.abort()}
  })
  const page=await context.newPage();page.setDefaultTimeout(8000);page.on('pageerror',e=>errors.push(e.name+':'+e.message.slice(0,120)))
  // Deliberate Auth400/onboarding403 responses are covered by assertions below; pageerror tracks uncaught JS failures.
  return {page,calls,errors,close:()=>context.close()}
 }
 try{
  for(const width of [390,1440])await t.test('PKCE verified Google identity completes adult/legal registration at '+width+'px',async()=>{
   const f=await fixture({width});try{
    await f.page.goto(origin+'/signup');await f.page.getByRole('button',{name:'Continue with Google',exact:true}).click();await f.page.getByRole('heading',{name:'Complete your registration'}).waitFor()
    assert.equal(f.calls.filter(c=>c.path==='/rest/v1/profiles').length,0);assert.equal(await f.page.getByLabel('Password',{exact:true}).count(),0);assert.equal(await f.page.evaluate(()=>location.search+location.hash),'')
    await f.page.getByLabel('Date of birth',{exact:true}).fill('2000-01-01');await f.page.getByLabel('I confirm I am at least 18 years old.').check();await f.page.getByLabel('Accept Terms of Service.').check()
    await f.page.getByRole('button',{name:'Complete registration',exact:true}).click();await f.page.getByText('Acknowledge the Privacy Policy to continue.').waitFor();assert.equal(f.calls.filter(c=>c.path==='/rest/v1/rpc/complete_public_registration').length,0)
    await f.page.getByLabel('I have read the Privacy Policy.').check();await f.page.getByRole('button',{name:'Complete registration',exact:true}).click();await f.page.waitForURL(origin+'/onboarding')
    assert.equal(f.calls.filter(c=>c.path==='/rest/v1/rpc/complete_public_registration').length,1);assert.equal(f.calls.filter(c=>c.path==='/auth/v1/signup').length,0);assert.ok(!f.calls.some(c=>/matching_start|set_dating_preference_consent|photo_apply/.test(c.path)));assert.deepEqual(f.errors,[])
   }finally{await f.close()}
  })
  await t.test('closed policy disables both Google and email registration',async()=>{
   const f=await fixture({closed:true});try{await f.page.goto(origin+'/signup');assert.equal(await f.page.getByRole('button',{name:'Continue with Google',exact:true}).isDisabled(),true);assert.equal(await f.page.getByRole('button',{name:'Create account',exact:true}).isDisabled(),true);assert.ok(!f.calls.some(c=>c.path.startsWith('/auth/')));assert.deepEqual(f.errors,[])}finally{await f.close()}
  })
  await t.test('OAuth cancellation/error never creates a profile or reflects provider details',async()=>{
   const f=await fixture({cancel:true});try{await f.page.goto(origin+'/login');await f.page.getByRole('button',{name:'Continue with Google',exact:true}).click();await f.page.getByRole('heading',{name:'Unable to continue'}).waitFor();assert.equal((await f.page.locator('body').textContent()).includes('SYNTHETIC_PRIVATE_PROVIDER_TEXT'),false);assert.ok(!f.calls.some(c=>c.path==='/rest/v1/profiles'||c.path.includes('complete_public_registration')));assert.deepEqual(f.errors,[])}finally{await f.close()}
  })
 }finally{await browser.close()}
})
