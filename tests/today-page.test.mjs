import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const compile = async file => ts.transpileModule(await readFile(new URL(file, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText
const viewCode = await compile('../src/daily/TodayView.tsx'), pageCode = await compile('../src/pages/TodayPage.tsx')
const status = (patch = {}) => ({ state: 'scheduled', enabled: true, revision: 7, next_round: '2030-02-01', round_date: '2026-10-26', conversation_id: null, publication_enabled: true, ...patch })
const tick = () => new Promise(resolve => setImmediate(resolve))
function all(node, predicate) {
  if (!node || typeof node !== 'object') return []
  if (node.type === 'sheet' && !node.props.open) return []
  return [...(predicate(node) ? [node] : []), ...[node.props?.children].flat(Infinity).flatMap(child => all(child, predicate))]
}
function hooks() {
  const states = [], refs = [], effects = [], listeners = new Map()
  let s = 0, r = 0, e = 0
  return {
    states, listeners,
    react: {
      useState(initial) { const i = s++; if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial; return [states[i], value => { states[i] = typeof value === 'function' ? value(states[i]) : value }] },
      useRef(initial) { return refs[r++] ??= { current: initial } }, useMemo: fn => fn(),
      useEffect(run, deps) { const i = e++, old = effects[i]; if (!old || deps.some((v, k) => old.deps[k] !== v)) { old?.cleanup?.(); effects[i] = { run, deps } } },
    },
    window: { addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: (name, fn) => { if (listeners.get(name) === fn) listeners.delete(name) }, setInterval: (_fn, ms) => { assert.equal(ms, 60000); return 1 }, clearInterval() {} },
    render(fn) { s = r = e = 0; const node = fn(); for (const effect of effects) if (effect.run) { effect.cleanup = effect.run(); delete effect.run }; return node },
    close() { for (const effect of effects) effect.cleanup?.() },
  }
}
function view(initial = status(), options = {}) {
  const h = hooks(), exports = {}, navigator = { onLine: !options.offline }, calls = []
  const props = { status: initial, error: false, busy: false, refresh: () => calls.push('refresh'), change: () => calls.push('change') }
  const mocks = {
    react: h.react, 'react-router-dom': { Link: 'link' }, 'lucide-react': { CalendarDays: 'svg', Clock3: 'svg', MessageCircle: 'svg', Pause: 'svg', ShieldCheck: 'svg' },
    '../components/ui/Surface': { Surface: 'surface' }, '../components/ui/Button': { Button: 'button' }, '../components/ui/StatusMessage': { StatusMessage: 'message' }, '../components/ui/Sheet': { Sheet: 'sheet' }, './today.css': {},
  }
  runInNewContext(viewCode, { exports, require: n => mocks[n] ?? require(n), window: h.window, navigator })
  const render = () => h.render(() => exports.TodayView(props))
  const button = name => all(render(), n => n.type === 'button' && n.props.children === name)[0]
  const open = () => button('Manage participation').props.onClick()
  return { ...h, props, navigator, render, button, open, calls }
}
test('every server daily state has a meaningful primary action and never invents a conversation', () => {
  for (const state of ['disabled', 'setup', 'paused', 'scheduled', 'preparing', 'delayed', 'unmatched', 'failed', 'matched']) {
    const page = view(status({ state, enabled: !['disabled', 'paused'].includes(state), conversation_id: state === 'matched' ? 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' : null }))
    const tree = page.render()
    assert.equal(all(tree, n => n.type === 'surface').length, 1, state)
    assert.ok(all(tree, n => n.type === 'h2').length)
    assert.equal(all(tree, n => n.type === 'link' && n.props.children === 'Open conversation').length, state === 'matched' ? 1 : 0)
    if (state === 'disabled') assert.equal(all(tree, n => n.type === 'time').length, 0)
    else assert.equal(all(tree, n => n.type === 'time')[0].props.dateTime, '2030-02-01')
    assert.doesNotMatch(JSON.stringify(tree), /Retry matching|Skip match|Start matching/)
  }
})
test('matched + paused keeps the exact authorized chat and publication-disabled notice', () => {
  const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', page = view(status({ state: 'matched', enabled: false, conversation_id: id, publication_enabled: false }))
  assert.equal(all(page.render(), n => n.type === 'link' && n.props.children === 'Open conversation')[0].props.to, '/app/chat/' + id)
  assert.match(JSON.stringify(page.render()), /Your current conversation is still available/)
  assert.match(JSON.stringify(page.render()), /Public daily matching is not enabled/)
  page.open(); assert.equal(page.button('Resume matching').props.disabled, false)
})
test('Sheet opening never writes; original setup/disabled Resume restrictions and enabled Pause are preserved', () => {
  for (const state of ['disabled', 'setup', 'paused', 'matched']) for (const enabled of [false, true]) {
    const page = view(status({ state, enabled })); page.open()
    assert.deepEqual(page.calls, [])
    const action = page.button(enabled ? 'Pause matching' : 'Resume matching')
    assert.equal(action.props.disabled, !enabled && ['disabled', 'setup'].includes(state))
    const sheet = all(page.render(), n => n.type === 'sheet')[0]
    sheet.props.onOpenChange(false); assert.deepEqual(page.calls, [])
  }
})
test('loading, errors and offline hide stale outcomes; unknown status never exposes participation writes', () => {
  for (const kind of ['loading', 'error', 'offline']) {
    const page = view(kind === 'loading' ? null : status({ state: 'unmatched' }), { offline: kind === 'offline' })
    page.props.error = kind === 'error'
    assert.equal(all(page.render(), n => n.type === 'surface').length, 0)
    assert.doesNotMatch(JSON.stringify(page.render()), /Not today\. Maybe tomorrow\./)
    page.open(); assert.equal(page.button('Pause matching'), undefined); assert.equal(page.button('Resume matching'), undefined)
    if (kind !== 'loading') assert.equal(all(page.render(), n => n.type === 'message')[0].props.tone, 'danger')
  }
})
test('online recovery delegates to the existing refresh, without refreshing during a pending change', () => {
  const page = view(); page.render(); page.listeners.get('offline')()
  assert.match(JSON.stringify(page.render()), /You’re offline/)
  page.listeners.get('online')(); assert.deepEqual(page.calls, ['refresh'])
  page.props.busy = true; page.render(); page.listeners.get('online')(); assert.deepEqual(page.calls, ['refresh'])
  page.close(); assert.equal(page.listeners.size, 0)
})
function controller(service) {
  const h = hooks(), exports = {}, auth = { user: { id: 'owner' }, session: { access_token: 'offline' }, recovery: 'none' }
  const mocks = { react: h.react, '../auth/useAuth': { useAuth: () => auth }, '../lib/supabase': { supabase: {} }, '../daily/daily-service': { createDailyService: () => service }, '../daily/TodayView': { TodayView: 'view' }, '../notifications/NotificationControls': { NotificationControls: 'notifications' } }
  runInNewContext(pageCode, { exports, require: n => mocks[n] ?? require(n), window: h.window, document: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} }, crypto: { randomUUID }, AbortController })
  const render = () => h.render(() => exports.TodayContent({ userId: 'owner', previewService: service }))
  render()
  return { ...h, auth, render, wrapper: () => exports.TodayPage() }
}
test('controller rejects stale reads and late unmounted results without inventing unmatched', async () => {
  const pending = [], page = controller({ load(signal) { return new Promise(resolve => pending.push({ signal, resolve })) } })
  page.render().props.refresh(); assert.equal(pending[0].signal.aborted, true)
  pending[1].resolve(status({ state: 'paused', enabled: false })); await tick()
  pending[0].resolve(status({ state: 'unmatched' })); await tick(); assert.equal(page.render().props.status.state, 'paused')
  page.render().props.refresh(); page.close(); pending[2].resolve(status({ state: 'matched' })); await tick()
  assert.equal(page.states[0], null)
})
test('participation writes remain serialized, revision-bound and refresh only from confirmed results', async () => {
  let finish, current = status(); const changes = []
  const page = controller({ async load() { return current }, async change(...args) { changes.push(args); await new Promise(resolve => { finish = resolve }); current = status({ state: 'paused', enabled: false, revision: 8 }) } })
  await tick(); page.render().props.change(); page.render().props.change()
  assert.equal(changes.length, 1); assert.equal(changes[0][0], false); assert.equal(changes[0][1], 7); assert.match(changes[0][2], /^[a-f0-9-]{36}$/)
  assert.equal(page.render().props.busy, true); finish(); await tick()
  assert.equal(page.render().props.status.state, 'paused'); assert.equal(page.render().props.busy, false)
})
test('an uncertain participation response hides status, never retries, and never becomes unmatched', async () => {
  let writes = 0
  const page = controller({ async load() { return status() }, async change() { writes++; throw Error('private database detail') } })
  await tick(); page.render().props.change(); await tick()
  assert.equal(writes, 1); assert.equal(page.render().props.status, null); assert.equal(page.render().props.error, true)
  page.render().props.change(); await tick(); assert.equal(writes, 1)
  assert.doesNotMatch(JSON.stringify(page.render()), /private database detail/)
})
test('existing Auth/recovery gates and account/session keys prevent protected Today content flashes', () => {
  const page = controller({ async load() { return status() } })
  for (const patch of [{ user: null }, { isLoading: true }, { error: 'expired' }, { recovery: 'active' }]) {
    Object.assign(page.auth, { user: { id: 'owner' }, isLoading: false, error: null, recovery: 'none' }, patch)
    assert.equal(all(page.wrapper(), n => n.type === 'view' || typeof n.type === 'function').length, 0)
  }
  Object.assign(page.auth, { user: { id: 'another-owner' }, isLoading: false, error: null, recovery: 'none' })
  assert.equal(page.wrapper().props.children[0].key, 'another-owner:offline'); page.close()
})

test('disabled publication hides scheduled dates and cutoff guidance without losing participation controls', () => {
  for (const state of ['disabled', 'paused', 'scheduled', 'matched']) {
    const page = view(status({ state, publication_enabled: false })); page.open()
    assert.equal(all(page.render(), n => n.type === 'time').length, 0)
    assert.doesNotMatch(JSON.stringify(page.render()), /2030-02-01|After 19:55|Daily rounds aim/)
    assert.ok(page.button('Pause matching'))
  }
})
