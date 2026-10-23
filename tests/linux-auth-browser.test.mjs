// Real pinned Chromium + real application UI; every Supabase/mail response is fake.
// API route.fetch is replaced BEFORE a context is returned to the driver.
import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createServer} from 'vite'
import {APP,API,groupById} from '../scripts/linux-acceptance/manifest.mjs'
import {createAuthDriver} from '../scripts/linux-acceptance/auth-driver.mjs'
import {createRequestJournal} from '../scripts/linux-acceptance/auth-requests.mjs'
async function harness(){
 const {chromium}=await import('playwright')
 const server=await createServer({envDir:false,define:{'import.meta.env.VITE_SUPABASE_URL':JSON.stringify(API),'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY':JSON.stringify('sb_publishable_beyuno_offline_preview')},server:{host:'127.0.0.1',port:0,strictPort:true,hmr:false},logLevel:'silent'})
 await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port
 const runId=randomUUID(),startedAt=new Date().toISOString(),users=new Map(),links=new Map(),events=[],contexts=[],safeRequests=[],mail=[],pending=[],diagnostics=[]
 let browser,uncertain=false,wrongCallback=false
 const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url')
 function user(record){return {id:record.id,email:record.email,aud:'authenticated',role:'authenticated',created_at:startedAt,email_confirmed_at:record.confirmed?startedAt:null,user_metadata:{},app_metadata:{provider:'email'},identities:[]}}
 function session(record){return {access_token:encode({alg:'HS256'})+'.'+encode({sub:record.id,session_id:randomUUID(),email:record.email,aud:'authenticated',role:'authenticated',iss:API+'/auth/v1',exp:Math.floor(Date.now()/1000)+3600})+'.offline_signature',refresh_token:'offline-refresh-'+record.id,token_type:'bearer',expires_in:3600,user:user(record)}}
 async function fakeAuth(request){
  const url=new URL(request.url()),method=request.method(),data=request.postDataJSON()??{}
  safeRequests.push({method,path:url.pathname})
  let status=200,body={},headers={'content-type':'application/json','access-control-allow-origin':APP}
  const subject=()=>{const raw=request.headers().authorization?.slice(7);const claims=JSON.parse(Buffer.from(raw.split('.')[1],'base64url'));return [...users.values()].find(u=>u.id===claims.sub)}
  if(url.pathname==='/auth/v1/signup'){
   const record={id:randomUUID(),email:data.email,password:data.password,confirmed:false};assert.ok(!users.has(data.email));users.set(data.email,record);body=user(record)
  }else if(url.pathname==='/auth/v1/token'){
   const record=users.get(data.email)
   if(!record||record.password!==data.password){status=400;body={code:400,error_code:'invalid_credentials',msg:'Invalid login credentials'}}
   else if(!record.confirmed){status=400;body={code:400,error_code:'email_not_confirmed',msg:'Email not confirmed'}}
   else body=session(record)
  }else if(url.pathname==='/auth/v1/verify'){
   const record=links.get(url.searchParams.get('token'));assert.ok(record)
   record.confirmed=true;const issued=session(record),fragment=new URLSearchParams({...issued,user:undefined,type:url.searchParams.get('type')})
   fragment.delete('user');headers.location=(wrongCallback?'https://remote.invalid':APP)+(url.searchParams.get('type')==='signup'?'/auth/callback':'/reset-password')+'#'+fragment
   status=303;body=null
  }else if(url.pathname==='/auth/v1/user'){
   const record=subject();assert.ok(record)
   if(method==='PUT')record.password=data.password
   body=user(record)
  }else if(url.pathname==='/auth/v1/recover'||url.pathname==='/auth/v1/logout')body={}
  else if(url.pathname==='/rest/v1/profiles')body={first_name:null,gender:null,gender_custom:null,city:null,bio:null,onboarding_completed_at:null}
  else assert.fail('offline fixture endpoint not declared')
  return {status:()=>status,headers:()=>headers,json:async()=>body,ok:()=>status>=200&&status<300,_fake:{status,headers,body:body===null?'':JSON.stringify(body)}}
 }
 const facade={async launch(options){
  // Defense in depth: unhandled Chromium traffic has no working network route.
  // Node's frontend bridge below reads only this test's own ephemeral Vite.
  browser=await chromium.launch({...options,proxy:{server:'http://127.0.0.1:1',bypass:'<-loopback>'}})
  return {close:()=>browser.close(),async newContext(options){
   assert.equal(options.storageState,undefined);const context=await browser.newContext(options);contexts.push(context)
   return {on:(...a)=>context.on(...a),newPage:()=>context.newPage(),routeWebSocket:(...a)=>context.routeWebSocket(...a),async route(pattern,handler){
    await context.route(pattern,route=>handler({request:()=>route.request(),abort:()=>route.abort(),
     async continue(){
      // Frontend reads only from this test's ephemeral Vite; no fixed-port listener.
      const req=route.request(),url=new URL(req.url());assert.equal(url.origin,APP);assert.equal(req.method(),'GET')
      const res=await fetch(origin+url.pathname+url.search,{redirect:'error'})
      return route.fulfill({status:res.status,headers:{'content-type':res.headers.get('content-type')??'text/plain'},body:Buffer.from(await res.arrayBuffer())})
     },fetch:()=>fakeAuth(route.request()),fulfill:({response})=>{
      // Chromium does not re-intercept every hop of an HTTP redirect. Create a
      // synthetic navigation so the fixed frontend URL stays inside our bridge.
      const value=response._fake
      return value.status===303?route.fulfill({status:200,contentType:'text/html',body:'<script>location.replace('+JSON.stringify(value.headers.location)+')</script>'}):route.fulfill(value)
     },
    }))
   }}
  }}
 }}
 const requests=createRequestJournal({append:(status,kind,data)=>events.push({status,kind,data}),assertHeld:()=>{},markUncertain:()=>{uncertain=true}})
 const inbox={async confirmation({email,type,startedAt:time}){
  assert.equal(time,startedAt)
  const code=randomUUID().replaceAll('-','');links.set(code,users.get(email))
  const url=API+'/auth/v1/verify?token='+code+'&type='+type+'&redirect_to='+encodeURIComponent(APP+(type==='signup'?'/auth/callback':'/reset-password'))
  return {url,evidence:{kind:'mail-message',id:'offline-'+mail.length,recipient:email,createdAt:startedAt}}
 }}
 const driver=createAuthDriver({chromium:facade,inbox,verifyRuntime:async()=>{},observeMail:async e=>mail.push(e),report:e=>diagnostics.push(e)})
 driver.attach({requests})
 const plan=Array.from({length:2},(_,slot)=>({slot,email:`lxe2e.${runId}.${slot}@linux-fresh.invalid`})),accounts=new Map()
 async function operation(action,target){
  const registration=action==='signup',frame={action,requestId:randomUUID(),runId,startedAt,target:registration?plan[target]:target}
  requests.begin(frame)
  try{const result=await driver.dispatch(frame,new AbortController().signal);requests.end();if(registration){const a={...plan[target],id:result.userId};accounts.set(target,a);return a}}
  catch(error){pending.push(frame.requestId);throw Error('OFFLINE_DRIVER_FAILED '+JSON.stringify({cause:{name:error.name,code:error.code,operator:error.operator,network:error.message?.match(/net::ERR_[A-Z_]+/)?.[0],navigationInterrupted:error.message?.includes('interrupted by another navigation'),at:error.stack?.split('\n').filter(l=>/^\s+at /.test(l)&&l.includes('/auth-driver.mjs:'))},diagnostics,safeRequests,events:events.map(e=>e.kind)}))}
 }
 return {driver,requests,events,contexts,users,safeRequests,mail,pending,uncertain:()=>uncertain,setWrongCallback:()=>{wrongCallback=true},
  ctx:{plan,operation,account:slot=>accounts.get(slot)},async close(){await driver.close();await browser?.close();await server.close()}}
}
test('offline genuine driver exercises application Auth UI, two isolated contexts, rejection, reload and recovery boundaries',{skip:process.env.RUN_LINUX_AUTH_BROWSER!=='1',timeout:90000},async()=>{
 const h=await harness()
 try{
  const result=await h.driver.run(h.ctx,new AbortController().signal)
  assert.deepEqual(result.checks,groupById('auth').cases.map(id=>({id,status:'passed'})))
  assert.equal(h.users.size,2);assert.equal(h.contexts.length,2);assert.notEqual(h.contexts[0],h.contexts[1]);assert.equal(h.uncertain(),false)
  assert.equal(h.pending.length,0);assert.equal(h.mail.length,4)
  assert.ok(h.safeRequests.every(r=>r.path.startsWith('/auth/v1/')||r.path==='/rest/v1/profiles'))
  assert.ok(h.events.some(e=>e.kind==='request-acknowledged'&&e.data.status===400))
  await h.driver.close();h.requests.assertQuiet()
 }finally{await h.close()}
})
test('offline driver refuses a confirmation redirect to a remote callback before navigation',{skip:process.env.RUN_LINUX_AUTH_BROWSER!=='1',timeout:30000},async()=>{
 const h=await harness()
 try{
  const account=await h.ctx.operation('signup',0);h.setWrongCallback()
  await assert.rejects(h.ctx.operation('confirm-email',account));assert.equal(h.uncertain(),true)
  assert.equal(h.pending.length,1);assert.ok(h.events.some(e=>e.kind==='request-submitted'))
  assert.throws(()=>h.requests.assertQuiet())
 }finally{await h.close()}
})
test('offline driver rejects another synthetic context session before a logout can commit',{skip:process.env.RUN_LINUX_AUTH_BROWSER!=='1',timeout:30000},async()=>{
 const h=await harness()
 try{
  const a=await h.ctx.operation('signup',0);await h.ctx.operation('confirm-email',a)
  const b=await h.ctx.operation('signup',1);await h.ctx.operation('confirm-email',b)
  const pageA=h.contexts[0].pages()[0],pageB=h.contexts[1].pages()[0]
  const state=await pageB.evaluate(()=>Object.entries(localStorage).find(([key])=>/^sb-.*-auth-token$/.test(key)))
  await pageA.evaluate(([key,value])=>localStorage.setItem(key,value),state)
  const before=h.safeRequests.filter(r=>r.method==='POST').length
  await assert.rejects(h.ctx.operation('logout',a));assert.equal(h.safeRequests.filter(r=>r.method==='POST').length,before)
  assert.throws(()=>h.requests.assertQuiet());assert.equal(h.pending.length,1)
 }finally{await h.close()}
})
