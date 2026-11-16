// Actual production bundle in Chromium; ALL HTTPS requests fulfilled locally.
// No real Auth account, provider request, service worker or Cloud operation.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,mkdir} from 'node:fs/promises'
import {resolve,extname,sep} from 'node:path'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
const origin='https://beyuno.example.invalid',cloud='https://exampleprojectrefabc.supabase.co'
const text='DOCUMENT FICTIV PENTRU TESTE LOCALE. Acest text nu este aprobat pentru utilizatori reali. '.repeat(18)+'\n<script>window.unsafeLegalScript=true</script>\n',hash=s=>createHash('sha256').update(s).digest('hex')
const doc={version:'offline-v1',sha256:hash(text),text},release={schema_version:1,enabled:true,origin,supabase_url:cloud,terms:doc,privacy:doc}
test('production registration release and legal pages: entirely mocked mobile/desktop acceptance',{skip:process.env.RUN_REGISTRATION_BROWSER!=='1',timeout:60000},async t=>{
 const {chromium}=await import('playwright'),browser=await chromium.launch({headless:true}),root=resolve(process.env.BEYUNO_BROWSER_DIST??'dist')
 const toml=JSON.parse(execFileSync('python3',['-c',"import tomllib,json;print(json.dumps(tomllib.load(open('netlify.toml','rb'))))"],{encoding:'utf8'})),security=toml.headers.find(h=>h.for==='/*').values
 async function fixture({viewport={width:390,height:844},payload=()=>release}={}){
  const context=await browser.newContext({viewport,serviceWorkers:'block',reducedMotion:'reduce'}),posts=[],callbacks=[],errors=[],unexpected=[];let reads=0
  await context.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url())
   if(url.origin===cloud&&url.pathname==='/rest/v1/rpc/get_public_registration_policy')return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({mode:'public_open_beta',enabled:true,google_enabled:true})})
   if(url.origin===cloud&&url.pathname==='/auth/v1/signup'&&request.method()==='POST'){
    posts.push(request.postDataJSON());callbacks.push(url.searchParams.get('redirect_to'));return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({user:{id:'00000000-0000-4000-8000-000000000001',email:'offline@example.invalid',identities:[]},session:null})})
   }
   if(url.origin!==origin){unexpected.push(url.origin);return route.abort()}
   if(url.pathname==='/registration-release.json'){
    const value=payload(++reads);return route.fulfill({status:200,contentType:typeof value==='string'?'text/html':'application/json',headers:{'Cache-Control':'no-store'},body:typeof value==='string'?value:JSON.stringify(value)})
   }
   const path=resolve(root,'.'+url.pathname)
   if(!path.startsWith(root+sep)&&path!==root){unexpected.push('path');return route.abort()}
   let body,type;const ext=extname(path)
   try{body=await readFile(ext?path:resolve(root,'index.html'));type=ext?({'.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.ttf':'font/ttf','.json':'application/json','.webmanifest':'application/manifest+json'}[ext]??'application/octet-stream'):'text/html'}catch{unexpected.push('asset');return route.abort()}
   return route.fulfill({status:200,headers:security,contentType:type,body})
  })
  const page=await context.newPage();page.setDefaultTimeout(6000);page.on('pageerror',()=>errors.push('PAGE_ERROR'))
  async function fill(){await page.getByLabel('Email',{exact:true}).fill('offline@example.invalid');await page.getByLabel('Password',{exact:true}).fill('OfflinePassword123');await page.getByLabel('Date of birth',{exact:true}).fill('2000-01-01');await page.getByLabel('I confirm I am at least 18 years old.').check();await page.getByLabel('Accept Terms of Service.').check();await page.getByLabel('I have read the Privacy Policy.').check()}
  async function finish(){assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);await context.close()}
  return {page,posts,callbacks,fill,finish}
 }
 try{
  await t.test('default closed release never enables production signup at360px',async()=>{
   const f=await fixture({viewport:{width:360,height:640},payload:()=>({schema_version:1,enabled:false})});try{await f.page.goto(origin+'/signup');await f.page.getByText('Registration is currently closed while we prepare the free public Open Beta.').waitFor();assert.equal(await f.page.getByRole('button',{name:'Create account',exact:true}).isDisabled(),true);assert.equal(f.posts.length,0)}finally{await f.finish()}
  })
  await t.test('approved synthetic legal content renders as text, fits mobile and never executes HTML',async()=>{
   const f=await fixture();try{await f.page.goto(origin+'/terms');await f.page.getByText('Version offline-v1').waitFor();assert.equal(await f.page.locator('.legal-approved-text').textContent(),text);assert.equal(await f.page.evaluate(()=>window.unsafeLegalScript===undefined),true);assert.equal(await f.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await f.page.goto(origin+'/privacy');await f.page.getByText('Version offline-v1').waitFor()}finally{await f.finish()}
  })
  await t.test('Romanian legal translation is independently verified and remains plain text',async()=>{
   const romanian=text+' Traducere română pentru testul local.',ro={version:'offline-ro-v1',text:romanian,sha256:hash(romanian)}
   const bilingual={...release,translations:{ro:{terms:ro,privacy:ro}}}
   const f=await fixture({payload:()=>bilingual});try{
    await f.page.goto(origin+'/privacy?lang=ro');await f.page.getByText('Versiunea offline-ro-v1').waitFor();assert.equal(await f.page.locator('article').getAttribute('lang'),'ro');assert.equal(await f.page.locator('.legal-approved-text').textContent(),romanian);assert.equal(await f.page.evaluate(()=>window.unsafeLegalScript===undefined),true)
    await f.page.getByRole('link',{name:'English',exact:true}).click();await f.page.getByText('Version offline-v1').waitFor();assert.equal(await f.page.locator('.legal-approved-text').textContent(),text);assert.equal(f.posts.length,0)
   }finally{await f.finish()}
   const tampered=await fixture({payload:()=>({...bilingual,translations:{ro:{terms:ro,privacy:{...ro,text:'changed'}}}})});try{await tampered.page.goto(origin+'/signup');await tampered.page.getByText('Registration is currently closed while we prepare the free public Open Beta.').waitFor();assert.equal(tampered.posts.length,0)}finally{await tampered.finish()}
  })
  await t.test('hosted form submits exact reviewed version and callback, then goes only to verification',async()=>{
   const f=await fixture();try{await f.page.goto(origin+'/signup');await f.page.getByText('Signup remains subject to server checks.',{exact:false}).waitFor();await f.fill();await f.page.getByRole('button',{name:'Create account',exact:true}).click();await f.page.waitForURL(origin+'/verify-email');assert.equal(f.posts.length,1);assert.equal(f.posts[0].data.terms_version,'offline-v1');assert.equal(f.posts[0].data.age_confirmed,true);assert.deepEqual(f.callbacks,[origin+'/auth/callback'])}finally{await f.finish()}
  })
  await t.test('same-version text replacement forces renewed consent without any Auth request',async()=>{
   const changed={...release,terms:{...doc,text:text+'changed',sha256:hash(text+'changed')}}
   const f=await fixture({payload:n=>n===1?release:changed});try{await f.page.goto(origin+'/signup');await f.page.getByText('Signup remains subject to server checks.',{exact:false}).waitFor();await f.fill();await f.page.getByRole('button',{name:'Create account',exact:true}).click();await f.page.getByRole('alert').filter({hasText:'The documents or signup availability changed.'}).waitFor();assert.equal(await f.page.getByLabel('Accept Terms of Service.').isChecked(),false);assert.equal(f.posts.length,0)}finally{await f.finish()}
  })
  await t.test('SPA fallback and tampered documents remain closed instead of offering misleading signup',async()=>{
   for(const payload of [()=>'<html>Fallback</html>',()=>({...release,privacy:{...doc,text:'tampered'}})]){
    const f=await fixture({payload});try{await f.page.goto(origin+'/signup');await f.page.getByText('Registration is currently closed while we prepare the free public Open Beta.').waitFor();assert.equal(await f.page.getByRole('button',{name:'Create account',exact:true}).isDisabled(),true);assert.equal(f.posts.length,0)}finally{await f.finish()}
   }
  })
  await t.test('desktop legal reading and enlarged mobile text have no horizontal overflow',async()=>{
   const f=await fixture({viewport:{width:1440,height:900}});try{await f.page.goto(origin+'/privacy');await f.page.getByText('Version offline-v1').waitFor();assert.equal(await f.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await f.page.setViewportSize({width:360,height:640});await f.page.evaluate(()=>{document.documentElement.style.fontSize='24px'});assert.equal(await f.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);if(process.env.REGISTRATION_SCREENSHOTS){await mkdir(process.env.REGISTRATION_SCREENSHOTS,{recursive:true});await f.page.screenshot({path:resolve(process.env.REGISTRATION_SCREENSHOTS,'registration-legal-mobile.png'),fullPage:true})}}finally{await f.finish()}
  })
 }finally{await browser.close()}
})
