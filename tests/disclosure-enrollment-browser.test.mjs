// Mock-only UI verification: external/API requests are blocked, no accounts.
import test from 'node:test'
import assert from 'node:assert/strict'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createServer} from 'vite'
import {loadTs} from './load-ts.mjs'
const {DISCLOSURE_NOTICE:notice}=await loadTs('../src/profile/disclosure-notice.ts')
test('informed disclosure notice browser',{skip:process.env.RUN_DISCLOSURE_ONBOARDING_BROWSER!=='1',timeout:90000},async t=>{
 const {chromium}=await import(pathToFileURL(process.env.CHAT_E2E_PLAYWRIGHT??join(homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node','node_modules','playwright-core','index.mjs')).href)
 const server=await createServer({server:{host:'127.0.0.1',port:0},logLevel:'silent'});let browser
 try{
  await server.listen();const origin=`http://127.0.0.1:${server.httpServer.address().port}`;browser=await chromium.launch({headless:true})
  const context=await browser.newContext({viewport:{width:1280,height:900},reducedMotion:'reduce'});let remote=0;const errors=[]
  await context.route('**/*',r=>{if(new URL(r.request().url()).origin===origin)return r.continue();remote++;return r.abort()})
  const page=await context.newPage();page.setDefaultTimeout(8000);page.on('pageerror',()=>errors.push('page_error'))
  await page.goto(origin+'/__dev/interests?demo=1',{waitUntil:'domcontentloaded',timeout:30000})
  const panel=page.getByRole('region',{name:'Automatic profile disclosure',exact:true}),preview=panel.getByRole('region',{name:'Your disclosure preview',exact:true})
  const choice=()=>panel.getByRole('checkbox',{name:notice.choice,exact:true})
  const active=()=>panel.getByText('Automatic disclosure is on.',{exact:true}).waitFor()
  const inactive=()=>panel.getByText('Automatic disclosure is off. Your choice is optional.',{exact:true}).waitFor()
  await inactive()
  await t.test('notice precedes optional unselected choice, includes all milestones and an unbundled skip',async()=>{
   assert.equal(await choice().isChecked(),false);assert.equal(await panel.getByRole('button',{name:'Choose automatic disclosure',exact:true}).isDisabled(),true)
   const n=panel.getByRole('region',{name:'Disclosure notice',exact:true})
   for(const m of notice.milestones)await n.getByText(`Level ${m.level} · ${m.total} qualifying messages, at least ${m.each} each`,{exact:true}).waitFor()
   for(const p of notice.paragraphs)await n.getByText(p,{exact:true}).waitFor()
   assert.equal(await panel.getByRole('link',{name:'Skip for now — continue without disclosure',exact:true}).getAttribute('href'),'/app/today')
   assert.equal(await panel.locator('[data-token],input[type=hidden],img').count(),0)
  })
  await t.test('saved interests appear in the refreshed preview, without changing enrollment',async()=>{
   const editor=page.getByRole('region',{name:'Your interests',exact:true})
   for(const name of ['Hiking','Reading'])await editor.getByRole('checkbox',{name,exact:true}).check()
   await editor.getByRole('button',{name:'Save interests',exact:true}).click();await editor.getByText('Interests saved.',{exact:true}).waitFor()
   await panel.getByRole('button',{name:'Refresh notice and preview',exact:true}).click();await preview.getByText('Hiking, Reading',{exact:true}).waitFor()
   assert.equal(await choice().isChecked(),false);await inactive()
  })
  await t.test('focus refresh clears an unsubmitted choice instead of enrolling',async()=>{
   await choice().check();await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await inactive();assert.equal(await choice().isChecked(),false)
  })
  await t.test('explicit affirmative action enrolls once and hides the enrollment control',async()=>{
   await choice().check();await panel.getByRole('button',{name:'Choose automatic disclosure',exact:true}).dblclick();await active()
   assert.equal(await choice().count(),0);await panel.getByRole('button',{name:'Withdraw disclosure enrollment',exact:true}).waitFor()
  })
  await t.test('ambiguous withdrawal clears cached status; reload shows actual off state and unselected reenrollment',async()=>{
   await page.getByRole('button',{name:'Lose next disclosure response',exact:true}).click();await panel.getByRole('button',{name:'Withdraw disclosure enrollment',exact:true}).click()
   await panel.getByText('Couldn’t confirm your choice. Reload to check before trying again.',{exact:true}).waitFor()
   assert.equal(await panel.getByText('Automatic disclosure is on.',{exact:true}).count(),0);assert.equal(await choice().count(),0)
   assert.equal(await panel.getByRole('link',{name:'Back to Today',exact:true}).count(),1)
   await panel.getByRole('button',{name:'Reload disclosure settings',exact:true}).click();await inactive();assert.equal(await choice().isChecked(),false)
   assert.equal(await panel.getByRole('button',{name:'Enroll again with this notice',exact:true}).isDisabled(),true)
  })
  await t.test('reenrollment needs a fresh action; lost acknowledgement is resolved by a current read',async()=>{
   await page.getByRole('button',{name:'Lose next disclosure response',exact:true}).click();await choice().check();await panel.getByRole('button',{name:'Enroll again with this notice',exact:true}).click()
   await panel.getByText('Couldn’t confirm your choice. Reload to check before trying again.',{exact:true}).waitFor()
   await panel.getByRole('button',{name:'Reload disclosure settings',exact:true}).click();await active()
   await panel.getByRole('button',{name:'Withdraw disclosure enrollment',exact:true}).click();await inactive()
  })
  await t.test('notice, preview, keyboard choice and withdrawal controls fit narrow mobile',async()=>{
   await page.setViewportSize({width:320,height:640});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
   await choice().focus();await choice().press('Space');assert.equal(await choice().isChecked(),true)
   if(process.env.DISCLOSURE_NOTICE_SCREENSHOT_DIR)await page.screenshot({path:join(process.env.DISCLOSURE_NOTICE_SCREENSHOT_DIR,'disclosure-notice-mobile.png'),fullPage:true})
  })
  await t.test('mock notice never contacts Supabase and has no page errors',()=>{assert.equal(remote,0);assert.deepEqual(errors,[])})
 }finally{await browser?.close();await server.close()}
})
