import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'vite'
test('Today responsive states, navigation and participation preview',{skip:process.env.RUN_DAILY_BROWSER!=='1',timeout:90000},async()=>{
 const {chromium}=await import('playwright')
 const server=await createServer({server:{host:'127.0.0.1',port:0,strictPort:true},logLevel:'silent'});let browser
 try{
  await server.listen();const origin=`http://127.0.0.1:${server.httpServer.address().port}`
  browser=await chromium.launch({headless:true});const page=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});let external=0
  await page.route('**/*',route=>{if(new URL(route.request().url()).origin===origin)return route.continue();external++;return route.abort()})
  await page.goto(origin+'/__dev/today');await page.getByRole('heading',{name:'Daily matching is not enabled yet',exact:true}).waitFor()
  for(const [state,copy] of [['delayed','Your connection is taking a little longer.'],['unmatched','Not today. Maybe tomorrow.'],['failed','We couldn’t complete today’s matching. You don’t need to retry matching.']]){
   await page.getByLabel('Daily matching preview').selectOption(state);await page.getByText(copy,{exact:true}).waitFor()
   assert.equal(await page.getByRole('link',{name:'Open conversation',exact:true}).count(),0)
  }
  await page.getByLabel('Daily matching preview').selectOption('scheduled');await page.getByRole('button',{name:'Manage participation',exact:true}).click();await page.getByRole('button',{name:'Pause matching',exact:true}).click();await page.getByRole('button',{name:'Resume matching',exact:true}).waitFor()
  await page.getByRole('button',{name:'Resume matching',exact:true}).click();await page.getByRole('button',{name:'Pause matching',exact:true}).waitFor();await page.keyboard.press('Escape')
  await page.getByLabel('Daily matching preview').selectOption('matched');assert.match(await page.getByRole('link',{name:'Open conversation',exact:true}).getAttribute('href'),/^\/app\/chat\//)
  const conversation=await page.getByRole('link',{name:'Open conversation',exact:true}).getAttribute('href')
  await page.getByRole('button',{name:'Manage participation',exact:true}).click();await page.getByRole('button',{name:'Pause matching',exact:true}).click();await page.getByRole('button',{name:'Resume matching',exact:true}).waitFor();await page.keyboard.press('Escape')
  assert.equal(await page.getByRole('link',{name:'Open conversation',exact:true}).getAttribute('href'),conversation)
  for(const width of [390,1280]){await page.setViewportSize({width,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)}
  assert.equal(external,0)
 }finally{await browser?.close();await server.close()}
})
