import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import ts from 'typescript'
import { loadTs } from './load-ts.mjs'

const require = createRequire(import.meta.url)
const profile = await loadTs('../src/onboarding/profile.ts')
const source = await readFile(new URL('../src/pages/EditProfilePage.tsx', import.meta.url), 'utf8')
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2023 } }).outputText
const hubCode = ts.transpileModule(await readFile(new URL('../src/pages/ProfilePage.tsx',import.meta.url),'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText
const empty = { first_name: null, gender: null, gender_custom: null, city: null, bio: null, onboarding_completed_at: '2026-10-11T12:00:00Z' }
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
function harness(initial = full, options = {}) {
  const states = [], refs = [], effects = [], calls = [], navigations = []
  let stateIndex = 0, refIndex = 0, effectIndex = 0
  let stored = { ...initial }
  let mounted = true
  const auth = { user: { id: 'current-user' } }
  const service = {
    async load() { if (options.loadError) throw new Error('private detail'); return { ...stored } },
    async save(draft, step = 4) {
      calls.push({ type: 'save', step, draft: { ...draft } })
      if (options.saveError) throw new profile.OnboardingError('Could not save. Try again.')
      if (options.wait) await options.wait
      stored = { ...stored, ...profile.stepPatch(draft, step) }
      return { ...stored }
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
    'react-router-dom': { Link: 'a', useNavigate: () => (...args) => navigations.push(args) },
    '../components/UnsavedChanges': { UnsavedChanges: 'unsaved-guard' },
    '../components/ui/Surface': { Surface: 'section' },
    '../profile/photo-service': { createPhotoService: () => ({}) },
    '../profile/PhotoManager': { PhotoManager: 'photo-manager' },
    '../auth/useAuth': { useAuth: () => auth },
    '../lib/supabase': { supabase: {} },
    '../onboarding/profile': profile,
    '../profile/profile-service': { createAccountProfileService: (_client, userId) => { assert.equal(userId, 'current-user'); return service } },
    '../profile/interests-service': { createInterestsService: () => ({}) },
    '../profile/InterestsEditor': { InterestsEditor: 'InterestsEditor' },
    '../profile/profile.css': {},
  }
  const exports = {}
  runInNewContext(options.hub ? hubCode : code, { exports, require: name => mocks[name] ?? require(name) })
  function render() {
    stateIndex = 0; refIndex = 0; effectIndex = 0
    const wrapper = options.hub ? exports.ProfilePage() : exports.EditProfilePage()
    if (typeof wrapper.type !== 'function') return wrapper
    assert.equal(wrapper.key, auth.user.id)
    const result = wrapper.type(wrapper.props)
    for (const entry of effects) if (entry.run) { entry.cleanup = entry.run(); delete entry.run }
    return result
  }
  function input(name, value) { find(render(), node => node.props?.id === name).props.onChange({ target: { value } }) }
  function button(text) { return find(render(), node => node.type === 'button' && node.props.children === text) }
  function submit() { return find(render(), node => node.type === 'form').props.onSubmit({ preventDefault() {} }) }
  function unmount() { for (const entry of effects) entry.cleanup?.(); mounted = false }
  render()
  return { auth, states, calls, navigations, render, input, button, submit, unmount, wrapper: () => options.hub ? exports.ProfilePage() : exports.EditProfilePage(), stored: () => stored }
}

test('focused profile editor loads only saved editable fields without private account metadata', async () => {
  const page = harness()
  assert.match(JSON.stringify(page.render()), /Loading your profile/)
  await tick()
  const text = JSON.stringify(page.render())
  for (const value of ['Ana', 'Woman', 'Bucharest', 'Books and coffee.']) assert.ok(text.includes(value))
  assert.doesNotMatch(text, /birth_date|email|onboarding_completed_at|Back to Profile/) // Navigation belongs to the shell header.
})
test('custom gender editing and empty bio save refresh the displayed values', async () => {
  const page = harness({ ...full, gender: 'self_describe', gender_custom: 'My identity' })
  await tick()
  assert.match(JSON.stringify(page.render()), /My identity/)
  page.input('gender_custom', ' New identity ')
  page.input('bio', '')
  await page.submit()
  assert.match(JSON.stringify(page.render()), /New identity/)
  assert.equal(page.stored().bio, '')
  page.button('Edit Profile').props.onClick()
  page.input('gender', 'man')
  assert.equal(find(page.render(), node => node.props?.id === 'gender_custom'), undefined)
  await page.submit()
  assert.equal(page.stored().gender_custom, null)
})
test('invalid fields never save; Cancel requests guarded navigation without silently discarding input', async () => {
  const page = harness()
  await tick()
  page.input('first_name', '')
  await page.submit()
  assert.ok(find(page.render(), node => node.props?.id === 'first_name-error'))
  assert.equal(page.calls.length, 0)
  page.button('Cancel').props.onClick()
  assert.equal(page.navigations.at(-1)[0], '/app/profile')
  assert.equal(find(page.render(), node => node.props?.id === 'first_name').props.value, '')
  const resumed = harness(page.stored()); await tick()
  assert.equal(find(resumed.render(), node => node.props?.id === 'first_name').props.value, 'Ana')
  assert.equal(find(page.render(), node => node.props?.id === 'birth_date'), undefined)
})
test('no-op avoids an update; dirty state compares against the latest successful save', async () => {
  const page = harness()
  await tick()
  await page.submit()
  assert.equal(page.calls.length, 0)
  assert.match(JSON.stringify(page.render()), /No changes to save/)
  page.button('Edit Profile').props.onClick()
  page.input('city', 'Cluj')
  await page.submit()
  page.button('Edit Profile').props.onClick()
  page.input('city', 'Unsaved')
  page.button('Cancel').props.onClick()
  assert.equal(page.stored().city, 'Cluj')
  assert.equal(find(page.render(), node => node.props?.id === 'city').props.value, 'Unsaved')
  assert.equal(find(page.render(), node => node.type === 'unsaved-guard').props.dirty, true)
  const resumed = harness(page.stored()); await tick()
  assert.equal(find(resumed.render(), node => node.props?.id === 'city').props.value, 'Cluj')
})
test('network failure preserves edits and retry succeeds without exposing raw errors', async () => {
  const options = { saveError: true }
  const page = harness(full, options)
  await tick()
  page.input('city', 'Cluj')
  await page.submit()
  assert.equal(find(page.render(), node => node.props?.id === 'city').props.value, 'Cluj')
  assert.ok(find(page.render(), node => node.props?.role === 'alert'))
  options.saveError = false
  await page.submit()
  assert.match(JSON.stringify(page.render()), /Your profile has been updated/)
})
test('loading errors are retryable and do not show a blank editable profile', async () => {
  const options = { loadError: true }
  const page = harness(full, options)
  await tick()
  assert.ok(page.button('Try again'))
  assert.equal(page.button('Edit Profile'), undefined)
  options.loadError = false
  page.button('Try again').props.onClick()
  page.render(); await tick()
  assert.ok(find(page.render(), node => node.props?.id === 'first_name'))
})
test('duplicate submissions are blocked and late save results are ignored after unmount', async () => {
  let finish
  const page = harness(full, { wait: new Promise(resolve => { finish = resolve }) })
  await tick()
  page.input('city', 'Cluj')
  const pending = page.submit()
  await page.submit()
  assert.equal(page.calls.length, 1)
  assert.equal(find(page.render(), node => node.type === 'fieldset').props.disabled, true)
  page.unmount(); finish(); await pending
  assert.equal(page.states[0].city, 'Bucharest')
})
test('logout, expired auth and recovery hide private content immediately; account keys isolate drafts', async () => {
  const page = harness()
  await tick()
  for (const patch of [{ user: null }, { isLoading: true }, { error: 'Expired' }, { recovery: 'active' }]) {
    Object.assign(page.auth, { user: { id: 'current-user' }, isLoading: false, error: null, recovery: 'none' }, patch)
    assert.doesNotMatch(JSON.stringify(page.render()), /Bucharest|Books and coffee/)
  }
  Object.assign(page.auth, { user: { id: 'second-account' }, isLoading: false, error: null, recovery: 'none' })
  assert.equal(page.wrapper().key, 'second-account')
  assert.equal(page.wrapper().props.userId, 'second-account')
})


test('Profile Hub renders only the current owner summary, no gallery previews, and exact functional destinations',async()=>{
 const page=harness(full,{hub:true});await tick()
 const text=JSON.stringify(page.render())
 for(const path of ['/app/profile/edit','/app/profile/interests','/app/profile/photos','/app/preferences','/app/settings','/account-privacy','/app/safety'])assert.ok(text.includes(path))
 for(const own of ['Ana','Bucharest','Books and coffee.'])assert.ok(text.includes(own))
 assert.equal(find(page.render(),n=>n.type==='img'||n.type==='photo-manager'),undefined)
 assert.doesNotMatch(text,/birth_date|email|onboarding_completed_at/)
 page.auth.user=null;assert.doesNotMatch(JSON.stringify(page.render()),/Bucharest/)
})
test('Profile Hub load failures remain explicit and retry does not write defaults',async()=>{
 const options={hub:true,loadError:true},page=harness(full,options);await tick()
 assert.ok(find(page.render(),n=>n.props?.role==='alert'));assert.equal(page.calls.length,0)
 options.loadError=false;page.button('Try again').props.onClick();page.render();await tick()
 assert.match(JSON.stringify(page.render()),/Bucharest/)
})
