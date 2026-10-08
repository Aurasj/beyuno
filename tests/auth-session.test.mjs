import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

async function load(path) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2023 } })
  return import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`)
}
const { createAuthStore } = await load('../src/auth/auth-store.ts')
const { createDestinationResolver, cleanCallbackUrl } = await load('../src/auth/auth-destination.ts')
const tick = () => new Promise(resolve => setImmediate(resolve))
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done }); return { promise, resolve } }
const session = { user: { id: 'user-a', email_confirmed_at: '2026-10-09T00:00:00Z' } }

function clientMock(overrides = {}) {
  const callbacks = new Set()
  const calls = { subscriptions: 0, unsubscriptions: 0, initializes: 0, reads: 0, users: 0, profiles: 0 }
  const client = {
    auth: {
      initialize: async () => { calls.initializes++; return { error: null } },
      getSession: async () => { calls.reads++; return { data: { session }, error: null } },
      getUser: async () => { calls.users++; return { data: { user: session.user }, error: null } },
      onAuthStateChange: callback => {
        calls.subscriptions++; callbacks.add(callback)
        return { data: { subscription: { unsubscribe() { calls.unsubscriptions++; callbacks.delete(callback) } } } }
      },
      signOut: async options => { assert.equal(options.scope, 'local'); emit('SIGNED_OUT', null); return { error: null } },
      ...overrides,
    },
    from(table) {
      calls.profiles++
      assert.equal(table, 'profiles')
      return { select(columns) {
        assert.equal(columns, 'onboarding_completed_at')
        return { eq(column, id) {
          assert.equal(column, 'id'); assert.equal(id, 'user-a')
          return { maybeSingle: async () => ({ data: { onboarding_completed_at: null }, error: null }) }
        } }
      } }
    },
  }
  function emit(event, value) { for (const callback of callbacks) assert.equal(callback(event, value), undefined) }
  return { client, calls, emit }
}

test('waits for SDK initialization, then restores the persisted session', async () => {
  const init = deferred()
  const mock = clientMock({ initialize: () => init.promise })
  const store = createAuthStore(mock.client)
  const unsubscribe = store.subscribe(() => {})
  assert.equal(store.getSnapshot().isLoading, true)
  assert.equal(mock.calls.reads, 0)
  mock.emit('INITIAL_SESSION', session)
  assert.equal(store.getSnapshot().isLoading, true)
  init.resolve({ error: null }); await tick()
  assert.equal(store.getSnapshot().session, session)
  assert.equal(store.getSnapshot().isLoading, false)
  assert.equal(mock.calls.reads, 1)
  unsubscribe(); await tick()
  assert.equal(mock.calls.unsubscriptions, 1)
})
test('Strict Mode resubscription shares one subscription and initialization', async () => {
  const mock = clientMock()
  const store = createAuthStore(mock.client)
  store.subscribe(() => {})()
  const unsubscribe = store.subscribe(() => {})
  await tick()
  assert.equal(mock.calls.subscriptions, 1)
  assert.equal(mock.calls.initializes, 1)
  assert.equal(mock.calls.reads, 1)
  unsubscribe(); await tick()
  assert.equal(mock.calls.unsubscriptions, 1)
})
test('signed-out event wins over a stale session read', async () => {
  const read = deferred()
  const mock = clientMock({ getSession: () => read.promise })
  const store = createAuthStore(mock.client)
  const unsubscribe = store.subscribe(() => {})
  await tick()
  mock.emit('SIGNED_OUT', null)
  read.resolve({ data: { session }, error: null }); await tick()
  assert.equal(store.getSnapshot().session, null)
  unsubscribe()
})
test('sign-in, token refresh and sign-out events update state without extra reads', async () => {
  const mock = clientMock()
  const store = createAuthStore(mock.client)
  const unsubscribe = store.subscribe(() => {})
  await tick()
  mock.emit('SIGNED_OUT', null)
  assert.equal(store.getSnapshot().session, null)
  mock.emit('SIGNED_IN', session)
  const refreshed = { ...session, expires_at: 9999999999 }
  mock.emit('TOKEN_REFRESHED', refreshed)
  assert.equal(store.getSnapshot().session, refreshed)
  assert.equal(mock.calls.reads, 1)
  assert.equal(await store.signOut(), true)
  assert.equal(store.getSnapshot().session, null)
  unsubscribe()
})
test('URL errors survive INITIAL_SESSION and never reflect SDK error text', async () => {
  const mock = clientMock({ initialize: async () => ({ error: { message: 'sensitive-credential' } }) })
  const store = createAuthStore(mock.client)
  const unsubscribe = store.subscribe(() => {})
  await tick()
  mock.emit('INITIAL_SESSION', session)
  assert.match(store.getSnapshot().callbackError, /invalid or has expired/)
  assert.doesNotMatch(store.getSnapshot().callbackError, /sensitive-credential/)
  unsubscribe()
})
test('empty, invalid and unavailable sessions finish initialization safely', async () => {
  for (const getSession of [
    async () => ({ data: { session: null }, error: null }),
    async () => ({ data: { session: null }, error: new Error('secret') }),
    async () => { throw new Error('secret') },
  ]) {
    const mock = clientMock({ getSession })
    const store = createAuthStore(mock.client)
    const unsubscribe = store.subscribe(() => {})
    await tick()
    assert.equal(store.getSnapshot().isLoading, false)
    assert.equal(store.getSnapshot().session, null)
    assert.doesNotMatch(store.getSnapshot().error ?? '', /secret/)
    unsubscribe()
  }
})
test('a real unmount ignores pending work and releases the listener', async () => {
  const init = deferred()
  const mock = clientMock({ initialize: () => init.promise })
  const store = createAuthStore(mock.client)
  const unsubscribe = store.subscribe(() => {})
  unsubscribe(); await tick()
  init.resolve({ error: null }); await tick()
  assert.equal(mock.calls.reads, 0)
  assert.equal(mock.calls.unsubscriptions, 1)
})
test('sign-out failure preserves state and exposes only a safe message', async () => {
  const mock = clientMock({ signOut: async () => ({ error: new Error('secret') }) })
  const store = createAuthStore(mock.client)
  const unsubscribe = store.subscribe(() => {})
  await tick()
  assert.equal(await store.signOut(), false)
  assert.equal(store.getSnapshot().session, session)
  assert.doesNotMatch(store.getSnapshot().error, /secret/)
  unsubscribe()
})
test('verifies user and queries only their profile, deduplicating concurrent requests', async () => {
  const mock = clientMock()
  const resolve = createDestinationResolver(mock.client)
  const first = resolve(session)
  assert.equal(first, resolve(session))
  assert.deepEqual(await first, { destination: '/onboarding' })
  assert.equal(mock.calls.users, 1)
  assert.equal(mock.calls.profiles, 1)
})
test('completed profile goes to today; missing, malformed and failed profiles never do', async () => {
  for (const [data, error, expected] of [
    [{ onboarding_completed_at: '2026-10-09T00:00:00Z' }, null, '/app/today'],
    [null, null, null], [{}, null, null], [{ onboarding_completed_at: true }, null, null],
    [{ onboarding_completed_at: '' }, null, null], [null, { message: 'permission denied secret' }, null],
  ]) {
    const mock = clientMock()
    mock.client.from = () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data, error }) }) }) })
    const result = await createDestinationResolver(mock.client)(session)
    if (expected) assert.equal(result.destination, expected)
    else { assert.equal(result.destination, undefined); assert.ok(result.error); assert.doesNotMatch(result.error, /secret/) }
  }
})
test('unverified, missing and different users cannot obtain a destination', async () => {
  for (const user of [null, { id: 'user-a' }, { ...session.user, id: 'user-b' }]) {
    const mock = clientMock({ getUser: async () => ({ data: { user }, error: null }) })
    const result = await createDestinationResolver(mock.client)(session)
    assert.ok(result.error)
    assert.equal(mock.calls.profiles, 0)
  }
})
test('URL cleanup replaces current callback entry without reading credential values', () => {
  const replacements = []
  const browser = {
    location: { pathname: '/auth/callback', search: '?code=sensitive', hash: '#access_token=sensitive' },
    history: { state: { idx: 1 }, replaceState: (...args) => replacements.push(args) },
  }
  cleanCallbackUrl(browser)
  assert.deepEqual(replacements, [[{ idx: 1 }, '', '/auth/callback']])
  browser.location.pathname = '/signup'
  cleanCallbackUrl(browser)
  assert.equal(replacements.length, 1)
})
