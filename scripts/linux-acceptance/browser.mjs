// No persistent browser profiles, storageState import, arbitrary credentials or shared contexts.
import assert from 'node:assert/strict'
import {API,APP} from './manifest.mjs'
export function createBrowserBroker({browser,resolveAccount,beforeRequest,afterResponse,markUncertain,verifyIdentity}){
 const sessions=new WeakMap(),contexts=new Set(),assigned=new WeakSet()
 let blocked=false
 async function open(account){
  const identity=resolveAccount(account);assert.ok(['account','registration'].includes(identity.kind),'SCOPED_ACCOUNT_REQUIRED')
  assert.ok(!assigned.has(account),'SESSION_REUSE_REJECTED')
  const context=await browser.newContext({serviceWorkers:'block',acceptDownloads:false})
  assert.ok(!contexts.has(context),'CONTEXT_REUSE_REJECTED');contexts.add(context);assigned.add(account)
  const entry={account,identity,context}
  try{
   await context.route('**/*',async route=>{
    try{
     const request=route.request(),url=new URL(request.url())
     assert.ok(!blocked&&[APP,API].includes(url.origin)&&!url.username&&!url.password,'BROWSER_TARGET_REJECTED')
     if(url.origin===API)await beforeRequest({account:entry.account,method:request.method(),path:url.pathname})
     await route.continue()
    }catch{blocked=true;markUncertain('BROWSER_REQUEST_UNCONFIRMED');await route.abort()}
   })
   // Every API response must be reconciled by the trusted adapter; no raw bodies are journaled.
   context.on('response',response=>{void Promise.resolve().then(()=>{
    if(new URL(response.url()).origin===API)return afterResponse({account:entry.account,response})
   }).catch(()=>{blocked=true;markUncertain('BROWSER_RESPONSE_UNCONFIRMED')})})
   await context.routeWebSocket('**/*',socket=>{blocked=true;markUncertain('WEBSOCKET_REJECTED');socket.close()})
   const page=await context.newPage(),session=Object.freeze({})
   entry.page=page;sessions.set(session,entry);return session
  }catch{await context.close();contexts.delete(context);throw Error('BROWSER_SETUP_REJECTED')}
 }
 return {
  open,
  bind(session,registration,account){
   const entry=sessions.get(session),owned=resolveAccount(account)
   assert.ok(entry&&entry.account===registration&&entry.identity.kind==='registration'&&owned.kind==='account'&&owned.email===entry.identity.email&&owned.slot===entry.identity.slot,'SESSION_BINDING_REJECTED')
   entry.account=account;entry.identity=owned
  },
  async use(session,account,action,{before='authenticated',after='authenticated'}={}){
   const entry=sessions.get(session)
   assert.ok(!blocked&&entry&&entry.account===account,'SESSION_IDENTITY_REJECTED')
   assert.ok(['anonymous','authenticated'].includes(before)&&['anonymous','authenticated'].includes(after),'SESSION_STATE_REJECTED')
   if(entry.identity.kind==='registration')assert.ok(before==='anonymous'&&after==='anonymous','REGISTRATION_SESSION_REJECTED')
   assert.equal((await verifyIdentity(entry.context)),before==='anonymous'?null:entry.identity.id,'SESSION_IDENTITY_REJECTED')
   const result=await action(entry.page)
   assert.equal((await verifyIdentity(entry.context)),after==='anonymous'?null:entry.identity.id,'SESSION_IDENTITY_REJECTED')
   return result
  },
  async close(){blocked=true;const results=await Promise.allSettled([...contexts].map(c=>c.close()));contexts.clear();assert.ok(results.every(r=>r.status==='fulfilled'),'BROWSER_CLEANUP_UNCONFIRMED')},
 }
}
