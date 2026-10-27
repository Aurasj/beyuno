// Opt-in frontend-only QA. No Auth login, account, SQL, fixture or API requests.
import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {createServer} from 'vite'

test('peer disclosure demo browser integration',{skip:process.env.RUN_CHAT_DISCLOSURE_BROWSER!=='1',timeout:120000},async t=>{
 const {chromium}=await import('playwright')
 const server=await createServer({server:{host:'127.0.0.1',port:0,strictPort:true},logLevel:'silent'})
 let browser
 try{
  await server.listen();const origin=`http://127.0.0.1:${server.httpServer.address().port}`
  browser=await chromium.launch({headless:true})
  const context=await browser.newContext({viewport:{width:1280,height:1000},reducedMotion:'reduce'})
  let backendRequests=0;const errors=[]
  await context.route('**/*',async route=>{
   const url=new URL(route.request().url());if(url.origin===origin)return route.continue()
   if(url.pathname.startsWith('/auth/v1')||url.pathname.startsWith('/rest/v1'))backendRequests++
   return route.abort()
  })
  const page=await context.newPage();page.setDefaultTimeout(8000);page.on('pageerror',()=>errors.push('page_error'))
  const peer=page.getByRole('region',{name:'About your connection',exact:true}),progress=page.getByRole('region',{name:'Conversation milestones',exact:true})
  const controls=page.locator('.chat-demo-controls')
  const discover=()=>page.getByRole('dialog',{name:'Discover',exact:true})
  async function closeDiscover(){if(await discover().isVisible())await page.keyboard.press('Escape')}
  async function openDiscover(){if(!await discover().isVisible())await page.getByRole('button',{name:'Discover',exact:true}).click()}
  async function openControls(){await closeDiscover();if(await controls.getAttribute('open')===null)await controls.locator('summary').click()}
  async function closeControls(){if(await controls.getAttribute('open')!==null)await controls.locator('summary').click()}
  async function choose(label,value){
   await openControls();await page.getByLabel(label,{exact:true}).selectOption(value);await closeControls();await openDiscover()
   await page.waitForFunction(()=>document.querySelector('.chat-peer')?.getAttribute('aria-busy')==='false')
  }
  async function noPersonal(){assert.equal(await peer.getByText('Demo Alex',{exact:true}).count(),0);assert.equal(await peer.locator('.chat-peer-bio').count(),0)}
  await page.goto(origin+'/__dev/chat?demo=1',{timeout:30000});await openDiscover();await peer.getByText('Anonymous for now. Let the conversation lead.',{exact:true}).waitFor()
  await t.test('all five levels render only released fields, with photos always locked',async()=>{
   for(let level=0;level<=4;level++){
    await choose('Conversation progress','level-'+level)
    await progress.getByText(`Level ${level} of 4`,{exact:true}).waitFor()
    assert.equal(await peer.getByText('Demo Alex',{exact:true}).count(),level>=2?1:0)
    assert.equal(await peer.locator('.chat-peer-bio').count(),level>=3?1:0)
    await peer.getByText('Photo sharing is separate and requires both people’s approval.',{exact:true}).waitFor()
    if(level>=1){await peer.getByText('Hiking',{exact:true}).waitFor();await peer.getByText('Reading',{exact:true}).waitFor()}
    if(level>=3){await peer.locator('summary').click();await peer.getByText('A fictional profile for this local preview. Enjoys quiet walks, stories and discovering new music.',{exact:true}).waitFor()}
    assert.equal(await peer.locator('img,picture,video,a,[src],[data-user-id],[title]').count(),0)
   }
   if(process.env.CHAT_DISCLOSURE_SCREENSHOT_DIR)await page.screenshot({path:join(process.env.CHAT_DISCLOSURE_SCREENSHOT_DIR,'disclosure-desktop.png'),fullPage:true})
  })
  await t.test('unequal 9+1 has no profile details even with ten messages',async()=>{
   await choose('Conversation progress','unequal');await noPersonal();await progress.getByText('Level 0 of 4',{exact:true}).waitFor()
  })
  await t.test('missing/revoked enrollment hides details at level 4 while chat stays authorized',async()=>{
   await choose('Conversation progress','level-4')
   for(const enrollment of ['missing','revoked']){
    await choose('Disclosure enrollment',enrollment);await peer.getByText('Personal details haven’t been shared. You can keep chatting anonymously.',{exact:true}).waitFor()
    await noPersonal();await progress.getByText('Level 4 of 4',{exact:true}).waitFor();assert.equal(await page.getByLabel('Your message',{exact:true}).isEnabled(),true)
   }
   await choose('Disclosure enrollment','enrolled');await peer.getByText('Demo Alex',{exact:true}).waitFor()
  })
  await t.test('server/offline failure clears cached profile, narrow retry restores authorized values',async()=>{
   await openControls();await page.getByRole('button',{name:'Fail next details refresh',exact:true}).click();await closeControls()
   await closeDiscover();await page.getByRole('button',{name:'Refresh',exact:true}).click();await openDiscover();await peer.getByText('Shared details are unavailable right now.',{exact:true}).waitFor();await noPersonal()
   await peer.getByRole('button',{name:'Retry details',exact:true}).click();await peer.getByText('Demo Alex',{exact:true}).waitFor()
   await openControls();await page.getByRole('button',{name:'Fail next refresh',exact:true}).click();await closeControls()
   await closeDiscover();await page.getByRole('button',{name:'Refresh',exact:true}).click();await openDiscover();await peer.getByText('Shared details are unavailable right now.',{exact:true}).waitFor();await noPersonal()
   await closeDiscover();await page.getByRole('button',{name:'Refresh',exact:true}).click();await openDiscover();await peer.getByText('Demo Alex',{exact:true}).waitFor()
  })
  await t.test('focus refresh and acknowledged send retain approved profile; pagination remains usable',async()=>{
   await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await peer.getByText('Checking shared details…',{exact:true}).waitFor();await peer.getByText('Demo Alex',{exact:true}).waitFor()
   await closeDiscover();await page.getByLabel('Your message',{exact:true}).fill('Synthetic hello');await page.getByRole('button',{name:'Send message',exact:true}).click()
   await page.getByText('Synthetic hello',{exact:true}).waitFor();await openDiscover();await peer.getByText('Demo Alex',{exact:true}).waitFor()
   await choose('Conversation progress','history');await closeDiscover();await page.getByRole('button',{name:'Load earlier messages',exact:true}).click()
   await page.waitForFunction(()=>document.querySelectorAll('.chat-message').length===60);await openDiscover();await peer.getByText('Demo Alex',{exact:true}).waitFor()
  })
  await t.test('mobile and narrow layouts keep details readable and composer clear',async()=>{
   for(const [width,height] of [[390,844],[320,640]]){
    await page.setViewportSize({width,height})
    for(const example of ['level-0','level-1','level-2','level-3','level-4','unequal']){
     await choose('Conversation progress',example)
     if(['level-3','level-4'].includes(example))await peer.locator('summary').click()
     const geometry=await page.evaluate(()=>{
      const p=document.querySelector('dialog[open]').getBoundingClientRect(),c=document.querySelector('.chat-composer').getBoundingClientRect(),panel=document.querySelector('.chat-panel').getBoundingClientRect(),messages=document.querySelector('.chat-messages').getBoundingClientRect()
      return{overflow:document.documentElement.scrollWidth>innerWidth,sheetTop:p.top,sheetBottom:p.bottom,viewport:innerHeight,composerTop:c.top,composerBottom:c.bottom,panelBottom:panel.bottom,messageHeight:messages.height}
     })
     assert.equal(geometry.overflow,false);assert.ok(geometry.sheetTop>=0&&geometry.sheetBottom<=geometry.viewport+1);assert.ok(geometry.composerBottom<=geometry.panelBottom+1);assert.ok(geometry.messageHeight>=32,'messages retain usable space')
    }
    if(width===390){
     await choose('Conversation progress','level-3');await peer.locator('summary').click()
     if(process.env.CHAT_DISCLOSURE_SCREENSHOT_DIR)await page.screenshot({path:join(process.env.CHAT_DISCLOSURE_SCREENSHOT_DIR,'disclosure-mobile.png')})
    }
   }
  })
  await t.test('authorization loss removes profile, progress, drafts and chat composer',async()=>{
   await openControls();await page.getByRole('button',{name:'Revoke conversation access',exact:true}).click();await closeControls()
   await page.getByText('This conversation is unavailable',{exact:true}).waitFor()
   assert.equal(await peer.count(),0);assert.equal(await progress.count(),0);assert.equal(await page.getByLabel('Your message',{exact:true}).count(),0)
   assert.equal(await page.getByText('Demo Alex',{exact:true}).count(),0)
  })
  await t.test('expired and unavailable modes never render peer fields',async()=>{
   for(const mode of ['expired','unavailable']){
    await openControls();await page.getByLabel('Demo conversation state',{exact:true}).selectOption(mode);await closeControls()
    await page.getByText(mode==='expired'?'Time for a new chapter':'This conversation is unavailable',{exact:true}).waitFor()
    assert.equal(await peer.count(),0);assert.equal(await page.getByText('Demo Alex',{exact:true}).count(),0)
   }
  })
  await t.test('demo makes no Supabase requests and has no browser errors',()=>{assert.equal(backendRequests,0);assert.deepEqual(errors,[])})
  await context.close()
 }finally{await browser?.close();await server.close()}
})
