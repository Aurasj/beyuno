// Offline configuration/guard checks. Python's standard TOML parser only; no CLI/cloud.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import ts from 'typescript'
import {cloudUrl,checkPublicEnvironment,checkArtifactText} from '../scripts/check-netlify-build.mjs'
const config=JSON.parse(execFileSync('python',['-c',"import tomllib,json;print(json.dumps(tomllib.load(open('netlify.toml','rb'))))"],{encoding:'utf8'}))
const good={VITE_SUPABASE_URL:cloudUrl,VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_OfflineFixtureOnly'}
test('Netlify builds only dist, with guarded production environment and no activation commands',()=>{
 assert.equal(config.build.publish,'dist');assert.equal(config.build.environment.NODE_VERSION,'24')
 assert.equal(config.build.command,'node scripts/check-netlify-build.mjs --environment && node scripts/prepare-netlify-compute.mjs && npm run build && node scripts/check-netlify-build.mjs --output')
 assert.doesNotMatch(JSON.stringify(config),/supabase db|linux:dev|linux:fresh|beta_initialize_clean|production_enabled|service_role_key|sb_secret_/)
})
test('API errors cannot reach SPA; existing PWA/static assets shadow the non-forced fallback',()=>{
 assert.deepEqual(config.redirects.find(r=>r.from==='/api'),{from:'/api',to:'/api-unavailable.json',status:404,force:true})
 assert.equal(config.redirects.find(r=>r.from==='/api/*').status,404)
 assert.equal(config.functions.directory,'netlify/compute');assert.equal(config.functions.node_bundler,'nft')
 assert.match(readFileSync('netlify/functions/api.mjs','utf8'),/path:'\/api\/\*'/)
 assert.deepEqual(config.redirects.at(-1),{from:'/*',to:'/index.html',status:200,force:false})
 for(const from of ['/assets/*','/fonts/*'])assert.deepEqual(config.redirects.find(r=>r.from===from),{from,to:'/not-found.txt',status:404,force:false})
 for(const file of ['sw.js','manifest.webmanifest','favicon.svg','pwa-192.png','pwa-512.png','pwa-maskable-512.png','apple-touch-icon.png'])assert.ok(existsSync('public/'+file))
 assert.deepEqual(JSON.parse(readFileSync('public/api-unavailable.json','utf8')),{error:'HOSTED_BACKEND_UNAVAILABLE'})
 assert.ok(!existsSync('public/_redirects')&&!existsSync('public/_headers'),'no conflicting routing files')
})
test('CSP limits network to self and the single verified cloud project; no inline/eval scripts',()=>{
 const h=config.headers.find(h=>h.for==='/*').values,csp=h['Content-Security-Policy']
 const directives=Object.fromEntries(csp.split(';').filter(s=>s.trim()).map(s=>{const [key,...values]=s.trim().split(/\s+/);return [key,values]}))
 assert.deepEqual(directives['connect-src'],["'self'",cloudUrl,cloudUrl.replace('https:','wss:')])
 for(const key of ['script-src','style-src','font-src','worker-src','manifest-src'])assert.deepEqual(directives[key],["'self'"])
 for(const key of ['default-src','object-src','base-uri','frame-ancestors'])assert.deepEqual(directives[key],["'none'"])
 assert.deepEqual(directives['form-action'],["'self'"]);assert.ok(directives['img-src'].includes('blob:'))
 assert.doesNotMatch(csp,/unsafe-inline|unsafe-eval|localhost|127\.0\.0\.1|\*/)
 assert.equal(h['Referrer-Policy'],'no-referrer');assert.equal(h['X-Frame-Options'],'DENY');assert.equal(h['X-Content-Type-Options'],'nosniff')
 assert.doesNotMatch(h['Strict-Transport-Security'],/includeSubDomains|preload/)
})
test('service worker/manifest revalidate; private application/API responses are not cacheable',()=>{
 const headers=path=>config.headers.find(h=>h.for===path).values
 for(const path of ['/sw.js','/manifest.webmanifest','/index.html'])assert.match(headers(path)['Cache-Control'],/max-age=0.*must-revalidate/)
 assert.equal(headers('/sw.js')['Service-Worker-Allowed'],'/')
 assert.match(headers('/assets/*')['Cache-Control'],/immutable/)
 for(const path of ['/app/*','/auth/*','/api','/api/*','/registration-release.json'])assert.equal(headers(path)['Cache-Control'],'no-store')
 assert.doesNotMatch(readFileSync('public/sw.js','utf8'),/caches\.|addEventListener\(['"]fetch/)
})
test('public environment rejects local/foreign targets, privileged keys and unknown public variables',()=>{
 assert.equal(checkPublicEnvironment(good),true)
 assert.equal(checkPublicEnvironment({...good,VITE_WEB_PUSH_PUBLIC_KEY:''}),true)
 for(const url of ['http://127.0.0.1:56321','http://127.0.0.1:55321','https://other.supabase.co',cloudUrl+'/'])assert.throws(()=>checkPublicEnvironment({...good,VITE_SUPABASE_URL:url}))
 for(const key of ['sb_secret_OfflineSecretOnly','',undefined])assert.throws(()=>checkPublicEnvironment({...good,VITE_SUPABASE_PUBLISHABLE_KEY:key}))
 for(const key of ['VITE_SERVICE_ROLE_KEY','VITE_WEB_PUSH_PUBLIC_KEY','VITE_PRIVATE_KEY'])assert.throws(()=>checkPublicEnvironment({...good,[key]:'unexpected'}))
})
test('bundle scanner rejects local backends, PEM/secret material and privileged JWTs without logging matches',()=>{
 for(const text of ['http://127.0.0.1:55321','http://127.0.0.1:56321','http://127.0.0.1:55330','http://localhost:56321','ws://localhost:4000','sb_secret_FakeOnly','-----BEGIN PRIVATE KEY-----','{"privateKey":"'+'A'.repeat(43)+'"}'])assert.throws(()=>checkArtifactText(text))
 const jwt=role=>'eyJhbGciOiJIUzI1NiJ9.'+Buffer.from(JSON.stringify({role,ref:'exampleprojectrefabc'})).toString('base64url')+'.fakesignature'
 assert.throws(()=>checkArtifactText(jwt('service_role')));assert.throws(()=>checkArtifactText(jwt('postgres')))
 assert.equal(checkArtifactText(jwt('anon')).inertDependencyDefaults,0)
 assert.equal(checkArtifactText('http://localhost:9999').inertDependencyDefaults,1)
})
test('production signup remains disabled even when a caller requests development mode',async()=>{
 const source=readFileSync('src/lib/signup.ts','utf8').replaceAll('import.meta.env?.PROD','true')
 const {outputText}=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2023}})
 const signup=await import('data:text/javascript;base64,'+Buffer.from(outputText).toString('base64'))
 for(const url of [cloudUrl,'http://127.0.0.1:55321','http://127.0.0.1:56321'])assert.equal(signup.allowsDevelopmentSignup(url,true),false)
 assert.doesNotMatch(signup.LOCAL_SIGNUP_NOTICE,/127\.0\.0\.1|localhost|55321|56321/)
})

test('built Landing and disabled Signup work under the configured CSP without remote requests',{
 skip:process.env.RUN_NETLIFY_PREVIEW!=='1',timeout:30000,
},async()=>{
 const {createServer}=await import('node:http')
 const {resolve,extname,sep}=await import('node:path')
 const {chromium}=await import('playwright')
 const root=resolve('dist'),csp=config.headers.find(h=>h.for==='/*').values
 const server=createServer((req,res)=>{
  for(const [key,value] of Object.entries(csp))res.setHeader(key,value)
  const path=resolve(root,'.'+new URL(req.url,'http://localhost').pathname)
  if(!path.startsWith(root+sep)&&path!==root){res.writeHead(404);res.end();return}
  const file=existsSync(path)&&!path.endsWith('/')&&extname(path)?path:root+'/index.html'
  try{
   const types={'.js':'text/javascript','.css':'text/css','.html':'text/html','.ttf':'font/ttf','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'}
   res.setHeader('Content-Type',types[extname(file)]??'application/octet-stream');res.end(readFileSync(file))
  }catch{res.writeHead(404);res.end()}
 })
 let browser
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const origin='http://127.0.0.1:'+server.address().port
  browser=await chromium.launch({headless:true})
  const context=await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844}})
  const errors=[],remote=[]
  await context.route('**/*',route=>{
   if(new URL(route.request().url()).origin!==origin){remote.push(true);return route.abort()}
   return route.continue()
  })
  const page=await context.newPage();page.setDefaultTimeout(5000)
  page.on('pageerror',()=>errors.push('PAGE_ERROR'))
  await page.addInitScript(()=>{window.cspViolations=[];document.addEventListener('securitypolicyviolation',e=>window.cspViolations.push(e.effectiveDirective))})
  await page.goto(origin+'/')
  await page.getByRole('heading',{name:'One person. One day. No swiping.'}).waitFor()
  await page.evaluate(()=>document.fonts.load('600 16px Manrope'))
  assert.equal(await page.evaluate(()=>document.fonts.check('600 16px Manrope')),true)
  await page.goto(origin+'/signup')
  await page.getByRole('heading',{name:'Create your account'}).waitFor()
  await page.getByText('Signup is closed while we prepare the invite-only beta.').waitFor()
  assert.equal(await page.getByRole('button',{name:/create account/i}).isDisabled(),true)
  assert.deepEqual(await page.evaluate(()=>window.cspViolations),[])
  assert.deepEqual(errors,[]);assert.deepEqual(remote,[])
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve))}
})

test('photo compute rewrites to the Frankfurt Server before generic API denial and is absent from US Lambda functions',()=>{
 const builder=readFileSync('scripts/supabase-edge/build-photos.mjs','utf8')
 assert.ok(builder.includes("path:'/_beyuno-photo-compute',region:'fra',size:'small'"))
 assert.equal(Object.hasOwn(config.functions,'beyuno-photo-process'),false)
 const compute=config.redirects.findIndex(r=>r.from==='/api/private-photo/compute')
 const denied=config.redirects.findIndex(r=>r.from==='/api/*')
 assert.ok(compute>=0&&compute<denied)
 assert.deepEqual(config.redirects[compute],{from:'/api/private-photo/compute',to:'/_beyuno-photo-compute',status:200,force:true})
 assert.equal(config.redirects.filter(r=>r.to.startsWith(cloudUrl+'/functions/v1/')).length,9)
 for(const [i,r]of config.redirects.entries())if(r.to.startsWith(cloudUrl+'/functions/v1/')){assert.ok(i<denied);assert.equal(r.force,true);assert.equal(r.status,200)}
})
