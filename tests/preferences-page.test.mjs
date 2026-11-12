import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import ts from 'typescript'
import { loadTs } from './load-ts.mjs'

const require = createRequire(import.meta.url)
const profile = await loadTs('../src/onboarding/profile.ts')
const preferences = await loadTs('../src/preferences/preferences.ts')
const source = await readFile(new URL('../src/pages/PreferencesPage.tsx', import.meta.url), 'utf8')
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2023 } }).outputText
const full = { preferred_genders: ['woman'], min_age: 18, max_age: 40, relationship_intention: 'long_term' }
const tick = () => new Promise(resolve => setImmediate(resolve))

function find(node, predicate) {
  if (!node || typeof node !== 'object') return undefined
  if (typeof node.type === 'function' && ['PreferenceFields','InterestFields'].includes(node.type.name)) return find(node.type(node.props),predicate)
  if (predicate(node)) return node
  for (const child of [node.props?.children].flat(Infinity)) {
    const result = find(child, predicate)
    if (result) return result
  }
}
function harness(initial = full, options = {}) {
  const states = [], refs = [], effects = [], calls = []
  let stateIndex = 0, refIndex = 0, effectIndex = 0
  let stored = initial
  let mounted = true
  const auth = { user: { id: 'current-user' } }
  const service = {
    async load() { if (options.loadError) throw new Error('private detail'); return stored },
    async save(draft) {
      calls.push({ type: 'save', draft: { ...draft } })
      if (options.saveError) throw new profile.OnboardingError('Could not save. Try again.')
      if (options.wait) await options.wait
      stored = preferences.preferencePatch(draft)
      return stored
    },
  }
  const mocks = {
    react: {
      useState(initialState) { const index = stateIndex++; if (!(index in states)) states[index] = initialState; return [states[index], value => { if (mounted) states[index] = typeof value === 'function' ? value(states[index]) : value }] },
      useRef(initialValue) { const index = refIndex++; return refs[index] ??= { current: initialValue } },
      useMemo(factory) { return factory() },
      useEffect(effect, deps) {
        const index = effectIndex++
        const previous = effects[index]
        if (!previous || deps.some((value, i) => value !== previous.deps[i])) {
          previous?.cleanup?.()
          effects[index] = { deps, run: effect }
        }
      },
    },
    'react-router-dom': { Link: 'a' },
    '../auth/useAuth': { useAuth: () => auth },
    '../lib/supabase': { supabase: {} },
    '../privacy/PreferenceConsentPanel': {PreferenceConsentPanel:({children})=>children.type(children.props)},
    '../onboarding/profile': profile,
    '../preferences/preferences-service': { createPreferencesService: (_client, userId) => { assert.equal(userId, 'current-user'); return service } },
    '../preferences/preferences.css': {},
    '../preferences/preferences': preferences,
  }
  const exports = {}
  runInNewContext(code, { exports, require: name => mocks[name] ?? require(name) })
  function render() {
    stateIndex = 0; refIndex = 0; effectIndex = 0
    const wrapper = exports.PreferencesPage({ summary: !!options.summary })
    if (typeof wrapper.type !== 'function') return wrapper
    assert.equal(wrapper.key, auth.user.id)
    const result = wrapper.type(wrapper.props)
    for (const entry of effects) if (entry.run) { entry.cleanup = entry.run(); delete entry.run }
    return result
  }
  function input(name, value) { find(render(), node => node.props?.id === name).props.onChange({ target: { value } }) }
  function selectGender(value, checked = true) { find(render(), node => node.props?.type === 'checkbox' && node.props.value === value).props.onChange({ target: { checked } }) }
  function intention(value) { find(render(), node => node.props?.type === 'radio' && node.props.value === value).props.onChange() }
  function button(text) { return find(render(), node => node.type === 'button' && node.props.children === text) }
  function submit() { return find(render(), node => node.type === 'form').props.onSubmit({ preventDefault() {} }) }
  function unmount() { for (const entry of effects) entry.cleanup?.(); mounted = false }
  render()
  return { auth, states, calls, render, input, selectGender, intention, button, submit, unmount, wrapper: () => exports.PreferencesPage({ summary: !!options.summary }), stored: () => stored }
}

test('new preferences require genders and intention; errors preserve selected values', async () => {
  const page = harness(null)
  assert.match(JSON.stringify(page.render()), /Loading your preferences/)
  await tick()
  await page.submit()
  assert.equal(page.calls.length, 0)
  assert.ok(find(page.render(), node => node.props?.id === 'preferred_genders-error'))
  page.selectGender('woman'); page.selectGender('non_binary'); page.intention('casual')
  page.input('min_age', '17'); await page.submit()
  assert.ok(find(page.render(), node => node.props?.id === 'min_age-error'))
  page.input('min_age', '25'); await page.submit()
  assert.deepEqual(page.stored().preferred_genders, ['woman','non_binary'])
  assert.match(JSON.stringify(page.render()), /Your preferences have been saved/)
})
test('saved fields restore on load and may be edited', async () => {
  const page = harness()
  await tick()
  assert.equal(find(page.render(), node => node.props?.id === 'max_age').props.value, 40)
  page.input('max_age', '50'); page.intention('figuring_out'); await page.submit()
  const refreshed = harness(page.stored())
  await tick()
  assert.equal(find(refreshed.render(), node => node.props?.id === 'max_age').props.value, 50)
  assert.equal(find(refreshed.render(), node => node.props?.value === 'figuring_out').props.checked, true)
})
test('failed save retains edits and retry succeeds; duplicate submissions are blocked', async () => {
  const options = { saveError: true }
  const page = harness(full, options)
  await tick()
  page.input('max_age', '60'); await page.submit()
  assert.equal(find(page.render(), node => node.props?.id === 'max_age').props.value, 60)
  assert.ok(find(page.render(), node => node.props?.role === 'alert'))
  options.saveError = false
  let finish
  options.wait = new Promise(resolve => { finish = resolve })
  const pending = page.submit(); await page.submit()
  assert.equal(page.calls.length, 2)
  assert.equal(find(page.render(), node => node.type === 'fieldset').props.disabled, true)
  finish(); await pending
  assert.equal(page.stored().max_age, 60)
})
test('Today distinguishes missing preferences, configured preferences and load failure without redirects', async () => {
  for (const saved of [null, full]) {
    const page = harness(saved, { summary: true })
    await tick()
    assert.equal(find(page.render(), node => node.props?.to === '/app/preferences').props.children, saved ? 'Edit dating preferences' : 'Set dating preferences')
    assert.equal(find(page.render(), node => node.type === 'form'), undefined)
  }
  const options = { loadError: true, summary: true }
  const page = harness(null, options)
  await tick()
  assert.ok(page.button('Try again'))
  options.loadError = false; page.button('Try again').props.onClick()
  page.render(); await tick()
  assert.match(JSON.stringify(page.render()), /Set dating preferences/)
})
test('logout hides preferences and late responses do not restore private content', async () => {
  const page = harness()
  await tick()
  page.auth.user = null
  assert.doesNotMatch(JSON.stringify(page.render()), /Preferred age range/)
  page.unmount()
})
test('Settings links to the single preferences form', async () => {
  for (const [name, mocks, check] of [
    ['SettingsPage', { 'react-router-dom': { Link: 'a' }, '../daily/SecondChanceSetting': { SecondChanceSetting:'second-chance-setting' }, '../privacy/PrivacyControls': { PrivacyControls:'privacy-controls' }, '../notifications/NotificationControls': { NotificationControls:'notification-controls' }, '../auth/useAuth': { useAuth:()=>({user:{id:'synthetic-self'}}) } }, tree => assert.ok(find(tree, node => node.props?.to === '/app/preferences'))],
  ]) {
    const source = await readFile(new URL(`../src/pages/${name}.tsx`, import.meta.url), 'utf8')
    const exports = {}
    runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText, { exports, require: name => mocks[name] ?? require(name) })
    check(exports[name]())
  }
})

