import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import ts from 'typescript'

const require = createRequire(import.meta.url)
async function compile(path) {
  return ts.transpileModule(await readFile(new URL(path, import.meta.url), 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2023,
  } }).outputText
}
const loginCode = await compile('../src/pages/LoginPage.tsx')
const logoutCode = await compile('../src/components/LogoutButton.tsx')
const helpers = {}
runInNewContext(await compile('../src/auth/login.ts'), { exports: helpers })
const session = { user: { id: 'user-a' } }

function find(node, predicate) {
  if (!node || typeof node !== 'object') return undefined
  if (predicate(node)) return node
  for (const child of [node.props?.children].flat(Infinity)) {
    const result = find(child, predicate)
    if (result) return result
  }
}
function harness({ signupResult, signIn, signOut = async () => true, logout = false, returnTo = '/app/today' } = {}) {
  const auth = { session: null, isLoading: false, error: null, signOut }
  const states = [], refs = [], calls = [], navigations = []
  let stateIndex = 0, refIndex = 0
  const mocks = {
    react: {
      useState(initial) {
        const index = stateIndex++
        if (!(index in states)) states[index] = initial
        return [states[index], next => { states[index] = typeof next === 'function' ? next(states[index]) : next }]
      },
      useRef(initial) { const index = refIndex++; return refs[index] ??= { current: initial } },
      useEffect() {},
    },
    'react-router-dom': { Link: 'a', useLocation: () => ({ state: { returnTo } }), useNavigate: () => (...args) => navigations.push(args) },
    '../auth/useAuth': { useAuth: () => auth },
    '../auth/login': helpers,
    '../components/AuthLayout': { AuthLayout: 'main' },
    '../components/AuthResolution': { AuthResolution: 'resolution' },
    'lucide-react': { Eye: 'svg', EyeOff: 'svg', LogOut: 'svg' },
    '../lib/supabase': { supabase: { auth: { signInWithPassword: async payload => {
      calls.push(payload)
      if (signIn) return signIn(payload)
      const result = signupResult ?? { data: { session }, error: null }
      if (!result.error && result.data?.session) auth.session = result.data.session
      return result
    } } } },
  }
  const exports = {}
  runInNewContext(logout ? logoutCode : loginCode, { exports, require: name => mocks[name] ?? require(name) })
  function render() { stateIndex = 0; refIndex = 0; return logout ? exports.LogoutButton() : exports.LoginPage() }
  const input = (id, value) => find(render(), node => node.props?.id === id).props.onChange({ target: { value } })
  const submit = () => find(render(), node => node.type === 'form').props.onSubmit({ preventDefault() {}, currentTarget: { elements: { namedItem: () => ({ focus() {} }) } } })
  const clickLogout = () => find(render(), node => node.type === 'button').props.onClick()
  return { auth, calls, navigations, states, render, input, submit, clickLogout }
}
test('Login sends trimmed email and unchanged password, then delegates to shared resolution', async () => {
  const page = harness()
  page.input('email', ' person@example.com '); page.input('password', ' existing-password ')
  await page.submit()
  assert.equal(page.calls.length, 1)
  assert.equal(page.calls[0].email, 'person@example.com')
  assert.equal(page.calls[0].password, ' existing-password ')
  assert.equal(page.render().type, 'resolution')
  assert.equal(page.states[1], '')
  assert.equal(page.navigations.length, 0)
})
test('successful Login forwards Safety context, Account Privacy and Disclosure to the shared guarded resolver',async()=>{
  for(const returnTo of ['/app/safety?conversation=abcdef12-3456-4789-abcd-1234567890ab','/account-privacy','/app/disclosure']){
    const page=harness({returnTo})
    assert.equal(find(page.render(),node=>node.type==='resolution'),undefined)
    page.input('email','person@example.com');page.input('password','existing-password')
    await page.submit()
    assert.equal(page.render().type,'resolution')
    assert.equal(page.render().props.returnTo,returnTo)
    assert.equal(page.calls.length,1);assert.equal(page.navigations.length,0)
  }
})
test('Logout has secondary styling, a decorative icon, and accessible button text', () => {
  const tree = harness({ logout: true }).render()
  const button = find(tree, node => node.type === 'button')
  assert.equal(button.props.className, 'auth-logout')
  assert.equal(button.props.type, 'button')
  assert.match(JSON.stringify(button), /Log out/)
  assert.equal(find(button, node => node.type === 'svg').props['aria-hidden'], 'true')
})
test('Login validates empty fields and invalid email without applying signup strength rules', async () => {
  const page = harness()
  await page.submit()
  assert.ok(page.states[2].email); assert.ok(page.states[2].password)
  page.input('email', 'invalid'); page.input('password', 'short')
  await page.submit()
  assert.ok(page.states[2].email); assert.equal(page.states[2].password, undefined)
  assert.equal(page.calls.length, 0)
})
for (const [code, expected] of [['invalid_credentials', /email or password is incorrect/], ['email_not_confirmed', /confirm your email/], ['unexpected', /couldn’t log you in/]]) {
  test(`Login handles ${code} without exposing raw server messages`, async () => {
    const page = harness({ signupResult: { data: { session: null }, error: { code, message: 'sensitive server detail' } } })
    page.input('email', 'person@example.com'); page.input('password', 'password')
    await page.submit()
    assert.match(page.states[3], expected)
    assert.doesNotMatch(page.states[3], /sensitive/)
    assert.equal(page.render().type, 'main')
    assert.equal(page.states[4], false)
  })
}
test('Login handles rejected network requests and SDK network errors', async () => {
  const page = harness({ signIn: async () => { throw new Error('network secret') } })
  page.input('email', 'person@example.com'); page.input('password', 'password')
  await page.submit()
  assert.match(page.states[3], /connection/)
  assert.match(helpers.loginErrorMessage({ name: 'AuthRetryableFetchError' }), /connection/)
  assert.equal(page.states[4], false)
})
test('Login loading disables controls and blocks duplicate submissions', async () => {
  let finish
  const page = harness({ signIn: () => new Promise(resolve => { finish = resolve }) })
  page.input('email', 'person@example.com'); page.input('password', 'password')
  const pending = page.submit()
  assert.equal(find(page.render(), node => node.type === 'fieldset').props.disabled, true)
  await page.submit()
  assert.equal(page.calls.length, 1)
  finish({ data: { session: null }, error: { code: 'invalid_credentials' } })
  await pending
  assert.equal(page.states[4], false)
})
test('already authenticated and initializing Login uses shared resolution without a form', () => {
  const page = harness()
  page.auth.isLoading = true
  assert.equal(page.render().type, 'resolution')
  page.auth.isLoading = false; page.auth.session = session
  assert.equal(page.render().type, 'resolution')
  assert.equal(page.calls.length, 0)
})
test('Login password visibility toggle is accessible', () => {
  const page = harness()
  find(page.render(), node => node.props?.['aria-label'] === 'Show password').props.onClick()
  assert.equal(find(page.render(), node => node.props?.id === 'password').props.type, 'text')
  assert.ok(find(page.render(), node => node.props?.['aria-label'] === 'Hide password'))
})
test('Logout success replaces history with Login and prevents duplicate calls', async () => {
  let finish, count = 0
  const page = harness({ logout: true, signOut: () => { count++; return new Promise(resolve => { finish = resolve }) } })
  const pending = page.clickLogout()
  assert.equal(find(page.render(), node => node.type === 'button').props.disabled, true)
  await page.clickLogout()
  assert.equal(count, 1)
  finish(true); await pending
  assert.equal(page.navigations[0][0], '/login')
  assert.equal(page.navigations[0][1].replace, true)
})
test('Logout failure remains recoverable and does not navigate', async () => {
  for (const signOut of [async () => false, async () => { throw new Error('secret') }]) {
    const page = harness({ logout: true, signOut })
    await page.clickLogout()
    assert.equal(page.navigations.length, 0)
    assert.match(page.states[1], /try again/)
    assert.equal(page.states[0], false)
  }
})
