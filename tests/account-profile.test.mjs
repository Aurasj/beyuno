import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTs } from './load-ts.mjs'

const { createAccountProfileService } = await loadTs('../src/profile/profile-service.ts')
const row = { first_name: 'Ana', gender: 'woman', gender_custom: null, city: 'Bucharest', bio: '', onboarding_completed_at: '2026-10-11T12:00:00Z' }
function backend(options = {}) {
  const calls = []
  let checks = 0
  const client = {
    auth: { getUser: async () => ({ data: { user: options.expired ? null : { id: options.wrong || (options.changed && ++checks > 1) ? 'other' : 'me' } }, error: null }) },
    from(table) {
      assert.equal(table, 'profiles')
      let patch
      const query = {
        select(columns) { assert.equal(columns, 'first_name,gender,gender_custom,city,bio,onboarding_completed_at'); return query },
        update(value) { patch = value; calls.push(value); return query },
        eq(key, id) { assert.equal(key, 'id'); assert.equal(id, 'me'); return query },
        async maybeSingle() { return { data: options.missing ? null : { ...row, ...patch }, error: options.error ? { message: 'secret backend detail' } : null } },
      }
      return query
    },
  }
  return { service: createAccountProfileService(client, 'me'), calls }
}
test('account profile loads saved onboarding data scoped to verified identity', async () => {
  assert.deepEqual(await backend().service.load(), row)
})
test('account update writes only five editable fields, preserves completion and clears irrelevant custom gender', async () => {
  const api = backend()
  const saved = await api.service.save({ ...row, first_name: ' Bea ', city: ' Cluj ', gender_custom: 'old', id: 'other', birth_date: '2000-01-01', legal_acceptances: [], onboarding_completed_at: null })
  assert.deepEqual(api.calls[0], { first_name: 'Bea', gender: 'woman', gender_custom: null, city: 'Cluj', bio: '' })
  assert.equal(saved.onboarding_completed_at, row.onboarding_completed_at)
})
test('custom gender and optional empty bio are saved using onboarding validation', async () => {
  const api = backend()
  assert.equal((await api.service.save({ ...row, gender: 'self_describe', gender_custom: ' My identity ' })).gender_custom, 'My identity')
  for (const invalid of [{ first_name: '' }, { city: 'x'.repeat(101) }, { gender: 'invalid' }, { gender: 'self_describe', gender_custom: '' }, { bio: 'x'.repeat(501) }]) {
    await assert.rejects(api.service.save({ ...row, ...invalid }))
  }
  assert.equal(api.calls.length, 1)
})
test('missing profiles and network errors fail safely', async () => {
  for (const options of [{ missing: true }, { error: true }]) {
    await assert.rejects(backend(options).service.load(), error => !error.message.includes('secret'))
    await assert.rejects(backend(options).service.save(row), error => !error.message.includes('secret'))
  }
})
test('expired or different identities cannot read or update profiles; session changes invalidate results', async () => {
  for (const options of [{ expired: true }, { wrong: true }]) {
    const api = backend(options)
    await assert.rejects(api.service.load())
    await assert.rejects(api.service.save(row))
    assert.equal(api.calls.length, 0)
  }
  await assert.rejects(backend({ changed: true }).service.load())
  await assert.rejects(backend({ changed: true }).service.save(row))
})
