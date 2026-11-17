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
const preferenceModel = await loadTs('../src/preferences/preferences.ts')
const interestModel = await loadTs('../src/profile/interests.ts')
const fieldCodes = await Promise.all(['../src/pages/PreferencesPage.tsx','../src/profile/InterestsEditor.tsx'].map(async path => ts.transpileModule(await readFile(new URL(path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText))
const empty = { first_name: null, gender: null, gender_custom: null, city: null, bio: null, onboarding_completed_at: null }
const full = { ...empty, first_name: 'Ana', gender: 'woman', city: 'Bucharest', bio: 'Books and coffee.' }
const tick = () => new Promise(resolve => setImmediate(resolve))

function find(node, predicate) {
  if (!node || typeof node !== 'object') return undefined
  if (typeof node.type === 'function' && ['PreferenceFields','InterestFields','PreferenceConsentPanel'].includes(node.type.name)) return find(node.type(node.props),predicate)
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
  let interestRecord = {catalog_version:'curated-interests-v1',ids:[],revision:0}
  let preferenceRecord = options.preferences === null ? null : {preferred_genders:['woman'],min_age:18,max_age:99,relationship_intention:'figuring_out'}
  const interestService = {async load(){if(options.interestLoadError)throw Error('private detail');return interestRecord},async save(ids,revision){calls.push({type:'interests',ids,revision});if(options.interestError)throw Error('unconfirmed');interestRecord={...interestRecord,ids,revision:revision+1};return interestRecord}}
  const preferenceService = {async load(){if(options.preferenceLoadError)throw Error('private detail');return preferenceRecord},async save(value){calls.push({type:'preferences',value});if(options.preferenceError)throw Error('unconfirmed');preferenceRecord=value;return value}}
  const auth = { user: { id: 'current-user' } }
  const navigate = (...args) => navigations.push(args)
  const service = {
    async load() { if (options.loadError) throw new Error('private detail'); return { ...stored } },
    async save(draft, step) {
      calls.push({ type: 'save', step, draft: { ...draft } })
      if (options.saveError || options.failStep === step) throw new profile.OnboardingError('Could not save. Try again.')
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
    'react-router-dom': { Link: 'a', useNavigate: () => navigate },
    '../auth/useAuth': { useAuth: () => auth },
    '../lib/supabase': { supabase: {} },
    '../privacy/PreferenceConsentPanel': {PreferenceConsentPanel:({children,onActiveChange})=>{const active=options.preferenceConsent!==false;onActiveChange?.(active);return active?children:null}},
    '../onboarding/profile': profile,
    '../onboarding/profile-service': { createProfileService: (_client, userId) => { assert.equal(userId, 'current-user'); return service } },
    '../onboarding/onboarding.css': {},
    '../profile/profile-design.css': {},
    '../preferences/preferences': preferenceModel,
    '../preferences/preferences-service': {createPreferencesService:()=>preferenceService},
    '../profile/interests-service': {createInterestsService:()=>interestService},
    './interests': interestModel,
    './interests.css': {},
    '../preferences/preferences.css': {},
  }
  const fields = fieldCodes.map(value=>{const exports={};runInNewContext(value,{exports,require:name=>mocks[name]??require(name)});return exports})
  mocks['./PreferencesPage'] = fields[0]
  mocks['../profile/InterestsEditor'] = fields[1]
  const exports = {}
  runInNewContext(code, { exports, require: name => mocks[name] ?? require(name) })
  function render() {
    stateIndex = 0; refIndex = 0; effectIndex = 0
    const wrapper = exports.OnboardingPage()
    if (!auth.user) return wrapper
    assert.equal(wrapper.key, auth.user.id)
    let result = wrapper.type(wrapper.props)
    // This form harness starts with consent already verified; the real gate has dedicated tests.
    find(result,n=>n.type?.name==='PreferenceConsentPanel')
    stateIndex=0;refIndex=0;effectIndex=0;result=wrapper.type(wrapper.props)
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
  return { auth, states, calls, navigations, render, input, choose, button, edit, submit, unmount, wrapper:()=>exports.OnboardingPage(), stored: () => stored }
}

const step = page => find(page.render(), node => node.type === 'progress').props.value
function basics(page) { page.input('first_name',' Ana ');page.choose('woman');page.input('city','Bucharest') }

test('three visual steps preserve narrow profile saves and complete only after the final explicit action', async () => {
 const page=harness();await tick()
 await page.submit();assert.ok(find(page.render(),n=>n.props?.id==='first_name-error'));assert.equal(page.calls.length,0)
 basics(page);await page.submit();assert.equal(step(page),2)
 assert.deepEqual(page.calls.map(c=>c.step),[0,1,2]);assert.equal(page.stored().onboarding_completed_at,null)
 page.input('bio','Books and coffee.');await page.submit();assert.equal(step(page),3)
 assert.deepEqual(page.calls.map(c=>c.type),['save','save','save','save','interests'])
 assert.equal(page.calls.some(c=>c.type==='complete'),false)
 await page.submit();assert.equal(page.calls.at(-1).type,'complete')
 assert.equal(page.navigations[0][0],'/app/disclosure');assert.equal(page.navigations[0][1].replace,true)
})
test('custom gender is validated; Back preserves unsaved biography and later gender saves clear hidden custom values',async()=>{
 const page=harness();await tick();basics(page);page.choose('self_describe');await page.submit()
 assert.ok(find(page.render(),n=>n.props?.id==='gender_custom-error'));assert.equal(page.calls.length,0)
 page.input('gender_custom','Agender');await page.submit();page.input('bio','Still writing…')
 page.button('Back').props.onClick();page.choose('non_binary');await page.submit()
 assert.equal(page.stored().gender_custom,null);assert.equal(find(page.render(),n=>n.props?.id==='bio').props.value,'Still writing…')
})
test('refresh resumes the visual group containing the first incomplete historical field',async()=>{
 for(const [profile,expected] of [[empty,1],[{...empty,first_name:'Ana'},1],[{...empty,first_name:'Ana',gender:'woman'},1],[{...full,bio:null},2],[full,3]]){
  const page=harness(profile);await tick();assert.equal(step(page),expected);assert.equal(page.calls.length,0)
 }
})
test('a partial About You save is durable but a failure never advances or erases unsaved input',async()=>{
 const options={failStep:2},page=harness(empty,options);await tick();basics(page);await page.submit()
 assert.equal(step(page),1);assert.equal(page.stored().first_name,'Ana');assert.equal(page.stored().gender,'woman');assert.equal(page.stored().city,null)
 assert.equal(find(page.render(),n=>n.props?.id==='city').props.value,'Bucharest')
 options.failStep=undefined;await page.submit();assert.equal(step(page),2)
})
test('duplicate submits are blocked and unmount prevents later grouped writes and navigation',async()=>{
 let finish;const page=harness(empty,{wait:new Promise(resolve=>{finish=resolve})});await tick();basics(page)
 const work=page.submit();assert.equal(find(page.render(),n=>n.type==='fieldset').props.disabled,true)
 await page.submit();assert.equal(page.calls.length,1);page.unmount();finish();await work
 assert.equal(page.calls.length,1);assert.equal(page.navigations.length,0)
})
test('failed profile load has an explicit retry and never writes empty defaults or exposes raw errors',async()=>{
 const options={loadError:true},page=harness(empty,options);await tick()
 assert.equal(page.states[0],null);assert.doesNotMatch(JSON.stringify(page.render()),/private detail/);assert.equal(page.calls.length,0)
 options.loadError=false;page.button('Try loading again').props.onClick();page.render();await tick();assert.equal(step(page),1)
})
test('completion uncertainty retains the final step and allows only explicit completion retry',async()=>{
 const options={completeError:true},page=harness(full,options);await tick();await page.submit()
 assert.equal(step(page),3);assert.equal(page.navigations.length,0);assert.equal(page.states[0].bio,full.bio)
 options.completeError=false;await page.submit();assert.equal(page.navigations[0][0],'/app/disclosure')
})
test('unavailable optional services do not become new completion requirements or trigger default writes',async()=>{
 const page=harness({...full,bio:null},{interestLoadError:true,preferenceLoadError:true});await tick()
 assert.equal(page.button('Continue').props.disabled,true)
 page.button('Continue without saving interests').props.onClick();await tick();assert.equal(step(page),3)
 page.button('Complete profile without saving preferences').props.onClick();await tick()
 assert.deepEqual(page.calls.map(c=>c.type),['save','complete']);assert.equal(page.navigations[0][0],'/app/disclosure')
})
test('uncertain interest saves block another interest write until an explicit reload',async()=>{
 const page=harness({...full,bio:null},{interestError:true});await tick();await page.submit()
 assert.equal(step(page),2);assert.equal(page.button('Continue').props.disabled,true)
 await page.submit();assert.equal(page.calls.filter(c=>c.type==='interests').length,1)
 assert.ok(page.button('Reload saved answers'))
})
test('profile can be completed without optional sensitive-preference consent or preference writes',async()=>{
 const page=harness(full,{preferenceConsent:false,preferences:null});await tick()
 assert.equal(page.button('Complete profile').props.disabled,false)
 await page.submit()
 assert.deepEqual(page.calls.map(c=>c.type),['complete'])
 assert.equal(page.calls.some(c=>c.type==='preferences'),false)
 assert.equal(page.navigations[0][0],'/app/disclosure')
})
test('preferences keep defaults, validate before completion and survive save failures',async()=>{
 const options={preferences:null,preferenceError:true},page=harness(full,options);await tick();await page.submit()
 assert.equal(page.calls.length,0);assert.ok(find(page.render(),n=>n.props?.id==='preferred_genders-error'))
 find(page.render(),n=>n.props?.type==='checkbox'&&n.props.value==='woman').props.onChange({target:{checked:true}})
 page.input('min_age','17');await page.submit();assert.equal(page.calls.length,0)
 page.input('min_age','25');await page.submit();assert.equal(page.calls.at(-1).type,'preferences');assert.equal(page.navigations.length,0)
 assert.equal(page.button('Complete profile').props.disabled,true)
})
test('already-completed profiles leave without writes; account keys and missing-session rendering isolate drafts',async()=>{
 const page=harness({...full,onboarding_completed_at:'2026-10-11T12:00:00Z'});await tick()
 assert.equal(page.navigations[0][0],'/app/today');assert.equal(page.calls.length,0)
 page.auth.user={id:'another-account'};assert.equal(page.wrapper().key,'another-account')
 page.auth.user=null;assert.match(JSON.stringify(page.wrapper()),/Checking your session/)
})
