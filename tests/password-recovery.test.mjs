import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTs } from './load-ts.mjs'

const { createAuthStore } = await loadTs('../src/auth/auth-store.ts')
const { isRecoveryCallback, recoveryEmailError, RECOVERY_SUCCESS } = await loadTs('../src/auth/recovery.ts')
const { cleanCallbackUrl } = await loadTs('../src/auth/auth-destination.ts')
const { passwordValidationError } = await loadTs('../src/lib/signup.ts')
const flush = () => new Promise(resolve => setTimeout(resolve, 10))
const session = { user: { id: 'user-a' }, access_token: 'mock-token' }

function setup(t, options = {}, overrides = {}) {
  let listener, sdkSession = session
  const calls = { updates: 0, signOuts: [], markers: [], subscriptions: 0 }
  const auth = {
    initialize: async () => ({ error: null }),
    getSession: async () => ({ data: { session: sdkSession }, error: null }),
    getUser: async () => ({ data: { user: sdkSession?.user }, error: null }),
    onAuthStateChange(callback) {
      calls.subscriptions++; listener = callback
      return { data: { subscription: { unsubscribe() { listener = undefined } } } }
    },
    updateUser: async ({ password }) => {
      calls.updates++
      assert.equal(password, 'NewPassword123')
      emit('USER_UPDATED', sdkSession)
      return { data: { user: sdkSession.user }, error: null }
    },
    signOut: async ({ scope }) => { calls.signOuts.push(scope); emit('SIGNED_OUT', null); return { error: null } },
    ...overrides,
  }
  const store = createAuthStore({ auth }, { startImmediately: true, recoveryCallback: true,
    markRecovery: flag => calls.markers.push(flag), ...options })
  let unsubscribe
  function subscribe() { unsubscribe = store.subscribe(() => {}) }
  t.after(() => { if (!unsubscribe) subscribe(); unsubscribe() })
  function emit(event, value = session) { sdkSession = value; listener?.(event, value) }
  return { store, calls, emit, subscribe }
}

test('email and password validation match the required rules', () => {
  assert.ok(recoveryEmailError(''))
  assert.ok(recoveryEmailError('wrong@example'))
  assert.equal(recoveryEmailError(' person@example.com '), '')
  for (const password of ['', 'Short123', 'alllowercase123', 'ALLUPPERCASE123', 'NoDigitsInThis']) assert.ok(passwordValidationError(password))
  assert.equal(passwordValidationError('NewPassword123'), '')
  assert.match(RECOVERY_SUCCESS, /If an account exists/)
})
test('only a non-secret recovery hint on an expected callback path is recognized', () => {
  assert.equal(isRecoveryCallback({ pathname: '/reset-password', hash: '#type=recovery', search: '' }), true)
  assert.equal(isRecoveryCallback({ pathname: '/auth/callback', hash: '#type=recovery', search: '' }), true)
  assert.equal(isRecoveryCallback({pathname:'/reset-password',hash:'',search:'?code=synthetic-pkce'}),true)
  for (const location of [
    {pathname:'/reset-password',hash:'',search:'?code=a&code=b'},
    {pathname:'/reset-password',hash:'',search:'?type=signup&code=a'},
    {pathname:'/auth/callback',hash:'',search:'?code=a'},
    { pathname: '/reset-password', hash: '#type=signup', search: '' },
    { pathname: '/reset-password', hash: '#type=recovery&type=signup', search: '' },
    { pathname: '/reset-password', hash: '', search: '' },
    { pathname: '/login', hash: '#type=recovery', search: '' },
  ]) assert.equal(isRecoveryCallback(location), false)
})
test('recovery event before React subscribes is retained and does not duplicate subscriptions', async t => {
  const { store, emit, subscribe, calls } = setup(t)
  emit('PASSWORD_RECOVERY')
  await flush()
  subscribe()
  assert.equal(store.getSnapshot().recovery, 'active')
  assert.equal(store.getSnapshot().isLoading, false)
  assert.equal(calls.subscriptions, 1)
})
test('the SDK delayed recovery event is processed before loading ends', async t => {
  const { store, emit } = setup(t)
  setTimeout(() => emit('PASSWORD_RECOVERY'), 0)
  assert.equal(store.getSnapshot().isLoading, true)
  await flush()
  assert.equal(store.getSnapshot().recovery, 'active')
})
test('normal persisted sessions and recovery URL hints alone never authorize updates', async t => {
  for (const options of [{ recoveryCallback: false }, { recoveryCallback: true }, { recoveryCallback: false, recoveryInterrupted: true }]) {
    const { store, calls } = setup(t, options)
    await flush()
    assert.ok((await store.resetPassword('NewPassword123')).error)
    assert.equal(calls.updates, 0)
  }
})
test('cross-tab recovery events without local callback intent cannot grant permission', async t => {
  const { store, emit, calls } = setup(t, { recoveryCallback: false })
  emit('PASSWORD_RECOVERY'); await flush()
  assert.equal(store.getSnapshot().recovery, 'blocked')
  assert.ok((await store.resetPassword('NewPassword123')).error)
  assert.equal(calls.updates, 0)
})
test('expired, invalid and reused SDK callback errors never authorize a password change', async t => {
  const { store, emit, calls } = setup(t, {}, { initialize: async () => ({ error: new Error('sensitive token') }) })
  emit('PASSWORD_RECOVERY'); await flush()
  assert.equal(store.getSnapshot().recovery, 'blocked')
  assert.doesNotMatch(store.getSnapshot().callbackError, /sensitive/)
  assert.ok((await store.resetPassword('NewPassword123')).error)
  assert.equal(calls.updates, 0)
})
test('successful reset consumes permission and signs out globally; replay is rejected', async t => {
  const { store, emit, calls } = setup(t)
  emit('PASSWORD_RECOVERY'); await flush()
  assert.deepEqual(await store.resetPassword('NewPassword123'), { error: null })
  assert.equal(calls.updates, 1)
  assert.deepEqual(calls.signOuts, ['global'])
  assert.equal(store.getSnapshot().passwordUpdated, true)
  assert.equal(store.getSnapshot().session, null)
  assert.equal(store.getSnapshot().recovery, 'none')
  assert.equal(calls.markers.at(-1), false)
  assert.ok((await store.resetPassword('NewPassword123')).error)
  emit('PASSWORD_RECOVERY')
  assert.equal(store.getSnapshot().recovery, 'blocked')
})
test('password validation is also enforced centrally before calling updateUser', async t => {
  const { store, emit, calls } = setup(t)
  emit('PASSWORD_RECOVERY'); await flush()
  assert.ok((await store.resetPassword('weak')).error)
  assert.equal(calls.updates, 0)
})
test('duplicate reset requests cannot issue a second update', async t => {
  let finish
  const { store, emit, calls } = setup(t, {}, { getUser: () => new Promise(resolve => { finish = resolve }) })
  emit('PASSWORD_RECOVERY'); await flush()
  const pending = store.resetPassword('NewPassword123')
  assert.equal(store.getSnapshot().isResetting, true)
  assert.ok((await store.resetPassword('NewPassword123')).error)
  finish({ data: { user: session.user }, error: null })
  await pending
  assert.equal(calls.updates, 1)
})
test('changing session while user verification is pending prevents updateUser', async t => {
  let finish
  const { store, emit, calls } = setup(t, {}, { getUser: () => new Promise(resolve => { finish = resolve }) })
  emit('PASSWORD_RECOVERY'); await flush()
  const pending = store.resetPassword('NewPassword123')
  emit('SIGNED_IN', { user: { id: 'other-user' }, access_token: 'other-mock-token' })
  finish({ data: { user: session.user }, error: null })
  assert.ok((await pending).error)
  assert.equal(calls.updates, 0)
})
test('refresh keeps only a blocking marker, while same-page token refresh preserves permission', async t => {
  const original = setup(t)
  original.emit('PASSWORD_RECOVERY'); await flush()
  original.emit('TOKEN_REFRESHED', { ...session, access_token: 'refreshed-mock-token' })
  assert.equal(original.store.getSnapshot().recovery, 'active')
  const refreshed = setup(t, { recoveryCallback: false, recoveryInterrupted: true })
  await flush()
  assert.equal(refreshed.store.getSnapshot().recovery, 'blocked')
  assert.ok((await refreshed.store.resetPassword('NewPassword123')).error)
})
test('recovery permission expires independently of the persisted auth session', async t => {
  let now = 100
  const { store, emit, calls } = setup(t, { now: () => now })
  emit('PASSWORD_RECOVERY'); await flush()
  now += 16 * 60_000
  assert.ok((await store.resetPassword('NewPassword123')).error)
  assert.equal(calls.updates, 0)
})
test('logout failure after password update allows sign-out retry but never another update', async t => {
  let attempts = 0
  const { store, emit, calls } = setup(t, {}, { signOut: async () => {
    if (++attempts === 1) return { error: new Error('network secret') }
    return { error: null }
  } })
  emit('PASSWORD_RECOVERY'); await flush()
  assert.equal((await store.resetPassword('NewPassword123')).error, null)
  assert.equal(store.getSnapshot().passwordUpdated, true)
  assert.equal(store.getSnapshot().recovery, 'blocked')
  assert.ok((await store.resetPassword('NewPassword123')).error)
  assert.equal(await store.finishRecovery(), true)
  assert.equal(calls.updates, 1)
  assert.equal(store.getSnapshot().session, null)
})
test('update errors do not expose sensitive data or leave an unrestricted grant', async t => {
  const { store, emit } = setup(t, {}, { updateUser: async () => ({ error: { message: 'secret token', code: 'bad_jwt' } }) })
  emit('PASSWORD_RECOVERY'); await flush()
  const result = await store.resetPassword('NewPassword123')
  assert.doesNotMatch(result.error, /secret/)
  assert.equal(store.getSnapshot().recovery, 'blocked')
})
test('reset callback cleanup replaces the URL, dropping every query and fragment value', () => {
  let path
  cleanCallbackUrl({ location: { pathname: '/reset-password', search: '?access_token=secret', hash: '#refresh_token=secret' }, history: { state: {}, replaceState: (_state, _title, url) => { path = url } } })
  assert.equal(path, '/reset-password')
})
