import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {writeFile} from 'node:fs/promises'
import {beginFixture,authenticatedClient,finishFixture,verifyProtected,LOCAL_APP} from '../scripts/chat-local-fixture.mjs'
import {localServer} from '../scripts/chat-local-acceptance.mjs'
import {owner,q,setRelative,auth,clockSql} from '../scripts/matching-synthetic-publication-fixtures.mjs'

const enabled=process.env.RUN_LOCAL_CHAT_E2E==='1'
test('actual local Supabase two-browser synthetic integration',{skip:!enabled,timeout:300000},async t=>{
 // Reuse an existing browser installation; never download a runtime or install dependencies.
 const runtime=process.env.CHAT_E2E_PLAYWRIGHT??join(homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node','node_modules','playwright-core','index.mjs')
 const {chromium}=await import(pathToFileURL(runtime).href)
 const server=await localServer(),browser=await chromium.launch({headless:true})
 const checks=[],network={summary:0,list:0,send:0,auth:0},errors=[]
 async function check(name,fn){await t.test(name,async()=>{await fn();checks.push(name)})}
 async function phase(fn,{count=2}={}) {
  const run=await beginFixture({count}),contexts=[],clients=[]
  try {
   const pages=[]
   for(const account of run.pair) {
    const context=await browser.newContext({viewport:{width:1280,height:900},reducedMotion:'reduce'});contexts.push(context)
    context.setDefaultTimeout(15000)
    const page=await context.newPage();pages.push(page)
    page.on('pageerror',()=>errors.push('browser_page_error'))
    page.on('request',r=>{const p=new URL(r.url()).pathname;if(p==='/rest/v1/rpc/send_message')network.send++;if(p==='/rest/v1/rpc/list_messages')network.list++;if(p==='/rest/v1/rpc/get_conversation_summary')network.summary++;if(p.startsWith('/auth/v1/'))network.auth++})
    try {
     await page.goto(`${LOCAL_APP}/app/chat/${run.match.conversation}`)
     await page.getByLabel('Email',{exact:true}).fill(account.email)
     await page.getByLabel('Password',{exact:true}).fill(account.password)
     await page.getByRole('button',{name:'Log in',exact:true}).click()
     await page.getByText('Conversation open',{exact:true}).waitFor()
    }catch{throw Error('synthetic_browser_login_failed')} // Never print a Playwright fill/password call log.
    clients.push(await authenticatedClient(run,account))
   }
   await fn({run,pages,contexts,clients})
   await verifyProtected(run)
  }finally{
   for(const c of contexts)await c.close()
   for(const c of clients)await c.auth.signOut()
   const report=await finishFixture(run)
   assert.equal(report.synthetic_cleanup,true)
  }
 }
 const send=async(page,body)=>{await page.getByLabel('Your message',{exact:true}).fill(body);await page.getByRole('button',{name:'Send message',exact:true}).click();await page.getByRole('list',{name:'Messages',exact:true}).getByText(body,{exact:true}).waitFor();await page.getByRole('button',{name:'Send message',exact:true}).waitFor()}
 const refresh=async page=>{
  const closed=page.getByText('This conversation is unavailable',{exact:true})
  if(await closed.isVisible())return // A focus-triggered authorization check may already have revoked access.
  try{await page.getByRole('button',{name:'Refresh',exact:true}).click({timeout:5000})}
  catch{assert.equal(await closed.isVisible(),true,'refresh failed without a confirmed terminal view')}
  await page.waitForFunction(()=>!document.querySelector('button.chat-refresh')?.disabled)
 }
 const bodies=page=>page.locator('.chat-bubble').allTextContents()
 const rpc=async(client,name,args)=>{const r=await client.rpc(name,args);assert.equal(r.error?.code,undefined,'authenticated RPC failed');return r.data}
 try {
  await phase(async({run,pages:[a,b],contexts:[ca],clients:[ac,bc]})=>{
   const cid=run.match.conversation
   await check('two actual password logins, A sends and B fetches through Supabase',async()=>{
    await send(a,'Synthetic browser A hello');await refresh(b);assert.ok((await bodies(b)).includes('Synthetic browser A hello'))
   })
   await check('B replies, A refreshes, relative sender alignment and canonical order agree',async()=>{
    await send(b,'Synthetic browser B reply');await refresh(a);assert.deepEqual(await bodies(a),await bodies(b))
    assert.equal(await a.locator('.chat-self .chat-bubble').textContent(),'Synthetic browser A hello')
    assert.equal(await b.locator('.chat-self .chat-bubble').textContent(),'Synthetic browser B reply')
    if(process.env.CHAT_E2E_SCREENSHOT_DIR)await a.screenshot({path:join(process.env.CHAT_E2E_SCREENSHOT_DIR,'chat-real-desktop.png'),fullPage:false})
   })
   await check('concurrent sends from independent browser sessions commit once in the same order',async()=>{
    await Promise.all([send(a,'Synthetic concurrent A'),send(b,'Synthetic concurrent B')]);await refresh(a);await refresh(b);assert.deepEqual(await bodies(a),await bodies(b))
    assert.equal(await owner(`select count(*) from private.messages where conversation_id=${q(cid)};`),'4')
   })
   await check('real HTTP pagination loads older records without duplicate IDs',async()=>{
    for(let i=0;i<32;i++)await rpc(ac,'send_message',{p_conversation:cid,p_body:`Synthetic history ${i}`,p_request_id:randomUUID()})
    await a.reload();await a.getByRole('button',{name:'Load earlier messages',exact:true}).click()
    await a.waitForFunction(()=>document.querySelectorAll('.chat-bubble').length===36)
    assert.equal((await bodies(a))[0],'Synthetic browser A hello')
   })
   await check('lost acknowledgement retries the exact accepted nonce; a deliberate send gets a new nonce',async()=>{
    const keys=[];let drop=true
    await a.route('**/rest/v1/rpc/send_message',async route=>{keys.push(route.request().postDataJSON().p_request_id);if(drop){drop=false;const r=await route.fetch();assert.equal(r.status(),200);await route.abort('failed')}else await route.continue()})
    await a.getByLabel('Your message',{exact:true}).fill('Synthetic retry intent');await a.getByRole('button',{name:'Send message',exact:true}).click()
    await a.getByRole('button',{name:'Retry same message',exact:true}).click()
    await a.getByRole('list',{name:'Messages'}).getByText('Synthetic retry intent',{exact:true}).waitFor()
    await a.getByRole('button',{name:'Send message',exact:true}).waitFor()
    await send(a,'Synthetic deliberate new intent')
    assert.equal(keys.length,3);assert.equal(keys[0],keys[1]);assert.notEqual(keys[1],keys[2])
    assert.equal(await owner(`select count(*) from private.messages where conversation_id=${q(cid)} and body='Synthetic retry intent';`),'1')
    await a.unroute('**/rest/v1/rpc/send_message')
   })
   await check('a failed actual read recovers on explicit Refresh',async()=>{
    await a.route('**/rest/v1/rpc/list_messages',route=>route.abort('failed'),{times:1});await refresh(a)
    await a.getByRole('alert').waitFor();await refresh(a);assert.ok((await bodies(a)).length>0)
   })
   await check('no-ID route hides unusable composer; navigation back reauthorizes',async()=>{
    await a.goto(`${LOCAL_APP}/app/chat`);await a.getByText('A little patience. A real connection.',{exact:true}).waitFor();assert.equal(await a.getByLabel('Your message',{exact:true}).count(),0)
    await a.goBack();await a.getByText('Conversation open',{exact:true}).waitFor()
   })
   await check('third authenticated fixture is denied; no anonymous private-table access',async()=>{
    const outside=run.accounts.find(x=>!run.pair.includes(x)),c=await authenticatedClient(run,outside)
    try{for(const name of ['get_conversation_summary','list_messages']){const args={p_conversation:cid,...(name==='list_messages'?{p_cursor:null,p_limit:30,p_direction:'older'}:{})};assert.equal((await c.rpc(name,args)).error?.code,'42501')}
     assert.ok((await c.schema('private').from('messages').select('id')).error)
    }finally{await c.auth.signOut()}
    const r=await fetch(`${run.config.url}/rest/v1/rpc/list_messages`,{method:'POST',headers:{apikey:run.config.key,'Content-Type':'application/json'},body:JSON.stringify({p_conversation:cid,p_cursor:null,p_limit:30,p_direction:'older'})});assert.ok(!r.ok)
   })
   await check('Pause preserves the active conversation and actual sends',async()=>{
    await owner(clockSql(run.f,'20:05',auth(run.pair[0].id,'select public.pause_matching(1,gen_random_uuid());')))
    await send(a,'Synthetic after pause');await refresh(b);assert.ok((await bodies(b)).includes('Synthetic after pause'))
   })
   await check('logout clears content and a delayed read cannot restore it',async()=>{
    let release,arrived
    const ready=new Promise(r=>{arrived=r}),hold=new Promise(r=>{release=r})
    await a.route('**/rest/v1/rpc/list_messages',async route=>{const response=await route.fetch();arrived();await hold;await route.fulfill({response}).catch(()=>{})})
    await a.getByRole('button',{name:'Refresh',exact:true}).click();await ready
    await a.getByRole('button',{name:/Log out/i}).click();release()
    await a.getByRole('heading',{name:'Welcome back',exact:true}).waitFor();assert.equal(await a.locator('.chat-bubble').count(),0)
    await a.unroute('**/rest/v1/rpc/list_messages')
    await a.goBack();assert.equal(await a.locator('.chat-bubble').count(),0)
    try{await a.goto(`${LOCAL_APP}/app/chat/${cid}`);await a.getByLabel('Email',{exact:true}).fill(run.pair[0].email);await a.getByLabel('Password',{exact:true}).fill(run.pair[0].password);await a.getByRole('button',{name:'Log in',exact:true}).click();await a.getByText('Conversation open',{exact:true}).waitFor()}catch{throw Error('synthetic_browser_relogin_failed')}
    assert.ok((await bodies(b)).length>0,'other isolated session survives logout')
   })
   await check('authentication failure on verification clears stale UI content (injected 401)',async()=>{
    await a.route('**/auth/v1/user',route=>route.fulfill({status:401,contentType:'application/json',body:JSON.stringify({code:'bad_jwt',message:'Invalid JWT'})}))
    const signedOut=a.getByText('Let’s get you signed in',{exact:true})
    try{await a.getByRole('button',{name:'Refresh',exact:true}).click({timeout:5000})}
    catch{assert.equal(await signedOut.isVisible(),true,'401 must clear content even if focus precedes the click')}
    await signedOut.waitFor();assert.equal(await a.locator('.chat-bubble').count(),0)
    await a.unroute('**/auth/v1/user');await a.reload();await a.getByText('Conversation open',{exact:true}).waitFor()
   })
   await check('mobile layout and anonymous response fields with no message-body storage cache',async()=>{
    await a.setViewportSize({width:390,height:844});assert.ok(await a.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    const leaked=await a.evaluate(()=>Object.values(localStorage).some(v=>v.includes('Synthetic browser A hello')));assert.equal(leaked,false)
    const p=await rpc(ac,'list_messages',{p_conversation:cid,p_cursor:null,p_limit:30,p_direction:'older'})
    for(const m of p.messages)assert.deepEqual(Object.keys(m).sort(),['body','created_at','id','sender'])
    assert.ok(!await a.locator('.chat-panel').innerText().then(s=>s.includes('@worker-fixture.invalid')))
    assert.equal(await ca.cookies().then(x=>x.length),0)
    if(process.env.CHAT_E2E_SCREENSHOT_DIR)await a.screenshot({path:join(process.env.CHAT_E2E_SCREENSHOT_DIR,'chat-real-mobile.png'),fullPage:false})
   })
   await check('Block revokes both actual HTTP reads/writes and browser content after Refresh',async()=>{
    await owner(clockSql(run.f,'20:06',auth(run.pair[0].id,`select public.block_matching_user(${q(run.pair[1].id)},2,gen_random_uuid());`)))
    await refresh(b);await b.getByText('This conversation is unavailable',{exact:true}).waitFor();assert.equal(await b.locator('.chat-bubble').count(),0)
    assert.equal((await bc.rpc('send_message',{p_conversation:cid,p_body:'Synthetic denied',p_request_id:randomUUID()})).error?.code,'42501')
   })
  },{count:3})
  await phase(async({run,pages:[a,b],clients:[ac,bc]})=>{
   await check('actual Keep votes and trusted finalization preserve conversation identity',async()=>{
    for(const client of [ac,bc])await rpc(client,'set_match_vote',{p_match:run.match.match,p_choice:'keep',p_expected_revision:0,p_request_id:randomUUID()})
    await setRelative(run.f,'p.expires_at');await owner(`select private.synthetic_finalize_one(${q(run.match.match)});`)
    await refresh(a);await a.getByRole('heading',{name:'Your connection',exact:true}).waitFor();await send(a,'Synthetic permanent connection');await refresh(b)
    assert.ok((await bodies(b)).includes('Synthetic permanent connection'))
   })
   await check('authenticated End Connection closes both browsers and denies further messages',async()=>{
    const summary=await rpc(ac,'get_conversation_summary',{p_conversation:run.match.conversation})
    await rpc(ac,'end_connection',{p_connection:summary.connection_id,p_confirm:true,p_request_id:randomUUID()})
    for(const page of [a,b]){await refresh(page);await page.getByText('This conversation is unavailable',{exact:true}).waitFor();assert.equal(await page.locator('.chat-bubble').count(),0)}
    assert.equal((await bc.rpc('send_message',{p_conversation:run.match.conversation,p_body:'Synthetic denied',p_request_id:randomUUID()})).error?.code,'42501')
   })
  })
  await phase(async({run,pages:[a,b],clients:[ac]})=>{
   await check('authoritative private fixture expiry denies send regardless of browser wall time',async()=>{
    await send(a,'Synthetic before expiration');await refresh(b)
    await setRelative(run.f,'p.expires_at')
    assert.equal((await ac.rpc('send_message',{p_conversation:run.match.conversation,p_body:'Synthetic expired send',p_request_id:randomUUID()})).error?.code,'42501')
    await refresh(b);await b.getByText('This conversation is unavailable',{exact:true}).waitFor();assert.equal(await b.locator('.chat-bubble').count(),0)
   })
  })
  await check('actual HTTP traffic reached all required RPCs and no page crashed',async()=>{assert.ok(network.summary>0&&network.list>0&&network.send>0&&network.auth>0);assert.deepEqual(errors,[])})
 }finally{await browser.close();await server.close()}
 await writeFile('docs/chat-e2e-browser-evidence.json',JSON.stringify({checks,network,page_errors:errors.length,transport:'actual local Supabase; isolated Chromium contexts',fault_injection:['dropped accepted send response','aborted read','delayed read during logout','401 auth verification'],clock:'trusted private synthetic clock',production_release_enabled:false},null,2)+'\n')
})
