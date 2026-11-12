import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import {chromium} from 'playwright'

test('installation UX uses native browser events, accessible existing Sheet and safe dismissal',{timeout:60000},async t=>{
 const server=await createServer({configFile:false,envDir:false,appType:'custom',plugins:[react(),tailwindcss()],logLevel:'silent',server:{host:'127.0.0.1',port:0,hmr:false}})
 const html='<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/tests/fixtures/pwa-install.tsx"></script></body></html>'
 server.middlewares.use((req,res,next)=>{if(!['/','/login','/app/today'].includes(req.url))return next();void server.transformIndexHtml(req.url,html).then(body=>{res.setHeader('Content-Type','text/html');res.end(body)},next)})
 let browser
 try{
  await server.listen();browser=await chromium.launch({headless:true})
  const origin='http://127.0.0.1:'+server.httpServer.address().port,errors=[],remote=[]
  async function pageFor({apple=false,installed=false,path='/'}={}){
   const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',...(apple?{userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'}:{})})
   await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():(remote.push(r.request().url()),r.abort()))
   if(installed)await context.addInitScript(()=>Object.defineProperty(navigator,'standalone',{value:true}))
   const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.clock.install();await page.goto(origin+path);await page.getByRole('heading',{name:'Install preview'}).waitFor();return {page,context}
  }
  async function ready(page,outcome='dismissed'){
   await page.evaluate(outcome=>{const event=new Event('beforeinstallprompt',{cancelable:true});event.prompt=async()=>{window.promptCalls=(window.promptCalls??0)+1};event.userChoice=Promise.resolve({outcome});window.dispatchEvent(event)},outcome)
  }
  await t.test('native install remains a user gesture; dismissal survives reload while action stays available',async()=>{
   const {page,context}=await pageFor();await ready(page);await page.clock.fastForward(9000)
   const dialog=page.getByRole('dialog',{name:'Install Beyuno'});await dialog.waitFor();assert.equal(await page.evaluate(()=>window.promptCalls??0),0)
   await page.keyboard.press('Escape');assert.equal(await dialog.isVisible(),false)
   await page.reload();await ready(page);await page.clock.fastForward(9000);assert.equal(await dialog.isVisible(),false)
   await page.getByRole('button',{name:'Install Beyuno',exact:true}).click();assert.equal(await page.evaluate(()=>window.promptCalls),1)
   await ready(page,'accepted');await page.getByRole('button',{name:'Install Beyuno',exact:true}).click();await page.evaluate(()=>window.dispatchEvent(new Event('appinstalled')))
   await page.getByRole('button',{name:'Install Beyuno',exact:true}).waitFor({state:'hidden'});await context.close()
  })
  await t.test('iPhone instructions, keyboard dismissal, responsiveness and persistent manual reopening',async()=>{
   const {page,context}=await pageFor({apple:true});await page.clock.fastForward(9000)
   const dialog=page.getByRole('dialog',{name:'Install Beyuno'});await dialog.waitFor();assert.match(await dialog.innerText(),/Safari.*Share.*Add to Home Screen/s)
   await page.getByRole('button',{name:'Not now'}).click();await page.getByRole('button',{name:'Install Beyuno',exact:true}).click();await dialog.waitFor()
   for(const width of [320,390,1280]){await page.setViewportSize({width,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)}
   await page.keyboard.press('Escape');assert.equal(await dialog.isVisible(),false);await context.close()
  })
  await t.test('standalone app hides every installation control',async()=>{
   const {page,context}=await pageFor({installed:true});await ready(page);await page.clock.fastForward(9000);assert.equal(await page.getByRole('button',{name:'Install Beyuno',exact:true}).count(),0);await context.close()
  })
  await t.test('signup/auth style routes and focused forms never receive an automatic popup',async()=>{
   const {page,context}=await pageFor({apple:true,path:'/login'});await ready(page);await page.clock.fastForward(9000);assert.equal(await page.getByRole('dialog').isVisible(),false);await context.close()
   const f=await pageFor({apple:true});await f.page.getByLabel('Email').focus();await f.page.clock.fastForward(9000);assert.equal(await f.page.getByRole('dialog').isVisible(),false);await f.context.close()
  })
  assert.deepEqual(errors,[]);assert.deepEqual(remote,[])
 }finally{await browser?.close();await server.close()}
})
