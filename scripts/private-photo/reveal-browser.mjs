// Fresh synthetic accounts supplied by the scoped caller; no credentials persisted.
import assert from 'node:assert/strict'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createServer} from 'vite'
export async function revealBrowser(run){
 let browser,vite,stage='startup'
 try{
  const {chromium}=await import(pathToFileURL(process.env.CHAT_E2E_PLAYWRIGHT??join(homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node','node_modules','playwright-core','index.mjs')).href)
  browser=await chromium.launch({headless:true})
  vite=await createServer({server:{host:'127.0.0.1',port:5173,strictPort:true},logLevel:'silent'});await vite.listen()
  const context=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'})
  await context.route('**/*',r=>['http://127.0.0.1:5173',run.config.url].includes(new URL(r.request().url()).origin)?r.continue():r.abort())
  const page=await context.newPage();page.setDefaultTimeout(25000)
  stage='login';await page.goto('http://127.0.0.1:5173/login',{waitUntil:'domcontentloaded',timeout:45000})
  await page.getByLabel('Email',{exact:true}).fill(run.pair[0].email);await page.getByLabel('Password',{exact:true}).fill(run.pair[0].password)
  await page.getByRole('button',{name:'Log in',exact:true}).click();await page.waitForURL('**/app/today')
  stage='chat';await page.goto(`http://127.0.0.1:5173/app/chat/${run.match.conversation}`,{waitUntil:'domcontentloaded'})
  const panel=page.getByRole('region',{name:'Photo sharing',exact:true})
  await panel.locator('img').first().waitFor();assert.equal(await panel.locator('img').count(),3)
  assert.equal(await panel.locator('img:not([src^="blob:"])').count(),0)
  for(const width of [390,1280]){await page.setViewportSize({width,height:900});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))}
  stage='withdraw';await panel.getByRole('button',{name:'Withdraw photo approval',exact:true}).click()
  await panel.getByRole('button',{name:'Approve sharing my current photos',exact:true}).waitFor();assert.equal(await panel.locator('img').count(),0)
  stage='approve';await panel.getByRole('button',{name:'Approve sharing my current photos',exact:true}).click();await panel.locator('img').first().waitFor()
  stage='deny';await page.route('**/api/private-photo/peer-gallery',r=>r.fulfill({status:403,contentType:'application/json',body:'{"error":"photo_request_denied"}'}))
  await page.getByRole('button',{name:'Refresh',exact:true}).click();await panel.getByRole('button',{name:'Check photo sharing',exact:true}).waitFor();assert.equal(await panel.locator('img').count(),0)
  stage='switch';await page.goto('http://127.0.0.1:5173/app/chat/00000000-0000-4000-8000-000000000000',{waitUntil:'domcontentloaded'})
  await page.getByText('This conversation is unavailable',{exact:true}).waitFor();assert.equal(await page.locator('.peer-photo-grid img').count(),0)
  stage='logout';await page.getByRole('button',{name:'Log out',exact:true}).click();await page.waitForURL('**/login');assert.equal(await page.locator('.peer-photo-grid img').count(),0)
 }catch{throw Error('photo_reveal_browser_failed_'+stage)}finally{
  try{await browser?.close()}finally{await vite?.close()}
 }
}
