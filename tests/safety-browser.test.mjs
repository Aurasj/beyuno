// Mock-only visual/interaction checks. All remote requests are blocked.
import test from 'node:test'
import assert from 'node:assert/strict'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createServer} from 'vite'
// Windows cold browser startup can exceed 20s. Keep a bounded startup allowance
// separate from the unchanged UI action deadlines; no assertion is retried away.
test('Phase 5 safety UI desktop/mobile',{skip:process.env.RUN_SAFETY_BROWSER!=='1',timeout:150000},async t=>{
 t.diagnostic('safety-browser: loading local browser runtime')
 const {chromium}=await import(pathToFileURL(process.env.CHAT_E2E_PLAYWRIGHT??join(homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node','node_modules','playwright-core','index.mjs')).href)
 const server=await createServer({server:{host:'127.0.0.1',port:0,strictPort:true},logLevel:'silent'});let browser
 try{
  t.diagnostic('safety-browser: starting ephemeral local preview')
  await server.listen();const origin=`http://127.0.0.1:${server.httpServer.address().port}`
  t.diagnostic('safety-browser: launching isolated browser');browser=await chromium.launch({headless:true,timeout:60000})
  const context=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});let remote=0;const errors=[]
  await context.route('**/*',r=>{if(new URL(r.request().url()).origin===origin)return r.continue();remote++;return r.abort()})
  const page=await context.newPage();page.setDefaultTimeout(8000);page.on('pageerror',()=>errors.push('page_error'))
  t.diagnostic('safety-browser: opening synthetic-only preview')
  await page.goto(origin+'/__dev/safety?demo=1',{waitUntil:'domcontentloaded',timeout:30000});await page.getByText('No safety notices.',{exact:true}).waitFor()
  await t.test('unselected controls, accessible reason and optional description; Report distinct from Block',async()=>{
   assert.equal(await page.getByLabel('Report reason',{exact:true}).inputValue(),'')
   assert.equal(await page.getByRole('checkbox',{name:'I want to Block this person.'}).isChecked(),false)
   assert.equal(await page.getByRole('button',{name:'Confirm Block',exact:true}).isEnabled(),false)
   await page.getByLabel('Report reason',{exact:true}).selectOption('privacy')
   await page.getByLabel('What would you like us to know? (optional)',{exact:true}).fill('Synthetic safety concern.')
   await page.getByRole('button',{name:'Send report',exact:true}).click()
   await page.getByText('Your report has been received for human review. You can also choose to Block.',{exact:true}).waitFor()
   assert.equal(await page.getByText('No safety notices.',{exact:true}).count(),1)
  })
  await t.test('human claim and justified evidence; no unrestricted profile or photo surface',async()=>{
   await page.getByLabel('Preview view',{exact:true}).selectOption('moderator')
   await page.getByRole('button',{name:'Claim report',exact:true}).click()
   await page.getByText(/Claimed by you/).waitFor()
   assert.equal(await page.getByRole('button',{name:'Review message context',exact:true}).isEnabled(),false)
   await page.getByLabel('Why is message context necessary?',{exact:true}).fill('Investigating the synthetic privacy concern.')
   await page.getByRole('button',{name:'Review message context',exact:true}).click()
   await page.getByText('Synthetic message evidence for preview only.',{exact:true}).waitFor()
   assert.equal(await page.locator('img').count(),0)
   assert.equal(await page.getByRole('button',{name:'Record decision',exact:true}).isEnabled(),false)
  })
  await t.test('authorization loss clears report descriptions and evidence before retry',async()=>{
   await page.getByRole('checkbox',{name:'Simulate authorization loss',exact:true}).check()
   await page.getByText('Moderator review is unavailable or you are not authorized.',{exact:true}).waitFor()
   assert.equal(await page.getByText('Synthetic message evidence for preview only.',{exact:true}).count(),0)
   assert.equal(await page.getByText('Synthetic safety concern for this preview only.',{exact:true}).count(),0)
   await page.getByRole('checkbox',{name:'Simulate authorization loss',exact:true}).uncheck()
   await page.getByText(/Claimed by you/).waitFor()
  })
  await t.test('manual sanction requires explicit confirmation and sufficient private rationale',async()=>{
   await page.getByLabel('Human review decision',{exact:true}).selectOption('24h')
   await page.getByLabel('Private decision rationale',{exact:true}).fill('Reviewed the necessary synthetic evidence.')
   await page.getByRole('checkbox',{name:'I reviewed the evidence and confirm this decision.',exact:true}).check()
   await page.getByRole('button',{name:'Record decision',exact:true}).click()
   await page.getByText('No pending reports on this page.',{exact:true}).waitFor()
   await page.getByLabel('Preview view',{exact:true}).selectOption('member')
   await page.getByText(/Your account currently has a community safety restriction/).waitFor()
  })
  await t.test('private user appeal and separate human overturn; singleton limitation disclosed',async()=>{
   await page.getByLabel('Your appeal',{exact:true}).fill('Please reconsider this synthetic decision.')
   await page.getByRole('button',{name:'Send appeal',exact:true}).click()
   await page.getByText(/Your ordinary appeal has been submitted/).waitFor()
   await page.getByLabel('Preview view',{exact:true}).selectOption('moderator')
   await page.getByLabel('Appeal outcome',{exact:true}).selectOption('overturn')
   await page.getByLabel('Private review rationale',{exact:true}).fill('The synthetic evidence warrants overturning.')
   await page.getByRole('checkbox',{name:'I confirm this appeal decision.',exact:true}).check()
   await page.getByRole('button',{name:'Record appeal outcome',exact:true}).click()
   await page.getByText('No pending appeals.',{exact:true}).waitFor()
   await page.getByLabel('Preview view',{exact:true}).selectOption('member')
   await page.getByText('Only one eligible moderator was available. This review was not independent.',{exact:true}).waitFor()
   assert.equal(await page.getByText(/Your account currently has a community safety restriction/).count(),0)
  })
  await t.test('Block works independently after report flow and requires its own checkbox',async()=>{
   await page.getByRole('checkbox',{name:'I want to Block this person.',exact:true}).check()
   await page.getByRole('button',{name:'Confirm Block',exact:true}).click()
   await page.getByText('This person is blocked. The conversation is closed.',{exact:true}).waitFor()
  })
  await t.test('mobile and desktop fit; no private identifier attributes, backend calls or page errors',async()=>{
   for(const width of [390,1280]){await page.setViewportSize({width,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)}
   assert.equal(await page.locator('[data-user-id],[data-reporter-id],img').count(),0)
   assert.equal(remote,0);assert.deepEqual(errors,[])
  })
 }finally{await browser?.close();await server.close()}
})
