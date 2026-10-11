import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTs } from './load-ts.mjs'

const profile = await loadTs('../src/onboarding/profile.ts')
const { createProfileService } = await loadTs('../src/onboarding/profile-service.ts')
const values = { first_name: ' Ana ', gender: 'woman', gender_custom: '', city: ' Bucharest ', bio: 'Coffee, books, long walks.' }
const empty = { first_name: null, gender: null, gender_custom: null, city: null, bio: null, onboarding_completed_at: null }

test('schema constraints, supported genders and Unicode lengths are enforced', () => {
  assert.deepEqual(profile.GENDERS.map(item => item.value), ['man', 'woman', 'non_binary', 'self_describe', 'prefer_not_to_say'])
  assert.deepEqual(profile.validateStep(values, 4), {})
  for (const [field, limit, step] of [['first_name', 50, 0], ['city', 100, 2], ['gender_custom', 100, 1]]) {
    assert.equal(profile.validateStep({ ...values, gender: 'self_describe', [field]: 'é'.repeat(limit) }, step)[field], undefined)
    assert.ok(profile.validateStep({ ...values, gender: 'self_describe', [field]: 'é'.repeat(limit + 1) }, step)[field])
    assert.ok(profile.validateStep({ ...values, gender: 'self_describe', [field]: '   ' }, step)[field])
  }
  assert.deepEqual(profile.validateStep({ ...values, bio: '😀'.repeat(500) }, 3), {})
  assert.ok(profile.validateStep({ ...values, bio: '😀'.repeat(501) }, 3).bio)
  assert.deepEqual(profile.validateStep({ ...values, bio: '' }, 3), {})
  assert.ok(profile.validateStep({ ...values, gender: 'unsupported' }, 1).gender)
  assert.ok(profile.validateStep({ ...values, gender: 'self_describe' }, 1).gender_custom)
  assert.equal(profile.validateStep({ ...values, gender_custom: 'irrelevant'.repeat(100) }, 1).gender_custom, undefined)
  assert.ok(profile.validateStep({ ...values, first_name: 'a\0b' }, 0).first_name)
})
test('resume selects the first unanswered step and distinguishes skipped bio from untouched bio', () => {
  assert.equal(profile.resumeStep(empty), 0)
  assert.equal(profile.resumeStep({ ...empty, first_name: 'Ana' }), 1)
  assert.equal(profile.resumeStep({ ...empty, first_name: 'Ana', gender: 'self_describe' }), 1)
  assert.equal(profile.resumeStep({ ...empty, first_name: 'Ana', gender: 'woman' }), 2)
  assert.equal(profile.resumeStep({ ...empty, ...values, bio: null }), 3)
  assert.equal(profile.resumeStep({ ...empty, ...values, bio: '' }), 4)
})
test('gender updates atomically clear custom description and patch only allowed fields', () => {
  assert.deepEqual(profile.stepPatch({ ...values, gender_custom: 'old custom gender' }, 1), { gender: 'woman', gender_custom: null })
  const malicious = { ...values, id: 'someone-else', birth_date: '2000-01-01', onboarding_completed_at: 'now', legal_acceptances: [] }
  assert.deepEqual(Object.keys(profile.stepPatch(malicious, 4)), ['first_name', 'gender', 'gender_custom', 'city', 'bio'])
  assert.deepEqual(profile.stepPatch(values, 0), { first_name: 'Ana' })
})

function backend({ row = { ...empty }, updateError = false, rpcError = false, missing = false, wrongUser = false, confirm = true, dropResponse = false } = {}) {
  let current = { ...row }
  const calls = []
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: wrongUser ? 'other' : 'current-user' } }, error: null }) },
    from(table) {
      assert.equal(table, 'profiles')
      let patch
      const query = {
        select(columns) { assert.equal(columns, profile.PROFILE_COLUMNS); return query },
        update(value) { patch = value; calls.push({ type: 'update', value }); return query },
        eq(field, id) { assert.equal(field, 'id'); assert.equal(id, 'current-user'); return query },
        is(field, value) { assert.equal(field, 'onboarding_completed_at'); assert.equal(value, null); return query },
        async maybeSingle() {
          if (patch && updateError) return { data: null, error: { message: 'internal secret' } }
          if (missing || (patch && current.onboarding_completed_at !== null)) return { data: null, error: null }
          if (patch) current = { ...current, ...patch }
          return { data: { ...current }, error: null }
        },
      }
      return query
    },
    async rpc(...args) {
      calls.push({ type: 'rpc', args })
      if (rpcError) return { error: { message: 'internal database error' } }
      if (confirm) current.onboarding_completed_at = '2026-10-11T12:00:00Z'
      if (dropResponse) throw new Error('network')
      return { error: null }
    },
  }
  return { client, calls, row: () => current, service: createProfileService(client, 'current-user') }
}
test('loading never writes initial empty values and saved progress survives a fresh service', async () => {
  const api = backend()
  await api.service.load()
  assert.equal(api.calls.length, 0)
  await api.service.save(values, 0)
  const returned = await createProfileService(api.client, 'current-user').load()
  assert.equal(returned.first_name, 'Ana')
  assert.equal(profile.resumeStep(returned), 1)
  assert.equal(returned.city, null)
  assert.equal(returned.onboarding_completed_at, null)
})
test('missing profiles, invalid values, changed sessions and save failures prevent completion', async () => {
  for (const options of [{ missing: true }, { wrongUser: true }, { updateError: true }]) {
    const api = backend(options)
    await assert.rejects(api.service.complete(values))
    assert.equal(api.calls.filter(call => call.type === 'rpc').length, 0)
  }
  const api = backend()
  await assert.rejects(api.service.save({ ...values, city: '' }, 2))
  assert.equal(api.calls.length, 0)
})
test('final completion saves every editable field before invoking the zero-argument secure RPC', async () => {
  const api = backend()
  await api.service.complete(values)
  assert.deepEqual(api.calls.map(call => call.type), ['update', 'rpc'])
  assert.deepEqual(api.calls[1].args, ['complete_onboarding'])
  assert.equal(api.row().first_name, 'Ana')
  assert.equal(api.row().city, 'Bucharest')
  assert.ok(api.row().onboarding_completed_at)
  assert.equal('birth_date' in api.calls[0].value, false)
  assert.equal('onboarding_completed_at' in api.calls[0].value, false)
})
test('RPC failures retain saved answers and unconfirmed completion cannot redirect', async () => {
  for (const options of [{ rpcError: true }, { confirm: false }]) {
    const api = backend(options)
    await assert.rejects(api.service.complete(values))
    assert.equal(api.row().city, 'Bucharest')
    assert.equal(api.row().onboarding_completed_at, null)
  }
})
test('retry after a lost completion response reads the committed result without rewriting it', async () => {
  const api = backend({ dropResponse: true })
  await assert.rejects(api.service.complete(values))
  await api.service.complete(values)
  assert.equal(api.calls.length, 2)
  assert.ok(api.row().onboarding_completed_at)
})
test('already-completed profiles are not rewritten', async () => {
  const api = backend({ row: { ...empty, ...values, onboarding_completed_at: '2026-10-11T12:00:00Z' } })
  await api.service.complete(values)
  assert.equal(api.calls.length, 0)
  await assert.rejects(api.service.save(values, 0))
})
