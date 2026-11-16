import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const source = await readFile(new URL('../src/pages/SignupPage.tsx', import.meta.url), 'utf8')
const helperSource = await readFile(new URL('../src/lib/signup.ts', import.meta.url), 'utf8')
const compile = code => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2023 } }).outputText
const helpers = { exports: {} }
// The CommonJS VM has no import.meta; model the development build explicitly.
// Production-build rejection is covered separately by netlify-deployment.test.mjs.
runInNewContext(compile(helperSource.replaceAll('import.meta.env?.PROD', 'false')), { exports: helpers.exports })
const valid = { email: ' person@example.com ', password: 'LongPassword123', birthDate: '2000-02-29', ageConfirmed: true, termsAccepted: true, privacyAcknowledged:true }

// Isolate the page from React rendering and the network. Exercise its actual
// submit handler, retaining hook values across renders for loading/error checks.
function pageHarness({ url = 'http://127.0.0.1:55321', development = true, origin = 'http://localhost:5173', release = null, freshRelease = async () => release, values = valid, signup = async () => ({ error: null }), auth = { session: null, isLoading: false, error: null,recovery:'none' } } = {}) {
  if (auth.recovery===undefined) auth.recovery='none'
  const states = []
  const refs = []
  const calls = []
  const navigations = []
  let cleanup
  let stateIndex = 0
  let refIndex = 0
  const mocks = {
    react: {
      useEffect(effect) { if (!cleanup) cleanup = effect() },
      useState(initial) {
        const index = stateIndex++
        if (!(index in states)) states[index] = index === 0 ? values : initial
        return [states[index], next => { states[index] = typeof next === 'function' ? next(states[index]) : next }]
      },
      useRef(initial) { const index = refIndex++; return refs[index] ??= { current: initial } },
    },
    'react-router-dom': { Link: 'a', useNavigate: () => (...args) => navigations.push(args) },
    '../components/AuthLayout': { AuthLayout: 'main' },
    '../components/LogoutButton':{LogoutButton:'logout'},
    '../components/AuthResolution': { AuthResolution: 'resolution' },
    '../auth/useAuth': { useAuth: () => auth },
    '../auth/usePublicRegistrationPolicy': {usePublicRegistrationPolicy:()=>({mode:'public_open_beta',enabled:!!release,google_enabled:false})},
    '../auth/public-registration':{completePublicRegistration:async()=>{throw Error('not expected')}},
    '../auth/google-oauth':{continueWithGoogle:async()=>{throw Error('not expected')}},
    '../auth/useRegistrationRelease': { useRegistrationRelease: () => ({ status: release ? 'ready' : 'closed', release }) },
    '../auth/registration-release': {
      loadRegistrationRelease: freshRelease,
      sameRegistrationRelease: (a, b) => a.terms.version === b.terms.version && a.terms.sha256 === b.terms.sha256 && a.privacy.version === b.privacy.version && a.privacy.sha256 === b.privacy.sha256,
    },
    '../lib/signup': helpers.exports,
    '../lib/supabase': { supabase: { auth: { signUp: async payload => { calls.push(payload); return signup(payload) } } } },
    'lucide-react': { ArrowRight: 'svg', Eye: 'svg', EyeOff: 'svg' },
  }
  const exports = {}
  runInNewContext(compile(source.replaceAll('import.meta.env.VITE_SUPABASE_URL', JSON.stringify(url)).replaceAll('import.meta.env.DEV', JSON.stringify(development))), {
    exports,
    crypto:{randomUUID:()=> '00000000-0000-4000-8000-000000000001'},
    window: { location: { origin } },
    AbortController,
    require: name => mocks[name] ?? require(name),
  })
  function render() { stateIndex = 0; refIndex = 0; const node=exports.SignupPage();return typeof node.type==='function'&&node.type.name==='SignupForm'?node.type(node.props):node }
  function find(node, predicate) {
    if (!node || typeof node !== 'object') return undefined
    if (predicate(node)) return node
    for (const child of [node.props?.children].flat(Infinity)) {
      const result = find(child, predicate)
      if (result) return result
    }
  }
  const submit = () => find(render(), node => node.type === 'form').props.onSubmit({ preventDefault() {}, currentTarget: { elements: { namedItem: () => ({ focus() {} }) } } })
  return { states, calls, navigations, render, find, submit, unmount: () => cleanup?.() }
}

test('sends exact metadata and navigates only to email verification', async () => {
  const page = pageHarness()
  await page.submit()
  assert.equal(page.calls.length, 1)
  assert.deepEqual(JSON.parse(JSON.stringify(page.calls[0])), {
    email: 'person@example.com', password: valid.password,
    options: { emailRedirectTo: 'http://localhost:5173/auth/callback', data: { birth_date: '2000-02-29', age_confirmed: true, terms_accepted: true, terms_version: 'dev-0.1' } },
  })
  assert.equal(page.navigations[0][0], '/verify-email')
})
test('Linux signup uses the same legal metadata and localhost confirmation callback', async () => {
  const page = pageHarness({ url: 'http://127.0.0.1:56321' })
  await page.submit()
  assert.equal(page.calls.length, 1)
  assert.equal(page.calls[0].options.emailRedirectTo, 'http://localhost:5173/auth/callback')
  assert.equal(page.calls[0].options.data.terms_version, 'dev-0.1')
  assert.equal(page.navigations[0][0], '/verify-email')
})
test('production builds reject both local signup targets even on direct handler invocation', async () => {
  for (const url of ['http://127.0.0.1:55321', 'http://127.0.0.1:56321']) {
    const page = pageHarness({ url, development: false })
    await page.submit()
    assert.equal(page.calls.length, 0)
    assert.equal(page.find(page.render(), node => node.props?.type === 'submit').props.disabled, true)
  }
})
test('Signup hides the form while loading, authenticated, recovering, or unable to resolve auth', () => {
  for (const auth of [{ isLoading: true }, { session: { user: { id: 'one' } } }, { error: 'Session unavailable.' }, { recovery: 'active' }, { recovery: 'blocked' }]) {
    const page = pageHarness({ auth })
    assert.equal(page.render().type, 'resolution')
    assert.equal(page.find(page.render(), node => node.type === 'form'), undefined)
    assert.equal(page.calls.length, 0)
  }
})
test('anonymous Signup retains registration form', () => {
  const page = pageHarness()
  assert.ok(page.find(page.render(), node => node.type === 'form'))
})
test('blocks remote submissions even when the handler is invoked directly', async () => {
  const page = pageHarness({ url: 'https://example.supabase.co' })
  await page.submit()
  assert.equal(page.calls.length, 0)
  assert.match(page.states[2], /local Supabase/)
  assert.equal(page.find(page.render(), node => node.props?.type === 'submit').props.disabled, true)
})
test('invalid fields never reach Supabase', async () => {
  const page = pageHarness({ values: { ...valid, termsAccepted: false, ageConfirmed: false, birthDate: '2099-01-01' } })
  await page.submit()
  assert.equal(page.calls.length, 0)
  assert.ok(page.states[1].birthDate)
  assert.ok(page.states[1].ageConfirmed)
  assert.ok(page.states[1].termsAccepted)
})
test('loading locks fields and prevents duplicate requests', async () => {
  let finish
  const page = pageHarness({ signup: () => new Promise(resolve => { finish = resolve }) })
  const pending = page.submit()
  assert.equal(page.find(page.render(), node => node.type === 'fieldset').props.disabled, true)
  await page.submit()
  assert.equal(page.calls.length, 1)
  finish({ error: null })
  await pending
  assert.equal(page.states[3], false)
})
test('server and network failures stay on signup and release loading state', async () => {
  for (const signup of [async () => ({ error: { message: 'Invalid terms version' } }), async () => { throw new Error('offline') }]) {
    const page = pageHarness({ signup })
    await page.submit()
    assert.equal(page.navigations.length, 0)
    assert.ok(page.states[2])
    assert.equal(page.states[3], false)
  }
})
test('password visibility toggle changes input type and accessible label', () => {
  const page = pageHarness()
  assert.equal(page.find(page.render(), node => node.props?.id === 'password').props.type, 'password')
  page.find(page.render(), node => node.props?.['aria-label'] === 'Show password').props.onClick()
  assert.equal(page.find(page.render(), node => node.props?.id === 'password').props.type, 'text')
  assert.ok(page.find(page.render(), node => node.props?.['aria-label'] === 'Hide password'))
})
const release = { terms: { version: 'beta-2026-11', sha256: 'a'.repeat(64) }, privacy: { version: 'beta-2026-11', sha256: 'b'.repeat(64) } }
const hosted = { url: 'https://exampleprojectrefabc.supabase.co', origin: 'https://beyuno.example.invalid', development: false, release }
test('reviewed hosted release revalidates before dispatch and submits its exact Terms version through existing Auth', async () => {
  const page = pageHarness(hosted); await page.submit()
  assert.equal(page.calls.length, 1); assert.equal(page.calls[0].options.data.terms_version, 'beta-2026-11')
  assert.equal(page.calls[0].options.emailRedirectTo, hosted.origin + '/auth/callback'); assert.equal(page.navigations[0][0], '/verify-email')
})
test('withdrawn or changed legal release stops signup and clears prior Terms consent', async () => {
  for (const fresh of [null, { ...release, terms: { ...release.terms, sha256: 'c'.repeat(64) } }, { ...release, privacy: { ...release.privacy, version: 'updated-v2' } }]) {
    const page = pageHarness({ ...hosted, freshRelease: async () => fresh }); await page.submit()
    assert.equal(page.calls.length, 0); assert.equal(page.states[0].termsAccepted, false); assert.match(page.states[2], /Reload/)
  }
})
test('registration recheck cannot create accounts after unmount, account switching or Auth recovery', async () => {
  for (const mode of ['unmount', 'session', 'recovery']) {
    let finish; const auth = { session: null, isLoading: false, error: null, recovery: 'none' }
    const page = pageHarness({ ...hosted, auth, freshRelease: () => new Promise(resolve => { finish = resolve }) })
    const pending = page.submit()
    if (mode === 'unmount') page.unmount()
    if (mode === 'session') auth.session = { user: { id: 'other' } }
    if (mode === 'recovery') auth.recovery = 'active'
    finish(release); await pending; assert.equal(page.calls.length, 0)
  }
})
