import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const pageSource = await readFile(new URL('../src/pages/VerifyEmailPage.tsx', import.meta.url), 'utf8')
const helperSource = await readFile(new URL('../src/auth/email-verification.ts', import.meta.url), 'utf8')
const compile = code => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2023 } }).outputText

function find(node, predicate) {
  if (!node || typeof node !== 'object') return undefined
  if (predicate(node)) return node
  for (const child of [node.props?.children].flat(Infinity)) {
    const result = find(child, predicate)
    if (result) return result
  }
}

function harness(resend = async () => ({ error: null })) {
  const states = [], refs = [], calls = []
  let stateIndex = 0, refIndex = 0
  const recovery = { recoveryEmailError: email => !email ? 'Enter your email address.' : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? '' : 'Enter a valid email address.' }
  const helperExports = {}
  runInNewContext(compile(helperSource), { exports: helperExports, require: name => name === './recovery' ? recovery : require(name) })
  const auth = { isLoading: false, session: null, error: null }
  const mocks = {
    react: {
      useEffect() {},
      useState(initial) { const index = stateIndex++; if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial; return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value }] },
      useRef(initial) { const index = refIndex++; return refs[index] ??= { current: initial } },
    },
    'react-router-dom': { Link: 'a' },
    'lucide-react': { MailCheck: 'svg' },
    '../components/AuthLayout': { AuthLayout: 'main' },
    '../auth/useAuth': { useAuth: () => auth },
    '../components/AuthResolution': { AuthResolution: 'resolution' },
    '../lib/supabase': { supabase: { auth: { resend: async (...args) => { calls.push(args); return resend(...args) } } } },
    '../auth/email-verification': helperExports,
  }
  const exports = {}
  runInNewContext(compile(pageSource), { exports, window: { location: { origin: 'https://beyuno.example' } }, require: name => mocks[name] ?? require(name) })
  function render() {
    stateIndex = 0; refIndex = 0
    const node = exports.VerifyEmailPage()
    return typeof node.type === 'function' && node.type.name === 'VerifyEmailForm' ? node.type() : node
  }
  function input(value) { find(render(), node => node.props?.id === 'verification-email').props.onChange({ target: { value } }) }
  function submit() { return find(render(), node => node.type === 'form').props.onSubmit({ preventDefault() {}, currentTarget: { elements: { namedItem: () => ({ focus() {} }) } } }) }
  return { calls, states, render, input, submit }
}

test('resend normalizes the address, uses signup type and preserves the callback', async () => {
  const page = harness()
  page.input('  Person@Example.COM  ')
  await page.submit()
  assert.equal(page.calls.length, 1)
  assert.deepEqual(JSON.parse(JSON.stringify(page.calls[0][0])), {
    type: 'signup', email: 'person@example.com', options: { emailRedirectTo: 'https://beyuno.example/auth/callback' },
  })
  assert.match(JSON.stringify(page.render()), /If an eligible signup exists for this address/)
})

test('missing or invalid email is rejected locally without contacting Auth', async () => {
  const page = harness()
  await page.submit()
  assert.equal(page.calls.length, 0)
  assert.match(JSON.stringify(page.render()), /Enter your email address/)
  page.input('not-an-email')
  await page.submit()
  assert.equal(page.calls.length, 0)
  assert.match(JSON.stringify(page.render()), /Enter a valid email address/)
})

test('account-specific outcomes use the same generic success response', async () => {
  for (const error of [{ status: 400, code: 'user_not_found', message: 'private detail' }, { status: 422, message: 'already confirmed' }]) {
    const page = harness(async () => ({ error }))
    page.input('person@example.com')
    await page.submit()
    const rendered = JSON.stringify(page.render())
    assert.match(rendered, /If an eligible signup exists for this address/)
    assert.doesNotMatch(rendered, /private detail|already confirmed|user_not_found/)
  }
})

test('pending request blocks duplicate clicks', async () => {
  let finish
  const page = harness(() => new Promise(resolve => { finish = resolve }))
  page.input('person@example.com')
  const pending = page.submit()
  await page.submit()
  assert.equal(page.calls.length, 1)
  assert.equal(find(page.render(), node => node.type === 'button').props.disabled, true)
  finish({ error: null })
  await pending
})

test('client cooldown prevents another request after completion', async () => {
  const page = harness()
  page.input('person@example.com')
  await page.submit()
  page.input('another@example.com')
  await page.submit()
  assert.equal(page.calls.length, 1)
  assert.equal(find(page.render(), node => node.type === 'button').props.disabled, true)
  assert.match(JSON.stringify(page.render()), /request another email in/)
})

test('provider rate limits and network failures are safe and never retried', async () => {
  for (const resend of [
    async () => ({ error: { status: 429, message: 'private provider detail' } }),
    async () => { throw new Error('private network detail') },
    async () => ({ error: { status: 503, message: 'private provider detail' } }),
  ]) {
    const page = harness(resend)
    page.input('person@example.com')
    await page.submit()
    assert.equal(page.calls.length, 1)
    const rendered = JSON.stringify(page.render())
    assert.doesNotMatch(rendered, /private provider detail|private network detail/)
    assert.match(rendered, /role":"alert"/)
  }
})
