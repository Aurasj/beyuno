import test from 'node:test'
import assert from 'node:assert/strict'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createServer} from 'vite'
test('interests editor browser',{skip:process.env.RUN_INTERESTS_BROWSER!=='1',timeout:60000},async t=>{
 const {chromium}=await import(pathToFileURL(process.env.CHAT_E2E_PLAYWRIGHT??join(homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node','node_modules','playwright-core','index.mjs')).href)
 const server=await createServer({server:{host:'127.0.0.1',port:0},logLevel:'silent'});let browser
 try{
  await server.listen();const origin=`http://127.0.0.1:${server.httpServer.address().port}`;browser=await chromium.launch({headless:true})
  const context=await browser.newContext({viewport:{width:390,height:844}});let remote=0
  await context.route('**/*',r=>{if(new URL(r.request().url()).origin===origin)return r.continue();remote++;return r.abort()})
  const page=await context.newPage();page.setDefaultTimeout(8000);const errors=[];page.on('pageerror',()=>errors.push('page_error'))
  await page.goto(origin+'/__dev/interests?demo=1');await page.getByRole('button',{name:'Save interests',exact:true}).waitFor()
  const editor=page.getByRole('region',{name:'Your interests',exact:true})
  await t.test('no preselection; all 36 curated labels, eight cap and keyboard selection',async()=>{
   assert.equal(await editor.getByRole('checkbox').count(),36);assert.equal(await page.locator('input:checked').count(),0)
   for(const name of ['Music','Live music','Concerts','Cinema','Series','Reading','Podcasts','Board games'])await page.getByRole('checkbox',{name,exact:true}).check()
   assert.equal(await page.getByRole('checkbox',{name:'Technology',exact:true}).isDisabled(),true)
   await page.getByRole('checkbox',{name:'Music',exact:true}).press('Space');await page.getByRole('checkbox',{name:'Technology',exact:true}).check()
   assert.equal(await page.locator('input:checked').count(),8)
  })
  await t.test('save edited selections, clear all and save empty; mobile fits',async()=>{
   await page.getByRole('button',{name:'Save interests',exact:true}).click();await page.getByText('Interests saved.',{exact:true}).waitFor()
   await page.getByRole('button',{name:'Clear selections',exact:true}).click();assert.equal(await page.locator('input:checked').count(),0)
   await page.getByRole('button',{name:'Save interests',exact:true}).click();await page.getByText('Interests saved.',{exact:true}).waitFor()
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  })
  await t.test('mock preview performs no backend requests and has no page errors',()=>{assert.equal(remote,0);assert.deepEqual(errors,[])})
 }finally{await browser?.close();await server.close()}
})
