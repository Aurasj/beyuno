import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import ts from 'typescript'
import { loadTs } from './load-ts.mjs'

const require = createRequire(import.meta.url)
const recovery = await loadTs('../src/auth/recovery.ts')
const signup = await loadTs('../src/lib/signup.ts')
const codes = {}
for (const page of ['ForgotPasswordPage', 'ResetPasswordPage']) {
  const source = await readFile(new URL(`../src/pages/${page}.tsx`, import.meta.url), 'utf8')
  codes[page] = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2023 } }).outputText
}
function find(node, predicate) {
  if (!node || typeof node !== 'object') return undefined
  if (predicate(node)) return node
  for (const child of [node.props?.children].flat(Infinity)) {
    const result = find(child, predicate)
    if (result) return result
  }
}
function harness(page = 'ForgotPasswordPage', request = async () => ({ error: null })) {
  const states = [], refs = [], calls = []
  let stateIndex = 0, refIndex = 0
  const auth = {
    isLoading: false, isResetting: false, recovery: 'none', session: null,
    error: null, callbackError: null, passwordUpdated: false,
    resetPassword: async password => { calls.push(password); auth.passwordUpdated = true; auth.session = null; return { error: null } },
  }
  const mocks = {
    react: {
      useState(initial) { const index = stateIndex++; if (!(index in states)) states[index] = initial; return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value }] },
      useRef(initial) { const index = refIndex++; return refs[index] ??= { current: initial } },
      useEffect() {},
    },
    'react-router-dom': { Link: 'a' },
    'lucide-react': { Eye: 'svg', EyeOff: 'svg' },
    '../components/AuthLayout': { AuthLayout: 'main' },
    '../components/LogoutButton': { LogoutButton: 'logout' },
    '../auth/useAuth': { useAuth: () => auth },
    '../auth/auth-destination': { cleanCallbackUrl() {} },
    '../auth/recovery': recovery,
    '../lib/signup': signup,
    '../lib/supabase': { supabase: { auth: { resetPasswordForEmail: async (...args) => { calls.push(args); return request() } } } },
  }
  const exports = {}
  runInNewContext(codes[page], { exports, window: { location: { origin: 'http://localhost:5173' } }, require: name => mocks[name] ?? require(name) })
  function render() { stateIndex = 0; refIndex = 0; return exports[page]() }
  const input = (id, value) => find(render(), node => node.props?.id === id).props.onChange({ target: { value } })
  const submit = () => find(render(), node => node.type === 'form').props.onSubmit({ preventDefault() {}, currentTarget: { elements: { namedItem: () => ({ focus() {} }) } } })
  return { auth, render, input, submit, calls, states }
}

test('Forgot Password rejects empty and malformed emails without a request', async () => {
  const page = harness()
  await page.submit()
  assert.match(page.states[1], /email address/)
  page.input('email', 'invalid')
  await page.submit()
  assert.equal(page.calls.length, 0)
})
test('Forgot Password sends trimmed email and the allowlisted reset callback URL', async () => {
  const page = harness()
  page.input('email', ' person@example.com ')
  await page.submit()
  assert.equal(page.calls[0][0], 'person@example.com')
  assert.equal(page.calls[0][1].redirectTo, 'http://localhost:5173/reset-password')
  assert.match(JSON.stringify(page.render()), /If an account exists/)
})
test('account-specific outcomes have the same generic confirmation', async () => {
  for (const result of [{ error: null }, { error: { code: 'user_not_found', status: 400, message: 'secret account detail' } }]) {
    const page = harness(undefined, async () => result)
    page.input('email', 'person@example.com'); await page.submit()
    const tree = JSON.stringify(page.render())
    assert.ok(tree.includes(recovery.RECOVERY_SUCCESS))
    assert.doesNotMatch(tree, /secret account/)
  }
})
test('Forgot Password blocks duplicates and displays loading', async () => {
  let finish
  const page = harness(undefined, () => new Promise(resolve => { finish = resolve }))
  page.input('email', 'person@example.com')
  const pending = page.submit()
  assert.equal(find(page.render(), node => node.type === 'fieldset').props.disabled, true)
  await page.submit()
  assert.equal(page.calls.length, 1)
  finish({ error: null }); await pending
})
test('Forgot Password exposes safe network and rate-limit recovery messages', async () => {
  for (const request of [async () => { throw new Error('secret') }, async () => ({ error: { status: 429 } }), async () => ({ error: { status: 503 } })]) {
    const page = harness(undefined, request)
    page.input('email', 'person@example.com'); await page.submit()
    assert.ok(page.states[2])
    assert.doesNotMatch(page.states[2], /secret/)
    assert.equal(page.states[3], false)
  }
})
test('ordinary login and interrupted recovery never render the reset form', () => {
  for (const status of ['none', 'blocked']) {
    const page = harness('ResetPasswordPage')
    Object.assign(page.auth, { recovery: status, session: { user: { id: 'user-a' } } })
    assert.equal(find(page.render(), node => node.type === 'form'), undefined)
    assert.match(JSON.stringify(page.render()), /Request a new reset link/)
  }
})
test('Reset Password validates, toggles visibility, and calls only centralized reset', async () => {
  const page = harness('ResetPasswordPage')
  Object.assign(page.auth, { recovery: 'active', session: { user: { id: 'user-a' } } })
  page.input('password', 'weak'); await page.submit()
  assert.equal(page.calls.length, 0)
  find(page.render(), node => node.props?.['aria-label'] === 'Show password').props.onClick()
  assert.equal(find(page.render(), node => node.props?.id === 'password').props.type, 'text')
  page.input('password', 'NewPassword123'); await page.submit()
  assert.deepEqual(page.calls, ['NewPassword123'])
  assert.match(JSON.stringify(page.render()), /Password updated/)
  assert.match(JSON.stringify(page.render()), /Back to Login/)
})
test('reset initialization and update loading hide the editable form', () => {
  const page = harness('ResetPasswordPage')
  page.auth.isLoading = true
  assert.equal(find(page.render(), node => node.type === 'form'), undefined)
  page.auth.isLoading = false; page.auth.isResetting = true
  assert.match(JSON.stringify(page.render()), /Updating your password/)
})
