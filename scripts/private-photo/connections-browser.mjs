import assert from 'node:assert/strict'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createServer} from 'vite'
// Only accepts credentials for the fresh, registered scope held by the caller.
export async function connectionsBrowser(run,{finalize,verify,advanceRate}){
 let browser,vite,stage='startup'
 try{
  const {chromium}=await import(pathToFileURL(process.env.CHAT_E2E_PLAYWRIGHT??join(homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node','node_modules','playwright-core','index.mjs')).href)
  browser=await chromium.launch({headless:true});vite=await createServer({server:{host:'127.0.0.1',port:5173,strictPort:true},logLevel:'silent'});await vite.listen()
  const pages=[]
  for(const [i,a] of run.pair.entries()){
   const context=await browser.newContext({viewport:{width:i?1280:390,height:900},reducedMotion:'reduce'})
   await context.route('**/*',r=>['http://127.0.0.1:5173',run.config.url].includes(new URL(r.request().url()).origin)?r.continue():r.abort())
   const page=await context.newPage();page.setDefaultTimeout(25000);pages.push(page)
   stage='login';await page.goto('http://127.0.0.1:5173/login',{waitUntil:'domcontentloaded',timeout:45000})
   await page.getByLabel('Email',{exact:true}).fill(a.email);await page.getByLabel('Password',{exact:true}).fill(a.password)
   await page.getByRole('button',{name:'Log in',exact:true}).click();await page.waitForURL('**/app/today')
   await page.goto(`http://127.0.0.1:5173/app/chat/${run.match.conversation}`,{waitUntil:'domcontentloaded'})
  }
  const photo=p=>p.getByRole('region',{name:'Photo sharing',exact:true}),choice=p=>p.getByRole('region',{name:'Conversation choice',exact:true})
  const refresh=async p=>{await p.getByRole('button',{name:'Refresh',exact:true}).click()}
  stage='one_photo_approval';await photo(pages[0]).getByRole('button',{name:'Approve sharing my current photos',exact:true}).click()
  await photo(pages[0]).getByRole('button',{name:'Withdraw photo approval',exact:true}).waitFor();assert.equal(await photo(pages[0]).locator('img').count(),0)
  stage='both_photo_approvals';await photo(pages[1]).getByRole('button',{name:'Approve sharing my current photos',exact:true}).click();await photo(pages[1]).locator('img').first().waitFor()
  await refresh(pages[0]);await photo(pages[0]).locator('img').first().waitFor();await verify('photos')
  stage='withdraw_photo';await photo(pages[0]).getByRole('button',{name:'Withdraw photo approval',exact:true}).click();await photo(pages[0]).getByRole('button',{name:'Approve sharing my current photos',exact:true}).waitFor()
  await refresh(pages[1]);await photo(pages[1]).getByRole('button',{name:'Withdraw photo approval',exact:true}).waitFor();assert.equal(await photo(pages[1]).locator('img').count(),0);await verify('withdrawn')
  await photo(pages[0]).getByRole('button',{name:'Approve sharing my current photos',exact:true}).click();await photo(pages[0]).locator('img').first().waitFor();advanceRate()
  stage='self_keep';await choice(pages[0]).getByRole('button',{name:'Keep',exact:true}).click();await choice(pages[0]).getByText(/Your choice: Keep/).waitFor()
  await choice(pages[1]).getByText(/Your choice: Not chosen/).waitFor();await verify('one_keep')
  stage='mutual_keep';await choice(pages[1]).getByRole('button',{name:'Keep',exact:true}).click();await choice(pages[1]).getByText(/Your choice: Keep/).waitFor();await verify('before_expiration')
  stage='finalize';await finalize()
  for(const p of pages){await refresh(p);await choice(p).getByRole('heading',{name:'You’re connected',exact:true}).waitFor()}
  await photo(pages[0]).locator('img').first().waitFor();await verify('connection')
  stage='continued_message';await pages[0].getByLabel('Your message',{exact:true}).fill('A synthetic message after mutual Keep.')
  await pages[0].getByRole('button',{name:'Send message',exact:true}).click();await pages[0].getByText('A synthetic message after mutual Keep.',{exact:true}).waitFor()
  stage='list';await pages[0].goto('http://127.0.0.1:5173/app/connections',{waitUntil:'domcontentloaded'})
  await pages[0].getByRole('link',{name:'Open conversation 1',exact:true}).click();await choice(pages[0]).getByRole('heading',{name:'You’re connected',exact:true}).waitFor()
  stage='end';await choice(pages[0]).getByRole('button',{name:'End Connection',exact:true}).click();await choice(pages[0]).getByRole('button',{name:'Stay connected',exact:true}).waitFor()
  await choice(pages[0]).getByRole('button',{name:'Yes, end Connection',exact:true}).click();await pages[0].getByText('This conversation is unavailable',{exact:true}).waitFor();await verify('ended')
  await refresh(pages[1]);await pages[1].getByText('This conversation is unavailable',{exact:true}).waitFor()
  for(const p of pages){assert.equal(await p.locator('.peer-photo-grid img').count(),0);assert.equal(await p.getByRole('button',{name:'Send message',exact:true}).count(),0);assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))}
 }catch{throw Error('connection_browser_failed_'+stage)}finally{try{await browser?.close()}finally{await vite?.close()}}
}
