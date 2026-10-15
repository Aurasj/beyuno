// OWNER-INVOKED ONLY. Real local Auth + UI + RPCs, NEW scoped fixtures, no mocks.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createServer} from 'vite'
import {beginFixture,authenticatedClient,finishFixture,LOCAL_API} from './chat-local-fixture.mjs'
import {prepareProfiles,checkDisclosure,fixtureAge} from './profile-disclosure-fixtures.mjs'
import {createAcceptanceDiagnostics,markAcceptanceFailure} from './acceptance-diagnostics.mjs'
const diagnostics=createAcceptanceDiagnostics()
export function parseDiscoveryCommand(args){
 if(args.length!==2||args[0]!=='--local-synthetic-profile-discovery'||args[1]!=='acceptance')throw Error('explicit_local_profile_discovery_required')
}
async function main(){
 parseDiscoveryCommand(process.argv.slice(2))
 // Load existing tooling only, never download Chromium or install packages.
 const {chromium}=await import(pathToFileURL(process.env.CHAT_E2E_PLAYWRIGHT??join(homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node','node_modules','playwright-core','index.mjs')).href)
 const run=await beginFixture({diagnostics}),clients=[];let browser,server,result,shutdownFailure
 try{
  await prepareProfiles(run.f,run.match)
  for(const a of run.pair)clients.push(await authenticatedClient(run,a))
  diagnostics.stage('browser')
  server=await createServer({server:{host:'127.0.0.1',port:0,strictPort:true},logLevel:'silent'});await server.listen()
  const origin=`http://127.0.0.1:${server.httpServer.address().port}`
  browser=await chromium.launch({headless:true});const context=await browser.newContext({viewport:{width:1280,height:900},reducedMotion:'reduce'})
  await context.route('**/*',r=>[origin,LOCAL_API].includes(new URL(r.request().url()).origin)?r.continue():r.abort())
  const page=await context.newPage();page.setDefaultTimeout(15000)
  try{
   await page.goto(origin+'/login',{waitUntil:'domcontentloaded',timeout:30000});await page.getByLabel('Email',{exact:true}).fill(run.pair[0].email);await page.getByLabel('Password',{exact:true}).fill(run.pair[0].password)
   await page.getByRole('button',{name:'Log in',exact:true}).click();await page.waitForURL(origin+'/app/today')
  }catch(error){throw markAcceptanceFailure(Error('synthetic_ui_login_failed',{cause:error}),'browser','browser_login_failed')} // Never forward a credential-fill call log.
  diagnostics.stage('ui_assertions')
  await page.goto(origin+'/app/profile');const editor=page.getByRole('region',{name:'Your interests',exact:true})
  for(const name of ['Hiking','Reading'])await editor.getByRole('checkbox',{name,exact:true}).check()
  await editor.getByRole('button',{name:'Save interests',exact:true}).click();await editor.getByText('Interests saved.',{exact:true}).waitFor()
  assert.ok(!(await clients[1].rpc('set_my_profile_interests',{p_ids:['hiking','reading'],p_expected_revision:0})).error)
  const args={p_conversation:run.match.conversation}
  assert.equal((await clients[0].rpc('get_conversation_disclosure',args)).error?.code,'42501')
  await page.goto(origin+'/app/disclosure');const panel=page.getByRole('region',{name:'Automatic profile disclosure',exact:true})
  await panel.getByText('Automatic disclosure is off. Your choice is optional.',{exact:true}).waitFor()
  const choice=panel.getByRole('checkbox');assert.equal(await choice.isChecked(),false)
  assert.equal((await clients[0].rpc('get_my_profile_disclosure_enrollment')).data.active,false)
  await choice.check();await panel.getByRole('button',{name:'Choose automatic disclosure',exact:true}).click();await panel.getByText('Automatic disclosure is on.',{exact:true}).waitFor()
  const peer=(await clients[1].rpc('get_profile_disclosure_notice')).data
  assert.equal(peer.notice_version,'profile-disclosure-notice-v1')
  assert.ok(!(await clients[1].rpc('enroll_profile_disclosure',{p_notice_version:peer.notice_version,p_notice_token:peer.token,p_expected_revision:peer.enrollment.revision,p_request_id:randomUUID(),p_confirm:true})).error)
  const counts=[0,0],age=await fixtureAge(run.match)
  await page.goto(`${origin}/app/chat/${run.match.conversation}`)
  const reveal=page.getByRole('region',{name:'About your connection',exact:true})
  for(const [a,b,level] of [[0,0,0],[3,2,1],[6,4,2],[9,6,3],[12,8,4]]){
   for(const [i,target] of [[0,a],[1,b]])while(counts[i]<target){assert.ok(!(await clients[i].rpc('send_message',{...args,p_body:'Hello!',p_request_id:randomUUID()})).error);counts[i]++}
   await page.getByRole('button',{name:'Refresh',exact:true}).click()
   await page.waitForFunction(()=>document.querySelector('.chat-peer')?.getAttribute('aria-busy')==='false')
   const r=await clients[0].rpc('get_conversation_disclosure',args);assert.ok(!r.error);checkDisclosure(r.data,level,{name:'Sky',bio:'Music and long walks.',age,interests:['hiking','reading']})
   assert.equal(await reveal.getByText('Hiking',{exact:true}).count(),level>=1?1:0)
   assert.equal(await reveal.getByText('Sky',{exact:true}).count(),level>=2?1:0)
   if(level>=3){if(!await reveal.locator('details').evaluate(el=>el.open))await reveal.locator('summary').click();await reveal.getByText('Music and long walks.',{exact:true}).waitFor()}
   assert.equal(await reveal.locator('img,picture,[src]').count(),0)
  }
  await page.goto(origin+'/app/disclosure');await panel.getByRole('button',{name:'Withdraw disclosure enrollment',exact:true}).click();await panel.getByText('Automatic disclosure is off. Your choice is optional.',{exact:true}).waitFor()
  for(const c of clients)assert.equal((await c.rpc('get_conversation_disclosure',args)).error?.code,'42501')
  await page.goto(`${origin}/app/chat/${run.match.conversation}`);await reveal.getByText('Personal details haven’t been shared. You can keep chatting anonymously.',{exact:true}).waitFor()
  assert.equal(await reveal.getByText('Sky',{exact:true}).count(),0);assert.equal(await reveal.locator('.chat-peer-interests').count(),0)
  console.log(JSON.stringify({ui_interests_saved:true,notice_reviewed_and_explicit_choice:true,missing_and_withdrawn_denied:true,levels_0_through_4_verified:true,photos_hidden:true,local_api:LOCAL_API}))
 }catch(error){diagnostics.capture(error);throw error}finally{
  diagnostics.stage('shutdown')
  // Same operations, concurrency and cleanup order; report each rejection even
  // if another shutdown or the subsequent database cleanup also fails.
  const cleanup=await Promise.allSettled([
   diagnostics.run('shutdown','browser_shutdown_failed',()=>browser?.close()),
   diagnostics.run('shutdown','server_shutdown_failed',()=>server?.close()),
   ...clients.map(c=>diagnostics.run('shutdown','synthetic_signout_failed',()=>c.auth.signOut())),
  ])
  shutdownFailure=cleanup.find(r=>r.status==='rejected')?.reason
  diagnostics.stage('cleanup')
  result=await diagnostics.run('cleanup','fixture_postcondition_failed',()=>finishFixture(run))
 }
 if(shutdownFailure)throw Error('local_browser_cleanup_failed',{cause:shutdownFailure})
 console.log(JSON.stringify({consolidated_acceptance_passed:true,synthetic_cleanup:result.synthetic_cleanup,protected_accounts_unchanged:result.protected_full_rows_unchanged,production_publication_enabled:false}))
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(error=>{
 diagnostics.capture(error)
 console.error(JSON.stringify(diagnostics.report()))
 console.error('Local synthetic profile-discovery acceptance failed safely. No credentials, identities, tokens or profile values are logged. Do not reset or broadly clean the database.');process.exitCode=1
})
