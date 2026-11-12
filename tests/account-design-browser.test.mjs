// Explicitly opted-in fake-only previews; no live account or provider operations.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

test('Phase 6 Settings, device state, Privacy, Safety and exceptional pages', {skip:process.env.RUN_ACCOUNT_DESIGN_BROWSER!=='1',timeout:120000}, async t=>{
 const {chromium}=await import('playwright'),fake=resolve('tests/fixtures/account-design-services.ts')
 const server=await createServer({configFile:false,envDir:false,appType:'custom',plugins:[react(),tailwindcss()],logLevel:'silent',resolve:{alias:[
  {find:/^(?:\.\.\/)+lib\/supabase$/,replacement:fake},
  {find:/^(?:\.\/|\.\.\/privacy\/)(?:privacy-service|privacy-receipt)$/,replacement:fake},
  {find:'./notification-service',replacement:fake},{find:'./device',replacement:fake},
  {find:'./participation-settings',replacement:fake},{find:'../safety/safety-service',replacement:fake},
 ]},server:{host:'127.0.0.1',port:0,strictPort:true,hmr:false,proxy:{}}})
 const template='<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Offline account preview</title></head><body><div id="root"></div><script type="module" src="/tests/fixtures/account-design.tsx"></script></body></html>'
 server.middlewares.use((req,res,next)=>{if(!/^\/(?:app\/|account-|offer|terms|privacy|missing|error-preview|login|reset-password)/.test(req.url))return next();void server.transformIndexHtml(req.url,template).then(html=>{res.setHeader('Content-Type','text/html');res.end(html)},next)})
 let browser
 try{
  await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port
  browser=await chromium.launch({headless:true})
  const context=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce',serviceWorkers:'block',acceptDownloads:true})
  const remote=[],errors=[]
  await context.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin!==origin||/^\/(auth|api|rest|storage)\//.test(url.pathname)){remote.push(url.pathname);return route.abort()}return route.continue()})
  await context.addInitScript(()=>{
   const params=new URLSearchParams(location.search)
   if(params.get('platform')==='iphone'){Object.defineProperty(navigator,'userAgent',{value:'iPhone'});Object.defineProperty(navigator,'platform',{value:'iPhone'})}
   let permission=params.get('permission')??'default';window.permissionRequests=0
   Object.defineProperty(window,'Notification',{configurable:true,value:class {static get permission(){return permission}static async requestPermission(){window.permissionRequests++;permission=params.get('permissionResult')??'granted';return permission}}})
  })
  const page=await context.newPage();page.setDefaultTimeout(8000);page.on('pageerror',e=>errors.push(e.message))
  const go=path=>page.goto(origin+path)
  const screenshot=async name=>{if(!process.env.DESIGN_PHASE6_SCREENSHOTS)return;await page.evaluate(()=>document.fonts.ready);await mkdir(process.env.DESIGN_PHASE6_SCREENSHOTS,{recursive:true});await page.screenshot({path:resolve(process.env.DESIGN_PHASE6_SCREENSHOTS,name+'.png'),fullPage:true})}
  const noOverflow=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  await t.test('Settings groups real destinations and keeps existing logout; secondary page has no primary tabs',async()=>{
   await go('/app/settings');await page.getByRole('switch',{name:'Web Push notifications'}).waitFor()
   for(const name of ['Notifications','Account & security','Privacy & safety','Help','Legal'])assert.equal(await page.getByRole('heading',{name,exact:true}).count(),1)
   assert.equal(await page.getByRole('button',{name:'Log out',exact:true}).count(),1)
   assert.equal(await page.getByRole('link',{name:'Back to Profile',exact:true}).count(),1)
   assert.equal(await page.getByRole('navigation',{name:'Main navigation'}).count(),0)
   assert.equal(await page.getByRole('link',{name:/Your data & account deletion/}).getAttribute('href'),'/account-privacy')
   await noOverflow();await screenshot('settings-mobile')
   await page.setViewportSize({width:1280,height:900});await noOverflow();await screenshot('settings-desktop')
   await page.setViewportSize({width:390,height:844})
   assert.equal(await page.evaluate(()=>window.permissionRequests),0)
  })
  await t.test('global toggle is explicit, current-device registration is separate, and turning off stays global',async()=>{
   await go('/app/settings');const toggle=page.getByRole('switch',{name:'Web Push notifications'});await toggle.waitFor();assert.equal(await toggle.isChecked(),false)
   await page.getByText('No local subscription',{exact:true}).waitFor();await page.evaluate(()=>{window.accountDesign.holdNextRead();window.dispatchEvent(new Event('focus'))});await page.waitForFunction(()=>window.accountDesign.readWaiting());await toggle.check();await page.getByText('Local subscription matches this account and session',{exact:true}).waitFor()
   await page.evaluate(()=>window.accountDesign.releaseRead());assert.equal(await toggle.isChecked(),true);assert.equal(await page.evaluate(()=>window.permissionRequests),1)
   await toggle.focus();await page.keyboard.press('Tab');await page.keyboard.press('Shift+Tab');assert.equal(await toggle.evaluate(el=>el===document.activeElement),true);assert.equal(await toggle.evaluate(el=>getComputedStyle(el).outlineStyle),'solid');await page.keyboard.press('Space');await page.getByText('Off',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.accountDesign.enabled),false)
   assert.equal(await page.evaluate(()=>window.permissionRequests),1)
   await go('/app/settings?notifications=enabled&permission=granted&device=other_session')
   await page.getByText('Not verified for this account and session',{exact:true}).waitFor();await page.getByRole('button',{name:'Enable on this device',exact:true}).click()
   await page.getByText('Local subscription matches this account and session',{exact:true}).waitFor()
   assert.equal(await page.locator('[data-endpoint],[data-user-id]').count(),0)
  })
  await t.test('denied, unsupported, iPhone Home Screen, unavailable and loading states do not prompt or claim subscription success',async()=>{
   for(const [query,text] of [['permission=denied','Blocked in browser settings'],['platform=unsupported','This browser cannot enable push here. You can keep using Beyuno normally.'],['platform=iphone','On iPhone or iPad, add Beyuno to the Home Screen using Safari, then open the installed app to enable notifications.'],['notifications=unavailable','Notifications are not available in this environment yet.'],['notifications=loading','Checking notification settings…'],['notifications=error','We couldn’t confirm notification settings. Check again before making another change. Beyuno still works without notifications.']]){
    await go('/app/settings?'+query);await page.getByText(text,{exact:true}).waitFor();await noOverflow();assert.equal(await page.evaluate(()=>window.permissionRequests),0)
    if(!query.includes('loading')&&!query.includes('error'))assert.equal(await page.getByRole('switch',{name:'Web Push notifications'}).isDisabled(),true)
   }
   await go('/app/settings?notifications=enabled&device=unavailable&permission=granted');await page.getByText('Could not verify on this device',{exact:true}).waitFor();assert.equal(await page.getByRole('switch',{name:'Web Push notifications'}).isChecked(),true)
   await screenshot('notifications-unconfirmed-mobile')
  })
  await t.test('optional offer respects dismissal and never requests permission automatically',async()=>{
   await go('/offer');await page.getByRole('button',{name:'Not now',exact:true}).click();await page.getByRole('region',{name:'Notifications'}).waitFor({state:'hidden'})
   assert.equal(await page.evaluate(()=>window.accountDesign.dismissed),true);assert.equal(await page.evaluate(()=>window.permissionRequests),0)
   await go('/offer?permissionResult=denied');await page.getByRole('switch',{name:'Web Push notifications'}).click();await page.getByRole('region',{name:'Notifications'}).waitFor({state:'hidden'})
   assert.equal(await page.evaluate(()=>window.accountDesign.dismissed),true);assert.equal(await page.evaluate(()=>window.accountDesign.enabled),false);assert.equal(await page.evaluate(()=>window.permissionRequests),1)
  })
  await t.test('Privacy and Safety retain exceptional access without onboarding; anonymous, loading, error and recovery remain protected',async()=>{
   for(const path of ['/account-privacy','/app/safety']){
    await go(path+'?auth=incomplete');await page.getByRole('heading',{name:path==='/account-privacy'?'Account privacy':'Safety and support',exact:true}).waitFor()
    await go(path+'?auth=anonymous');await page.getByRole('heading',{name:'Login destination'}).waitFor()
    await go(path+'?auth=loading');await page.getByText(path==='/account-privacy'?'Checking your session…':'Checking your session…',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Request account deletion'}).count(),0)
    await go(path+'?auth=error');await page.getByRole('alert').waitFor();assert.equal(await page.getByRole('button',{name:'Request account deletion'}).count(),0)
    await go(path+'?auth=recovery');await page.getByRole('heading',{name:'Recovery destination'}).waitFor()
   }
  })
  await t.test('export and deliberate deletion retain their actual controls; failed deletion never claims success',async()=>{
   await go('/account-privacy?deletion=error');const remove=page.getByRole('button',{name:'Request account deletion',exact:true});await remove.waitFor();assert.equal(await remove.isDisabled(),true)
   const download=page.waitForEvent('download');await page.getByRole('button',{name:'Download my personal data',exact:true}).click();assert.equal((await download).suggestedFilename(),'beyuno-personal-data.json')
   await page.getByLabel('Current password',{exact:true}).fill('offline-disposable-password');await page.getByLabel('Type DELETE',{exact:true}).fill('delete');await page.getByRole('checkbox').check();assert.equal(await remove.isDisabled(),true)
   await page.getByLabel('Type DELETE',{exact:true}).fill('DELETE');assert.equal(await remove.isEnabled(),true);await remove.click();await page.getByRole('alert').waitFor()
   assert.equal(await page.getByLabel('Current password',{exact:true}).inputValue(),'');assert.deepEqual(await page.evaluate(()=>window.accountDesign.calls.filter(c=>['receipt','delete'].includes(c))),['receipt','delete'])
   await noOverflow();await screenshot('privacy-mobile')
   await go('/account-deletion');await page.getByRole('button',{name:'Check status',exact:true}).click();await page.getByText('Operational erasure verified. Historical data retention review is still pending. Full erasure is not complete.',{exact:true}).waitFor();await screenshot('deletion-retention-mobile')
  })
  await t.test('Report and Block remain separate; restricted members can appeal',async()=>{
   await go('/app/safety?conversation=00000000-0000-4000-8000-000000000001')
   await page.getByLabel('Report reason',{exact:true}).selectOption('privacy');await page.getByRole('button',{name:'Send report',exact:true}).click();await page.getByText('Your report has been received for human review. You can also choose to Block.',{exact:true}).waitFor()
   assert.equal(await page.evaluate(()=>window.accountDesign.blocked),false);assert.equal(await page.getByRole('button',{name:'Confirm Block',exact:true}).isDisabled(),true)
   await page.getByRole('checkbox',{name:'I want to Block this person.',exact:true}).check();await page.getByRole('button',{name:'Confirm Block',exact:true}).click();await page.getByText('This person is blocked. The conversation is closed.',{exact:true}).waitFor()
   await noOverflow();await screenshot('safety-mobile')
   await go('/app/safety?restricted=1');await page.getByText(/Your account currently has a community safety restriction/).waitFor();await page.getByLabel('Your appeal',{exact:true}).fill('Please review this fictional restriction.');await page.getByRole('button',{name:'Send appeal',exact:true}).click();await page.getByText(/Your ordinary appeal has been submitted/).waitFor()
  })
  await t.test('secondary account pages fit narrow screens and Privacy uses the shared desktop width',async()=>{
   for(const [width,height] of [[320,568],[390,844],[1440,900]]){
    await page.setViewportSize({width,height})
    for(const path of ['/app/settings','/account-privacy','/app/safety']){
     await go(path);await page.locator('h1').waitFor()
     assert.equal(await page.getByRole('link',{name:path==='/account-privacy'?'Back to Profile':'Back to Profile',exact:true}).count(),1)
     for(const size of ['16px','32px']){
      await page.evaluate(size=>{document.documentElement.style.fontSize=size},size);await noOverflow()
     }
     await page.evaluate(()=>{document.documentElement.style.fontSize='16px'})
     if(path==='/account-privacy'&&width===1440){
      const box=await page.locator('.auth-container').boundingBox();assert.equal(box.width,704)
      await screenshot('privacy-desktop')
     }
     if(path==='/app/safety')await page.getByText('There are no safety notices to show on this page.',{exact:true}).waitFor()
    }
   }
  })
  await t.test('legal placeholders and exceptional pages stay truthful, usable and Dark Calm at narrow and desktop sizes',async()=>{
   for(const path of ['/terms','/privacy','/missing?auth=anonymous','/error-preview']){
    await go(path);await page.locator('h1').waitFor()
    if(['/terms','/privacy'].includes(path))await page.getByText('Draft development notice — not approved for public Beta.',{exact:true}).waitFor()
    for(const width of [320,1280]){await page.setViewportSize({width,height:900});await noOverflow();assert.equal(await page.locator('.auth-page').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(15, 16, 24)')}
   }
   await page.setViewportSize({width:390,height:844});await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>document.activeElement?.tagName),'A')
   await screenshot('route-error-mobile');assert.deepEqual(remote,[]);assert.deepEqual(errors,[])
  })
  await context.close()
 }finally{await browser?.close();await server.close()}
})
