// Genuine UI actions; this factory has no auto-run; live use requires separate owner enrollment.
// No persistent profiles, trace/video/HAR, screenshots, token logs or credential files.
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {API,APP,groupById} from './manifest.mjs'
import {classifyAuthRequest} from './auth-requests.mjs'
export async function sessionIdentity(page){
 return page.evaluate(()=>{
  const sessions=Object.entries(localStorage).filter(([key])=>/^sb-.*-auth-token$/.test(key)).map(([,value])=>JSON.parse(value))
  if(sessions.length>1)throw Error('MULTIPLE_BROWSER_SESSIONS')
  const value=sessions[0];if(!value)return null
  if(!value.user?.id||!value.user?.email||typeof value.access_token!=='string'||typeof value.refresh_token!=='string')throw Error('BROWSER_SESSION_REJECTED')
  const claims=JSON.parse(atob(value.access_token.split('.')[1].replaceAll('-','+').replaceAll('_','/')))
  if(claims.sub!==value.user.id||claims.role!=='authenticated'||claims.aud!=='authenticated')throw Error('BROWSER_SESSION_REJECTED')
  return {id:value.user.id,email:value.user.email}
 })
}
export function assertSession(value,expected){
 if(expected===null)assert.equal(value,null,'UNEXPECTED_BROWSER_SESSION')
 else assert.deepEqual(value,{id:expected.id,email:expected.email},'BROWSER_IDENTITY_REJECTED')
}
export function assertPublicBrowserKey(value){
 assert.ok(typeof value==='string','FRONTEND_PUBLIC_KEY_REQUIRED')
 if(/^sb_publishable_[A-Za-z0-9_-]{16,256}$/.test(value))return
 const parts=value.split('.');assert.equal(parts.length,3,'FRONTEND_KEY_REJECTED')
 const claims=JSON.parse(Buffer.from(parts[1],'base64url'))
 assert.equal(claims.role,'anon','PRIVILEGED_FRONTEND_KEY_REJECTED')
}
export function validateIssuedSession(value,record){
 assert.ok(typeof value.access_token==='string'&&typeof value.refresh_token==='string','ISSUED_SESSION_REQUIRED')
 const parts=value.access_token.split('.');assert.equal(parts.length,3,'SESSION_FORMAT_REJECTED')
 const header=JSON.parse(Buffer.from(parts[0],'base64url')),claims=JSON.parse(Buffer.from(parts[1],'base64url'))
 assert.ok(['HS256','ES256','RS256'].includes(header.alg),'SESSION_ALGORITHM_REJECTED')
 assert.equal(claims.sub,record.id,'SESSION_SUBJECT_REJECTED');assert.equal(claims.role,'authenticated','SESSION_ROLE_REJECTED');assert.equal(claims.aud,'authenticated','SESSION_AUDIENCE_REJECTED')
 assert.equal(claims.iss,API+'/auth/v1','SESSION_ISSUER_REJECTED')
 assert.ok(Number.isFinite(claims.exp)&&claims.exp*1000>Date.now(),'STALE_SESSION_REJECTED')
 // This is a containment check, not signature validation. Auth verifies signatures.
 return value
}
const pagePaths=['/signup','/verify-email','/login','/auth/callback','/onboarding','/forgot-password','/reset-password']
export function allowedFrontend(value,method){
 const u=new URL(value)
 return u.origin===APP&&!u.username&&!u.password&&method==='GET'&&(pagePaths.includes(u.pathname)||/^\/(?:src\/|node_modules\/|@vite\/|@react-refresh$|assets\/)/.test(u.pathname)||u.pathname==='/vite.svg')
}
export function createAuthDriver({chromium,inbox,verifyRuntime,observeMail=async()=>{throw Error('MAIL_PROVENANCE_RECORDER_REQUIRED')},identity=sessionIdentity,report=()=>{}}){
 let browser,requests,active=null,stopped=false,shutdownConfirmed=false,networkFailed=false,inFlight=0
 const slots=new Map(),mailSeen=new Map()
 function fail(){networkFailed=true}
 async function close(){
  stopped=true
  await browser?.close();browser=null;shutdownConfirmed=true
 }
 async function open(slot,target){
  assert.ok(!stopped&&!slots.has(slot),'CONTEXT_REUSE_REJECTED')
  browser??=await chromium.launch({headless:true})
  const context=await browser.newContext({serviceWorkers:'block',acceptDownloads:false,permissions:[],reducedMotion:'reduce'})
  const record={context,page:null,email:target.email,id:null,password:'Lx1!'+randomBytes(24).toString('hex'),responses:[],issued:new Set(),refresh:new Set()}
  slots.set(slot,record)
  await context.routeWebSocket('**/*',socket=>socket.close())
  context.on('page',page=>{if(record.page&&page!==record.page){fail();void page.close()}})
  await context.route('**/*',async route=>{
   let permit,stage='origin',issuedSession
   inFlight++
   try{
    const req=route.request(),url=new URL(req.url()),method=req.method()
    assert.ok(!stopped&&!networkFailed,'AUTH_NETWORK_BLOCKED')
    if(url.origin===APP){assert.ok(allowedFrontend(url.href,method),'FRONTEND_TARGET_REJECTED');return await route.continue()}
    assert.equal(url.origin,API,'BROWSER_REMOTE_TARGET_REJECTED')
    if(!(method==='GET'&&url.pathname==='/auth/v1/verify'&&req.headers().apikey===undefined))assertPublicBrowserKey(req.headers().apikey)
    await verifyRuntime()
    let kind;stage='classification'
    const userRead=method==='GET'&&url.pathname==='/auth/v1/user'&&!url.search
    const profileRead=method==='GET'&&url.pathname==='/rest/v1/profiles'&&['onboarding_completed_at','first_name,gender,gender_custom,city,bio,onboarding_completed_at'].includes(url.searchParams.get('select'))&&url.searchParams.get('id')==='eq.'+record.id&&[...url.searchParams.keys()].sort().join(',')==='id,select'
    if(!userRead&&!profileRead){
     assert.ok(active?.record===record,'UNEXPECTED_BACKGROUND_AUTH_REQUEST')
     kind=classifyAuthRequest(method,url.href).kind
     if(kind==='verify')assert.equal(url.href,active.callback,'UNEXPECTED_CALLBACK_TARGET')
     const data=req.postDataJSON?.()??{}
     stage='payload'
     if(kind==='signup'){
      assert.deepEqual(Object.keys(data).sort(),['data','email','gotrue_meta_security','password','code_challenge','code_challenge_method'].sort(),'SIGNUP_PAYLOAD_REJECTED')
      assert.equal(data.code_challenge,null,'SIGNUP_FLOW_REJECTED');assert.equal(data.code_challenge_method,null,'SIGNUP_FLOW_REJECTED');assert.deepEqual(data.gotrue_meta_security,{},'CAPTCHA_OVERRIDE_REJECTED')
      assert.deepEqual(data.data,{birth_date:'1990-01-01',age_confirmed:true,terms_accepted:true,terms_version:'dev-0.1'},'SIGNUP_METADATA_REJECTED')
      assert.equal(data.password,record.password,'SIGNUP_CREDENTIAL_REJECTED')
     }
     if(kind==='password'){
      assert.deepEqual(Object.keys(data).sort(),['email','password','gotrue_meta_security'].sort(),'LOGIN_PAYLOAD_REJECTED');assert.deepEqual(data.gotrue_meta_security,{},'CAPTCHA_OVERRIDE_REJECTED')
      assert.equal(data.password,active.action==='invalid-login'?'IntentionallyWrong123!':record.password,'LOGIN_CREDENTIAL_REJECTED')
     }
     if(kind==='recover'){
      assert.deepEqual(Object.keys(data).sort(),['email','code_challenge','code_challenge_method','gotrue_meta_security'].sort(),'RECOVERY_PAYLOAD_REJECTED')
      assert.equal(data.code_challenge,null,'RECOVERY_FLOW_REJECTED');assert.equal(data.code_challenge_method,null,'RECOVERY_FLOW_REJECTED');assert.deepEqual(data.gotrue_meta_security,{},'CAPTCHA_OVERRIDE_REJECTED')
     }
     if(kind==='update'){
      assert.deepEqual(Object.keys(data).sort(),['password','code_challenge','code_challenge_method'].sort(),'AUTH_UPDATE_REJECTED')
      assert.equal(data.code_challenge,null,'UPDATE_FLOW_REJECTED');assert.equal(data.code_challenge_method,null,'UPDATE_FLOW_REJECTED')
      assert.equal(data.password,active.nextPassword,'UPDATE_CREDENTIAL_REJECTED')
     }
     if(kind==='logout'||kind==='verify')assert.deepEqual(data,{},'UNEXPECTED_AUTH_PAYLOAD')
     if(kind==='refresh')assert.deepEqual(Object.keys(data),['refresh_token'],'REFRESH_PAYLOAD_REJECTED')
     if(['update','logout'].includes(kind))assert.ok(record.issued.has(req.headers().authorization?.replace(/^Bearer /,'')),'UNISSUED_BROWSER_SESSION')
     else if(kind!=='verify'&&!(kind==='refresh'&&record.issued.has(req.headers().authorization?.replace(/^Bearer /,''))))assertPublicBrowserKey(req.headers().authorization?.replace(/^Bearer /,''))
     if(kind==='refresh')assert.ok(record.refresh.has(data.refresh_token),'UNISSUED_REFRESH_SESSION')
     stage='journal';permit=requests.intent(method,url.href,{...(['signup','password','recover'].includes(kind)?{email:data.email}:{}),...(record.id?{userId:record.id}:{})})
     requests.submitted(permit)
    }
    if(userRead||profileRead)assert.ok(record.issued.has(req.headers().authorization?.replace(/^Bearer /,'')),'UNISSUED_BROWSER_SESSION')
    stage='transport';const response=await route.fetch({maxRedirects:0,timeout:10000})
    stage='response'
    let body
    if((response.headers()['content-type']??'').includes('application/json'))body=await response.json()
    const user=body?.user??(body?.id&&body?.email?body:null)
    if(user){assert.equal(user.email,record.email,'AUTH_RESPONSE_EMAIL_REJECTED');if(record.id)assert.equal(user.id,record.id,'AUTH_RESPONSE_IDENTITY_REJECTED')}
    if(kind==='signup'&&response.ok()){
     assert.ok(user?.id&&!body?.access_token&&!body?.session,'UNCONFIRMED_SIGNUP_REQUIRED');record.id=user.id
    }
    if(userRead&&response.ok()){assert.ok(record.id,'UNENROLLED_SESSION_REJECTED');assert.equal(user?.id,record.id,'AUTH_RESPONSE_IDENTITY_REJECTED')}
    if(body?.access_token){validateIssuedSession(body,record);issuedSession=JSON.parse(Buffer.from(body.access_token.split('.')[1],'base64url')).session_id;assert.match(issuedSession,/^[a-f0-9-]{36}$/,'SESSION_IDENTITY_REQUIRED');record.issued.add(body.access_token);record.refresh.add(body.refresh_token)}
    if(response.status()>=300&&response.status()<400){
     stage='callback'
     assert.equal(kind,'verify','UNEXPECTED_REDIRECT')
     const redirect=new URL(response.headers().location)
     assert.equal(redirect.origin,APP,'CALLBACK_ORIGIN_REJECTED')
     assert.equal(redirect.pathname,active.action==='confirm-email'?'/auth/callback':'/reset-password','CALLBACK_PATH_REJECTED')
     assert.equal(redirect.search,'','CALLBACK_QUERY_REJECTED')
     const credentials=Object.fromEntries(new URLSearchParams(redirect.hash.slice(1)))
     validateIssuedSession(credentials,record);record.issued.add(credentials.access_token);record.refresh.add(credentials.refresh_token)
     issuedSession=JSON.parse(Buffer.from(credentials.access_token.split('.')[1],'base64url')).session_id;assert.match(issuedSession,/^[a-f0-9-]{36}$/,'SESSION_IDENTITY_REQUIRED')
    }
    if(permit)requests.acknowledged(permit,{status:response.status(),...(user?.id||issuedSession?{userId:user?.id??record.id}:{}),...(issuedSession?{sessionId:issuedSession}:{})})
    record.responses.push({kind:kind??'read',status:response.status()})
    stage='fulfill';await route.fulfill({response})
   }catch{
    fail();if(permit)try{requests.failed(permit)}catch{/* no raw browser errors */}
    try{report({stage,code:'AUTH_ROUTE_REJECTED'})}catch{/* diagnostics never enable dispatch */}
    await route.abort().catch(()=>{})
   }finally{inFlight--}
  })
  record.page=await context.newPage();record.page.setDefaultTimeout(10000)
  await record.page.goto(APP+'/signup');assertSession(await identity(record.page),null)
  return record
 }
 async function form(record,path,{password=record.password}={}){
  const {page}=record;await page.goto(APP+path);await page.getByLabel('Email',{exact:true}).fill(record.email)
  if(path!=='/forgot-password')await page.getByLabel('Password',{exact:true}).fill(password)
 }
 async function dispatch(frame,signal){
  assert.ok(requests&&!stopped&&!active,'AUTH_DRIVER_NOT_READY');assert.ok(!signal?.aborted,'AUTH_INTERRUPTED')
  const slot=frame.target.slot,record=slots.get(slot)??await open(slot,frame.target)
  assert.equal(record.email,frame.target.email,'AUTH_TARGET_REJECTED');if(frame.target.id)assert.equal(record.id,frame.target.id,'AUTH_TARGET_REJECTED')
  const {page}=record;active={record,action:frame.action};const from=record.responses.length
  try{
   if(frame.action==='signup'){
    await form(record,'/signup');await page.locator('#birthDate').fill('1990-01-01');await page.locator('#ageConfirmed').check();await page.locator('#termsAccepted').check()
    await page.getByRole('button',{name:'Create account',exact:true}).click();await page.getByRole('heading',{name:'Check your email',exact:true}).waitFor()
    assertSession(await identity(page),null);assert.ok(record.id,'SIGNUP_ACK_REQUIRED');assert.equal(networkFailed,false,'AUTH_NETWORK_REJECTED');return {userId:record.id}
   }
   if(['login','invalid-login','unconfirmed-login'].includes(frame.action)){
    assertSession(await identity(page),null);await form(record,'/login',{password:frame.action==='invalid-login'?'IntentionallyWrong123!':record.password})
    await page.getByRole('button',{name:'Log in',exact:true}).click()
    if(frame.action==='login'){await page.waitForURL(APP+'/onboarding');assertSession(await identity(page),record)}
    else{await page.locator('.auth-error[role="alert"]').waitFor();assertSession(await identity(page),null)}
   }else if(['confirm-email','recover'].includes(frame.action)){
    if(frame.action==='recover'){
     assertSession(await identity(page),null);await form(record,'/forgot-password');await page.getByRole('button',{name:'Send reset link',exact:true}).click();await page.getByRole('heading',{name:'Check your email',exact:true}).waitFor()
    }
    const seen=mailSeen.get(slot)??[],message=await inbox.confirmation({email:record.email,startedAt:frame.startedAt,seen,type:frame.action==='confirm-email'?'signup':'recovery',signal})
    await observeMail({...message.evidence,ownerId:record.id});mailSeen.set(slot,[...seen,message.evidence.messageId??message.evidence.id])
    active.callback=message.url;await page.goto(message.url)
    if(frame.action==='confirm-email'){await page.waitForURL(APP+'/onboarding');assertSession(await identity(page),record)}
    else{await page.getByRole('heading',{name:'Choose a new password',exact:true}).waitFor();assertSession(await identity(page),record)}
   }else if(frame.action==='logout'){
    assertSession(await identity(page),record);await page.getByRole('button',{name:'Log out',exact:true}).click();await page.waitForURL(APP+'/login');assertSession(await identity(page),null)
   }else if(frame.action==='reload'){
    assertSession(await identity(page),record);await page.reload();await page.waitForURL(APP+'/onboarding');await page.getByRole('button',{name:'Log out',exact:true}).waitFor();assertSession(await identity(page),record)
   }else if(frame.action==='reset-password'){
    const next='Lx2!'+randomBytes(24).toString('hex');active.nextPassword=next;await page.getByLabel('New password',{exact:true}).fill(next);await page.getByRole('button',{name:'Update password',exact:true}).click();await page.getByRole('heading',{name:'Password updated',exact:true}).waitFor();assertSession(await identity(page),null);record.password=next
   }else if(frame.action==='recovery-reload'){
    await page.reload();await page.getByRole('heading',{name:'Reset link unavailable',exact:true}).waitFor();assertSession(await identity(page),record)
   }else throw Error('AUTH_ACTION_REJECTED')
   assert.equal(networkFailed,false,'AUTH_NETWORK_REJECTED')
   const responses=record.responses.slice(from)
   if(frame.action==='invalid-login')assert.ok(responses.some(r=>r.kind==='password'&&r.status>=400),'INVALID_LOGIN_NOT_REJECTED')
   if(frame.action==='unconfirmed-login')assert.ok(responses.some(r=>r.kind==='password'&&r.status>=400),'UNCONFIRMED_LOGIN_NOT_REJECTED')
  }finally{active=null}
 }
 return Object.freeze({
  requiresSeparateCleanup:true,
  attach(value){assert.ok(!requests,'DRIVER_ALREADY_ATTACHED');requests=value.requests},
  networkState(){requests?.assertQuiet();return {closed:shutdownConfirmed,inFlight,failed:networkFailed,active:active!==null}},
  dispatch,
  async run(ctx,signal){
   // UI-only validation precedes any registration request, in its own fresh context.
   const record=await open(0,ctx.plan[0]),{page}=record
   await page.getByRole('button',{name:'Create account',exact:true}).click();assert.equal(record.responses.length,0,'VALIDATION_SUBMITTED_AUTH')
   await page.getByLabel('Email',{exact:true}).fill(record.email);await page.getByLabel('Password',{exact:true}).fill(record.password)
   await page.locator('#birthDate').fill(new Date(Date.now()-16*365.25*86400000).toISOString().slice(0,10));await page.locator('#ageConfirmed').check();await page.locator('#termsAccepted').check()
   await page.getByRole('button',{name:'Create account',exact:true}).click();await page.locator('#birthDate-error').waitFor()
   await page.locator('#birthDate').fill('1990-01-01');await page.locator('#termsAccepted').uncheck();await page.getByRole('button',{name:'Create account',exact:true}).click();await page.locator('#termsAccepted-error').waitFor()
   await page.locator('#termsAccepted').check();await page.locator('#ageConfirmed').uncheck();await page.getByRole('button',{name:'Create account',exact:true}).click();await page.locator('#ageConfirmed-error').waitFor()
   assert.equal(record.responses.length,0,'VALIDATION_SUBMITTED_AUTH')
   for(let slot=0;slot<2;slot++){
    const account=await ctx.operation('signup',slot)
    await ctx.operation('unconfirmed-login',account);await ctx.operation('confirm-email',account);await ctx.operation('reload',account);await ctx.operation('logout',account)
    await ctx.operation('invalid-login',account);await ctx.operation('login',account);await ctx.operation('logout',account)
   }
   await page.goto(APP+'/reset-password');await page.getByRole('heading',{name:'Reset link unavailable',exact:true}).waitFor()
   await ctx.operation('recover',ctx.account(1));await ctx.operation('recovery-reload',ctx.account(1));await ctx.operation('logout',ctx.account(1))
   await ctx.operation('recover',ctx.account(0));await ctx.operation('reset-password',ctx.account(0));await ctx.operation('login',ctx.account(0));await ctx.operation('logout',ctx.account(0))
   assert.ok(!signal?.aborted&&!networkFailed,'AUTH_DRIVER_INTERRUPTED')
   return {checks:groupById('auth').cases.map(id=>({id,status:'passed'}))}
  },
  async cleanup(){throw Error('SEPARATE_OWNER_CLEANUP_REQUIRED')},
  close,
 })
}
