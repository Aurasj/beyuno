import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import ts from 'typescript'
import { loadTs } from './load-ts.mjs'

const require = createRequire(import.meta.url)
const profile = await loadTs('../src/onboarding/profile.ts')
const source = await readFile(new URL('../src/pages/OnboardingPage.tsx', import.meta.url), 'utf8')
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2023 } }).outputText
const empty = { first_name: null, gender: null, gender_custom: null, city: null, bio: null, onboarding_completed_at: null }
const full = { ...empty, first_name: 'Ana', gender: 'woman', city: 'Bucharest', bio: 'Books and coffee.' }
const tick = () => new Promise(resolve => setImmediate(resolve))

function find(node, predicate) {
  if (!node || typeof node !== 'object') return undefined
  if (predicate(node)) return node
  for (const child of [node.props?.children].flat(Infinity)) {
    const result = find(child, predicate)
    if (result) return result
  }
}
function harness(initial = empty, options = {}) {
  const states = [], refs = [], effects = [], calls = [], navigations = []
  let stateIndex = 0, refIndex = 0, effectIndex = 0
  let stored = { ...initial }
  let mounted = true
  const auth = { user: { id: 'current-user' } }
  const navigate = (...args) => navigations.push(args)
  const service = {
    async load() { if (options.loadError) throw new Error('private detail'); return { ...stored } },
    async save(draft, step) {
      calls.push({ type: 'save', step, draft: { ...draft } })
      if (options.saveError) throw new profile.OnboardingError('Could not save. Try again.')
      if (options.wait) await options.wait
      stored = { ...stored, ...profile.stepPatch(draft, step) }
      return { ...stored }
    },
    async complete(draft) {
      calls.push({ type: 'complete', draft })
      if (options.completeError) throw new profile.OnboardingError('Answers saved, completion failed. Please retry.')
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
    'react-router-dom': { useNavigate: () => navigate },
    '../auth/useAuth': { useAuth: () => auth },
    '../lib/supabase': { supabase: {} },
    '../onboarding/profile': profile,
    '../onboarding/profile-service': { createProfileService: (_client, userId) => { assert.equal(userId, 'current-user'); return service } },
    '../onboarding/onboarding.css': {},
  }
  const exports = {}
  runInNewContext(code, { exports, require: name => mocks[name] ?? require(name) })
  function render() {
    stateIndex = 0; refIndex = 0; effectIndex = 0
    const wrapper = exports.OnboardingPage()
    if (!auth.user) return wrapper
    assert.equal(wrapper.key, auth.user.id)
    const result = wrapper.type(wrapper.props)
    for (const entry of effects) if (entry.run) { entry.cleanup = entry.run(); delete entry.run }
    return result
  }
  function input(name, value) { find(render(), node => node.props?.id === name).props.onChange({ target: { value } }) }
  function choose(value) { find(render(), node => node.props?.type === 'radio' && node.props.value === value).props.onChange() }
  function button(text) { return find(render(), node => node.type === 'button' && node.props.children === text) }
  function edit(name) { find(render(), node => node.props?.['aria-label'] === `Edit ${name}`).props.onClick() }
  function submit() { return find(render(), node => node.type === 'form').props.onSubmit({ preventDefault() {} }) }
  function unmount() { for (const entry of effects) entry.cleanup?.(); mounted = false }
  render()
  return { states, calls, navigations, render, input, choose, button, edit, submit, unmount, stored: () => stored }
}

test('five-step navigation, custom gender, review edits and completion use the expected actions', async () => {
  const page = harness()
  await tick()
  await page.submit()
  assert.ok(page.states[3].first_name)
  page.input('first_name', ' Ana '); await page.submit()
  assert.equal(page.states[1], 1)
  assert.equal(find(page.render(), node => node.props?.id === 'gender_custom'), undefined)
  page.choose('self_describe')
  assert.ok(find(page.render(), node => node.props?.id === 'gender_custom'))
  await page.submit()
  assert.ok(page.states[3].gender_custom)
  page.input('gender_custom', 'Agender'); await page.submit()
  assert.equal(page.states[1], 2)
  page.input('city', 'Bucharest'); await page.submit()
  assert.equal(page.states[1], 3)
  page.input('bio', 'Books and coffee.'); await page.submit()
  assert.equal(page.states[1], 4)
  assert.match(JSON.stringify(page.render()), /Agender/)
  page.edit('first name')
  assert.equal(page.states[1], 0)
  assert.ok(page.button('Review'))
  page.input('first_name', 'Anca'); await page.submit()
  assert.equal(page.states[1], 4)
  assert.match(JSON.stringify(page.render()), /Anca/)
  await page.submit()
  assert.deepEqual(page.calls.map(call => call.type), ['save', 'save', 'save', 'save', 'save', 'complete'])
  assert.equal(page.navigations[0][0], '/app/disclosure')
  assert.equal(page.navigations[0][1].replace, true)
})
test('Back preserves unsaved answers and changing gender hides then clears the custom value on save', async () => {
  const page = harness({ ...full, gender: 'self_describe', gender_custom: 'Agender' })
  await tick()
  page.edit('gender')
  page.choose('non_binary')
  assert.equal(find(page.render(), node => node.props?.id === 'gender_custom'), undefined)
  await page.submit()
  assert.equal(page.stored().gender_custom, null)
  page.button('Back').props.onClick()
  page.input('bio', 'Still writing this…')
  page.button('Back').props.onClick()
  await page.submit()
  assert.equal(page.states[0].bio, 'Still writing this…')
})
test('refresh restores submitted answers and resumes at the first missing question', async () => {
  const first = harness()
  await tick()
  first.input('first_name', 'Ana'); await first.submit()
  first.choose('woman'); await first.submit()
  first.unmount()
  const refreshed = harness(first.stored())
  await tick()
  assert.equal(refreshed.states[1], 2)
  assert.equal(refreshed.states[0].first_name, 'Ana')
  assert.equal(refreshed.calls.length, 0)
})
test('failed save keeps input in place and can retry without advancing', async () => {
  const options = { saveError: true }
  const page = harness(empty, options)
  await tick()
  page.input('first_name', 'My unsaved name')
  await page.submit()
  assert.equal(page.states[1], 0)
  assert.equal(page.states[0].first_name, 'My unsaved name')
  assert.ok(page.states[5])
  options.saveError = false
  await page.submit()
  assert.equal(page.states[1], 1)
})
test('duplicate submits and unmounts cannot double-save or navigate after leaving', async () => {
  let finish
  const page = harness(empty, { wait: new Promise(resolve => { finish = resolve }) })
  await tick()
  page.input('first_name', 'Ana')
  const pending = page.submit()
  assert.equal(find(page.render(), node => node.type === 'fieldset').props.disabled, true)
  await page.submit()
  assert.equal(page.calls.length, 1)
  page.unmount(); finish(); await pending
  assert.equal(page.navigations.length, 0)
})
test('profile lookup failure shows retry without empty-data writes or raw errors', async () => {
  const options = { loadError: true }
  const page = harness(empty, options)
  await tick()
  assert.equal(page.states[0], null)
  assert.doesNotMatch(page.states[4], /private detail/)
  assert.equal(page.calls.length, 0)
  options.loadError = false
  page.button('Try loading again').props.onClick(); page.render(); await tick()
  assert.ok(page.states[0])
})
test('completion errors retain the review and permit explicit retry', async () => {
  const options = { completeError: true }
  const page = harness(full, options)
  await tick()
  await page.submit()
  assert.equal(page.states[1], 4)
  assert.equal(page.navigations.length, 0)
  assert.equal(page.states[0].bio, full.bio)
  options.completeError = false
  await page.submit()
  assert.equal(page.navigations[0][0], '/app/disclosure')
})
test('already-completed profiles leave onboarding without writes', async () => {
  const page = harness({ ...full, onboarding_completed_at: '2026-10-11T12:00:00Z' })
  await tick()
  assert.equal(page.navigations[0][0], '/app/today')
  assert.equal(page.calls.length, 0)
})
