// Opt-in, mock-only browser QA. Never creates Auth users or database fixtures.
import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {createServer} from 'vite'

test('progress demo browser integration',{skip:process.env.RUN_CHAT_PROGRESS_BROWSER!=='1',timeout:120000},async t=>{
 const {chromium}=await import('playwright')
 const server=await createServer({server:{host:'127.0.0.1',port:0,strictPort:true},logLevel:'silent'})
 let browser
 try{
  await server.listen()
  const origin=`http://127.0.0.1:${server.httpServer.address().port}`
  browser=await chromium.launch({headless:true})
  const context=await browser.newContext({viewport:{width:1280,height:1000},reducedMotion:'reduce'})
  let backendRequests=0;const errors=[]
  await context.route('**/*',async route=>{
   const url=new URL(route.request().url())
   if(url.origin===origin)return route.continue()
   if(url.pathname.startsWith('/auth/v1')||url.pathname.startsWith('/rest/v1'))backendRequests++
   return route.abort()
  })
  const page=await context.newPage();page.setDefaultTimeout(8000);page.on('pageerror',()=>errors.push('page_error'))
  const panel=page.getByRole('region',{name:'Conversation milestones',exact:true})
  const controls=page.locator('.chat-demo-controls')
  const discover=()=>page.getByRole('dialog',{name:'Discover',exact:true})
  async function closeDiscover(){if(await discover().isVisible())await page.keyboard.press('Escape')}
  async function openDiscover(){if(!await discover().isVisible())await page.getByRole('button',{name:'Discover',exact:true}).click()}
  const choose=async example=>{
   await closeDiscover()
   if(await controls.getAttribute('open')===null)await controls.locator('summary').click()
   await page.getByLabel('Conversation progress',{exact:true}).selectOption(example)
   await controls.locator('summary').click()
   await openDiscover()
   await panel.getByText('Checking conversation progress…',{exact:true}).waitFor({state:'hidden'})
   await panel.waitFor()
   // A hidden loading label can also be the old, still-ready panel. Wait for
   // this selected fixture's authoritative counts before asserting its bars.
   const totals={'level-0':2,'level-1':5,'level-2':10,'level-3':15,'level-4':20,unequal:10,history:66}
   await page.waitForFunction(({example,total})=>{
    const select=document.querySelector('select[aria-label="Conversation progress"]'),panel=document.querySelector('.chat-progress')
    return select?.value===example&&panel?.getAttribute('aria-busy')==='false'&&Number.parseInt(panel.querySelector('.chat-progress-count strong')?.textContent??'',10)===total
   },{example,total:totals[example]})
  }
  await page.goto(origin+'/__dev/chat?demo=1')
  await openDiscover()
  await panel.getByText('Level 0 of 4',{exact:true}).waitFor()
  await t.test('desktop demo covers every server-reported level without revealing identity',async()=>{
   for(let level=0;level<=4;level++){
    await choose('level-'+level)
    await panel.getByText(`Level ${level} of 4`,{exact:true}).waitFor()
    assert.equal(await panel.getByRole('progressbar').count(),level===4?0:3)
    assert.equal(await page.locator('.chat-panel img').count(),0)
   }
   await panel.getByText('All conversation milestones unlocked',{exact:true}).waitFor()
  })
  await t.test('unequal contributions leave level 0 despite a completed total',async()=>{
   await choose('unequal');await panel.getByText('Level 0 of 4',{exact:true}).waitFor()
   assert.equal(await panel.getByRole('progressbar',{name:'Together: qualifying messages toward level 1'}).getAttribute('value'),'5')
   assert.equal(await panel.getByRole('progressbar',{name:'Them: qualifying messages toward level 1'}).getAttribute('value'),'1')
   if(process.env.CHAT_PROGRESS_SCREENSHOT_DIR)await page.screenshot({path:join(process.env.CHAT_PROGRESS_SCREENSHOT_DIR,'progress-desktop.png'),fullPage:false})
  })
  await t.test('progress failure clears values; explicit retry recovers with stable panel geometry',async()=>{
   await closeDiscover()
   await controls.locator('summary').click();await page.getByRole('button',{name:'Fail next progress refresh',exact:true}).click();await controls.locator('summary').click()
   await page.getByRole('button',{name:'Refresh',exact:true}).click();await openDiscover()
   await panel.getByText('Conversation progress is unavailable right now.',{exact:true}).waitFor()
   assert.equal(await panel.getByRole('progressbar').count(),0);assert.equal(await discover().evaluate(el=>el.scrollWidth<=el.clientWidth),true)
   await panel.getByRole('button',{name:'Retry progress',exact:true}).click();await panel.getByText('Level 0 of 4',{exact:true}).waitFor()
  })
  await t.test('acknowledged send and ambiguous retry each refresh progress exactly once',async()=>{
   await choose('level-0')
   await closeDiscover();await controls.locator('summary').click();await page.getByRole('button',{name:'Interrupt next send',exact:true}).click();await controls.locator('summary').click()
   await page.getByLabel('Your message',{exact:true}).fill('A small hello')
   await page.getByRole('button',{name:'Send message',exact:true}).click()
   await page.getByRole('button',{name:'Retry same message',exact:true}).waitFor();await openDiscover()
   await panel.getByText('Conversation progress is unavailable right now.',{exact:true}).waitFor()
   await closeDiscover();await page.getByRole('button',{name:'Retry same message',exact:true}).click();await openDiscover()
   await panel.getByRole('progressbar',{name:'Together: qualifying messages toward level 1'}).waitFor()
   assert.equal(await page.getByText('A small hello',{exact:true}).count(),1)
   assert.equal(await panel.getByRole('progressbar',{name:'Together: qualifying messages toward level 1'}).getAttribute('value'),'3')
  })
  await t.test('history pagination preserves scroll while progress remains unchanged',async()=>{
   await choose('history')
   const list=page.getByRole('region',{name:'Conversation messages',exact:true})
   await closeDiscover();await page.getByRole('button',{name:'Load earlier messages',exact:true}).click()
   await page.waitForFunction(()=>document.querySelectorAll('.chat-message').length===60)
   assert.equal(await page.locator('.chat-message').count(),60)
   await openDiscover();await panel.getByText('Level 4 of 4',{exact:true}).waitFor()
   assert.ok(await list.evaluate(el=>el.scrollTop>0))
  })
  await t.test('mobile states fit without horizontal overflow or composer overlap',async()=>{
   await page.setViewportSize({width:390,height:844})
   for(const example of ['level-0','level-1','level-2','level-3','level-4','unequal']){
    await choose(example)
    const geometry=await page.evaluate(()=>{
     const p=document.querySelector('dialog[open]').getBoundingClientRect(),c=document.querySelector('.chat-composer').getBoundingClientRect()
     return {overflow:document.documentElement.scrollWidth>innerWidth,sheetTop:p.top,sheetBottom:p.bottom,composerTop:c.top,composerBottom:c.bottom,viewport:innerHeight}
    })
    assert.equal(geometry.overflow,false);assert.ok(geometry.sheetTop>=0&&geometry.sheetBottom<=geometry.viewport+1);assert.ok(geometry.composerBottom<=geometry.viewport)
   }
   await closeDiscover();await page.getByLabel('Your message',{exact:true}).focus()
   if(process.env.CHAT_PROGRESS_SCREENSHOT_DIR)await page.screenshot({path:join(process.env.CHAT_PROGRESS_SCREENSHOT_DIR,'progress-mobile.png'),fullPage:false})
   await page.setViewportSize({width:320,height:640});await choose('unequal')
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  })
  await t.test('expired and blocked views clear progress and composer',async()=>{
   for(const mode of ['expired','unavailable']){
    await closeDiscover();await controls.locator('summary').click();await page.getByLabel('Demo conversation state',{exact:true}).selectOption(mode);await controls.locator('summary').click()
    await page.getByText(mode==='expired'?'Time for a new chapter':'This conversation is unavailable',{exact:true}).waitFor()
    assert.equal(await panel.count(),0);assert.equal(await page.getByLabel('Your message',{exact:true}).count(),0)
   }
  })
  await t.test('DEV demo never calls Supabase and has no browser errors',()=>{assert.equal(backendRequests,0);assert.deepEqual(errors,[])})
  await context.close()
 }finally{await browser?.close();await server.close()}
})
