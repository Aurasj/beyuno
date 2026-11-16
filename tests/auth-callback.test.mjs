import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const source = await readFile(new URL('../src/components/AuthResolution.tsx', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2023 } }).outputText
const tick = () => new Promise(resolve => setImmediate(resolve))
const session = { user: { id: 'one' } }
const returnPaths = {}
const returnSource = await readFile(new URL('../src/auth/return-path.ts', import.meta.url), 'utf8')
runInNewContext(ts.transpileModule(returnSource, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports: returnPaths })

function harness(resolve = async () => ({ destination: '/onboarding' }), props = { callback: true }, callbackReturn=null) {
  const auth = { session: null, isLoading: true, error: null, callbackError: null }
  const states = []
  const effects = []
  const calls = { cleanup: 0, resolve: 0 }
  let stateIndex = 0
  let effectIndex = 0
  const mocks = {
    react: {
      useState(initial) {
        const index = stateIndex++
        if (!(index in states)) states[index] = initial
        return [states[index], next => { states[index] = typeof next === 'function' ? next(states[index]) : next }]
      },
      useEffect(effect, deps) {
        const index = effectIndex++
        const previous = effects[index]
        if (!previous || deps.some((value, i) => value !== previous.deps[i])) {
          previous?.cleanup?.()
          effects[index] = { deps, cleanup: effect() }
        }
      },
    },
    'react-router-dom': { Link: 'a', Navigate: 'navigate' },
    '../auth/useAuth': { useAuth: () => auth },
    '../auth/auth-destination': {
      cleanCallbackUrl: () => calls.cleanup++,
      createDestinationResolver: () => (...args) => { calls.resolve++; return resolve(...args) },
    },
    '../lib/supabase': { supabase: {} },
    '../privacy/google-reauth':{consumeGoogleReauthReturn:async()=>callbackReturn},
    './AuthLayout': { AuthLayout: 'main' },
    './LogoutButton': { LogoutButton: 'logout' },
    '../auth/return-path': returnPaths,
  }
  const exports = {}
  runInNewContext(compiled, { exports, window: {}, require: name => mocks[name] ?? require(name) })
  function render() { stateIndex = 0; effectIndex = 0; return exports.AuthResolution(props) }
  return { auth, calls, render }
}

test('callback waits for initialization before URL cleanup or profile resolution', async () => {
  const page = harness()
  assert.equal(page.render().type, 'main')
  assert.equal(page.calls.cleanup, 0)
  assert.equal(page.calls.resolve, 0)
  Object.assign(page.auth, { session, isLoading: false })
  page.render(); await tick()
  const result = page.render()
  assert.equal(page.calls.cleanup, 1)
  assert.equal(result.type, 'navigate')
  assert.equal(result.props.to, '/onboarding')
  assert.equal(result.props.replace, true)
})
test('public Signup and 404 resolution sends each profile to its destination without callback cleanup', async () => {
  for (const destination of ['/onboarding', '/app/today']) {
    const page = harness(async () => ({ destination }), {})
    Object.assign(page.auth, { session, isLoading: false })
    assert.equal(page.render().type, 'main')
    await tick()
    assert.equal(page.render().props.to, destination)
    assert.equal(page.render().props.replace, true)
    assert.equal(page.calls.cleanup, 0)
  }
})
test('public resolution retains profile error retry without a guessed destination', async () => {
  const page = harness(async () => ({ error: 'Profile unavailable.' }), {})
  Object.assign(page.auth, { session, isLoading: false })
  page.render(); await tick()
  assert.equal(page.render().type, 'main')
  assert.match(JSON.stringify(page.render()), /Try again/)
})
test('missing credentials and invalid links show recovery without redirecting', () => {
  for (const callbackError of [null, 'This confirmation link is invalid or has expired.']) {
    const page = harness()
    Object.assign(page.auth, { isLoading: false, callbackError })
    const tree = page.render()
    assert.equal(tree.type, 'main')
    assert.match(JSON.stringify(tree), /Back to signup/)
    assert.match(JSON.stringify(tree), /alert/)
    assert.equal(page.calls.resolve, 0)
  }
})
test('callback errors block routing even when an older session exists', () => {
  const page = harness()
  Object.assign(page.auth, { session, isLoading: false, callbackError: 'Invalid confirmation link.' })
  assert.equal(page.render().type, 'main')
  assert.equal(page.calls.resolve, 0)
})
test('a sign-out during profile lookup cannot navigate using stale results', async () => {
  let finish
  const page = harness(() => new Promise(resolve => { finish = resolve }))
  Object.assign(page.auth, { session, isLoading: false })
  page.render()
  page.auth.session = null
  page.render()
  finish({ destination: '/app/today' }); await tick()
  assert.equal(page.render().type, 'main')
})
test('profile errors show a retry action rather than treating onboarding as complete', async () => {
  const page = harness(async () => ({ error: 'Profile unavailable.' }))
  Object.assign(page.auth, { session, isLoading: false })
  page.render(); await tick()
  const tree = page.render()
  assert.equal(tree.type, 'main')
  assert.match(JSON.stringify(tree), /Try again/)
})
test('callback route and local redirect allowlist match', async () => {
  const router = await readFile(new URL('../src/app/router.tsx', import.meta.url), 'utf8')
  const config = await readFile(new URL('../supabase/config.toml', import.meta.url), 'utf8')
  assert.match(router, /path: '\/auth\/callback'/)
  assert.match(config, /"http:\/\/localhost:5173\/auth\/callback"/)
})

for (const path of ['/onboarding', '/app/today']) {
  test(`anonymous access to ${path} waits for initialization, then redirects to Login`, () => {
    const page = harness(undefined, { requiredDestination: path, returnTo: path, children: 'PRIVATE' })
    assert.equal(page.render().type, 'main')
    assert.doesNotMatch(JSON.stringify(page.render()), /PRIVATE/)
    page.auth.isLoading = false
    const tree = page.render()
    assert.equal(tree.type, 'navigate')
    assert.equal(tree.props.to, '/login')
    assert.equal(tree.props.replace, true)
    assert.equal(tree.props.state.returnTo, path)
    assert.equal(page.calls.resolve, 0)
  })
  for (const destination of ['/onboarding', '/app/today']) {
    test(`${destination} profile decision gates ${path} without repeated queries`, async () => {
      const page = harness(async () => ({ destination }), { requiredDestination: path, returnTo: path, children: 'PRIVATE' })
      Object.assign(page.auth, { isLoading: false, session })
      assert.doesNotMatch(JSON.stringify(page.render()), /PRIVATE/)
      await tick()
      const tree = page.render()
      if (destination === path) assert.equal(tree.props.children, 'PRIVATE')
      else { assert.equal(tree.type, 'navigate'); assert.equal(tree.props.to, destination); assert.equal(tree.props.replace, true) }
      page.render(); page.render()
      assert.equal(page.calls.resolve, 1)
    })
  }
}
test('protected content disappears immediately on Logout and remains blocked on revisit', async () => {
  const props = { requiredDestination: '/app/today', children: 'PRIVATE' }
  const page = harness(async () => ({ destination: '/app/today' }), props)
  Object.assign(page.auth, { isLoading: false, session })
  page.render(); await tick()
  assert.equal(page.render().props.children, 'PRIVATE')
  page.auth.session = null
  assert.equal(page.render().props.to, '/login')
  const revisit = harness(undefined, props)
  revisit.auth.isLoading = false
  assert.equal(revisit.render().props.to, '/login')
})
test('profile errors never render private content or redirect in a loop', async () => {
  const page = harness(async () => ({ error: 'Profile unavailable.' }), { requiredDestination: '/app/today', children: 'PRIVATE' })
  Object.assign(page.auth, { isLoading: false, session })
  page.render(); await tick()
  assert.doesNotMatch(JSON.stringify(page.render()), /PRIVATE/)
  assert.equal(page.render().type, 'main')
  assert.equal(page.calls.resolve, 1)
})
test('return paths are internal, allowlisted, and cannot bypass onboarding', () => {
  for (const value of ['https://evil.example', '//evil.example', '/\\evil.example', '/app/../login', '/app/today?next=https://evil.example', '/app/%2f%2fevil.example', '/auth/callback', {}, null]) {
    assert.equal(returnPaths.safeReturnPath(value), null)
    assert.equal(returnPaths.destinationWithReturnPath('/app/today', value), '/app/today')
  }
  assert.equal(returnPaths.destinationWithReturnPath('/onboarding', '/app/settings'), '/onboarding')
  assert.equal(returnPaths.destinationWithReturnPath('/app/today', '/onboarding'), '/app/today')
  assert.equal(returnPaths.destinationWithReturnPath('/app/today', '/app/settings'), '/app/settings')
  assert.equal(returnPaths.safeReturnPath('/app/match/a-123'), '/app/match/a-123')
})

const safetyReturn='/app/safety?conversation=00000000-0000-4000-8000-000000000007'
test('a completed account returns to its exact Safety conversation after Login resolution',async()=>{
  const page=harness(async()=>({destination:'/app/today'}),{returnTo:safetyReturn})
  page.auth.isLoading=false
  assert.equal(page.render().type,'main');assert.equal(page.calls.resolve,0)
  Object.assign(page.auth,{session})
  assert.equal(page.render().type,'main');await tick()
  assert.equal(page.render().props.to,safetyReturn)
  assert.equal(page.render().props.replace,true)
  assert.equal(returnPaths.destinationWithReturnPath('/onboarding',safetyReturn),'/onboarding')
})
for(const destination of ['/onboarding','/app/today'])test(`Disclosure login return preserves the verified ${destination} gate`,async()=>{
  const returnTo='/app/disclosure'
  const guard=harness(async()=>({destination}),{requiredDestination:'/app/today',returnTo,children:'PROTECTED_DISCLOSURE'})
  guard.auth.isLoading=false
  const login=guard.render()
  assert.equal(login.type,'navigate');assert.equal(login.props.to,'/login')
  assert.equal(login.props.state.returnTo,returnTo);assert.equal(guard.calls.resolve,0)
  const page=harness(async()=>({destination}),{returnTo:login.props.state.returnTo})
  Object.assign(page.auth,{session,isLoading:false})
  assert.equal(page.render().type,'main');await tick()
  assert.equal(page.render().props.to,destination==='/app/today'?returnTo:'/onboarding')
  assert.equal(page.render().props.replace,true)
})
for(const destination of ['/onboarding','/app/today'])test(`verified ${destination} account returns to Account Privacy after Login`,async()=>{
  const page=harness(async()=>({destination}),{returnTo:'/account-privacy'})
  Object.assign(page.auth,{session,isLoading:false})
  assert.equal(page.render().type,'main');await tick()
  assert.equal(page.render().props.to,'/account-privacy')
  assert.equal(page.render().props.replace,true)
})
test('the privacy exception never skips session, profile-resolution errors or recovery checks',async()=>{
  const page=harness(async()=>({error:'Session or profile unavailable.'}),{returnTo:'/account-privacy'})
  page.auth.isLoading=false
  assert.equal(page.render().type,'main');assert.equal(page.calls.resolve,0)
  Object.assign(page.auth,{session})
  page.render();await tick();assert.equal(page.render().type,'main')
  page.auth.error='Session unavailable.'
  assert.equal(page.render().type,'main')
  for(const recovery of ['active','blocked']){
    page.auth.error=null;page.auth.recovery=recovery
    assert.equal(page.render().props.to,'/reset-password')
  }
})
test('a lost session cannot restore a stale Account Privacy return after resolution',async()=>{
  let finish
  const page=harness(()=>new Promise(resolve=>{finish=resolve}),{returnTo:'/account-privacy'})
  Object.assign(page.auth,{session,isLoading:false});page.render()
  page.auth.session=null;page.render()
  finish({destination:'/onboarding'});await tick()
  assert.equal(page.render().type,'main')
})
test('all existing destinations retain onboarding gating; only exact Account Privacy is exempt',()=>{
  for(const path of ['/app/today','/app/chat','/app/connections','/app/profile','/app/settings','/app/preferences','/app/disclosure',
    '/app/safety','/app/moderation','/app/chat/00000000-0000-4000-8000-000000000007','/app/match/a-123']){
    assert.equal(returnPaths.safeReturnPath(path),path)
    assert.equal(returnPaths.destinationWithReturnPath('/app/today',path),path)
    assert.equal(returnPaths.destinationWithReturnPath('/onboarding',path),'/onboarding')
  }
  assert.equal(returnPaths.safeReturnPath('/onboarding'),'/onboarding')
  assert.equal(returnPaths.safeReturnPath(safetyReturn),safetyReturn)
  assert.equal(returnPaths.safeReturnPath(safetyReturn.toUpperCase().replace('/APP/SAFETY?CONVERSATION=','/app/safety?conversation=')),
    safetyReturn.toUpperCase().replace('/APP/SAFETY?CONVERSATION=','/app/safety?conversation='))
})
test('malformed Safety context, unsupported queries and redirect tricks never become return destinations',async()=>{
  const invalid=[undefined,null,{},'', '/missing','https://outside.invalid/account-privacy','//outside.invalid/app/safety',
    '/\\outside.invalid','/%2f%2foutside.invalid','%2Faccount-privacy','/account-privacy/','/account-privacy?next=/app/today',
    '/account-privacy#section','/app/disclosure/','/app/disclosure?next=/app/today','/app/disclosure#section',
    '/%61pp/disclosure','/app/%64isclosure','/app/disclosure%3Fnext%3Dhttps%3A%2F%2Foutside.invalid',
    '//outside.invalid/app/disclosure','https://outside.invalid/app/disclosure',
    '/app/safety?conversation=', '/app/safety?conversation=not-a-uuid',
    safetyReturn+'&next=https://outside.invalid',safetyReturn+'&conversation=00000000-0000-4000-8000-000000000007',
    safetyReturn+'&',safetyReturn+'#section',safetyReturn+'\n',safetyReturn+'\r',safetyReturn+'\u0000',
    safetyReturn.replace('conversation=','CONVERSATION='),safetyReturn.replace('abcdef12','%61bcdef12'),
    '/app/safety?next=%2F%2Foutside.invalid','/app/safety/../account-privacy','/app/today\n']
  for(const value of invalid){
    assert.equal(returnPaths.safeReturnPath(value),null)
    for(const destination of ['/onboarding','/app/today'])assert.equal(returnPaths.destinationWithReturnPath(destination,value),destination)
  }
  const page=harness(async()=>({destination:'/app/today'}),{returnTo:invalid[4]})
  Object.assign(page.auth,{session,isLoading:false});page.render();await tick()
  assert.equal(page.render().props.to,'/app/today')
})

test('recovery callback goes to reset instead of resolving an onboarding destination', () => {
  const page = harness()
  Object.assign(page.auth, { session, isLoading: false, recovery: 'active' })
  const tree = page.render()
  assert.equal(tree.props.to, '/reset-password')
  assert.equal(tree.props.replace, true)
  assert.equal(page.calls.resolve, 0)
  assert.equal(page.calls.cleanup, 1)
})
test('active and interrupted recovery cannot expose private content', () => {
  for (const recovery of ['active', 'blocked']) {
    const page = harness(undefined, { requiredDestination: '/app/today', children: 'PRIVATE' })
    Object.assign(page.auth, { session, isLoading: false, recovery })
    assert.equal(page.render().props.to, '/reset-password')
    assert.equal(page.calls.resolve, 0)
  }
})

test('completion crossing to the app rechecks the database instead of reusing the onboarding decision', async () => {
  let destination = '/onboarding'
  const props = { requiredDestination: '/onboarding', children: 'ONBOARDING' }
  const page = harness(async () => ({ destination }), props)
  Object.assign(page.auth, { session, isLoading: false })
  page.render(); await tick()
  assert.equal(page.render().props.children, 'ONBOARDING')
  destination = '/app/today'
  props.requiredDestination = '/app/today'
  props.children = 'APP'
  assert.equal(page.render().type, 'main')
  await tick()
  assert.equal(page.render().props.children, 'APP')
  assert.equal(page.calls.resolve, 2)
})

test('only exact Profile child returns are admitted and none bypass onboarding',async()=>{
 const {loadTs}=await import('./load-ts.mjs')
 const {safeReturnPath,destinationWithReturnPath}=await loadTs('../src/auth/return-path.ts')
 for(const path of ['/app/profile/edit','/app/profile/interests','/app/profile/photos']){
  assert.equal(safeReturnPath(path),path)
  assert.equal(destinationWithReturnPath('/onboarding',path),'/onboarding')
  assert.equal(destinationWithReturnPath('/app/today',path),path)
  for(const bad of [path+'?next=/app/today',path+'#fragment',path+'/extra',path.replace('/profile/','/profile%2f/'),'https://attacker.invalid'+path,'//attacker.invalid'+path])assert.equal(safeReturnPath(bad),null)
 }
})

test('completed Google reauthentication returns only to account privacy and never submits deletion',async()=>{
 const h=harness(async()=>({destination:'/app/today'}),{callback:true},'/account-privacy');h.auth.session=session;h.auth.isLoading=false;h.render();await tick();const node=h.render();assert.equal(node.type,'navigate');assert.equal(node.props.to,'/account-privacy')
})
test('pending registration cannot use a reauthentication return to bypass completion',async()=>{
 const h=harness(async()=>({destination:'/signup'}),{callback:true},'/account-privacy');h.auth.session=session;h.auth.isLoading=false;h.render();await tick();assert.equal(h.render().props.to,'/signup')
})
