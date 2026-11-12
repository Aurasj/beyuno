import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTs } from './load-ts.mjs'
const { validatePreferences, preferencesConfigured, preferencePatch } = await loadTs('../src/preferences/preferences.ts')
const { createPreferencesService } = await loadTs('../src/preferences/preferences-service.ts')
const {SENSITIVE_PREFERENCE_NOTICE:notice,SENSITIVE_PREFERENCE_PURPOSE:purpose,SENSITIVE_PREFERENCE_VERSION:version}=await loadTs('../src/privacy/sensitive-preference-notice.ts')
const valid = { preferred_genders: ['woman', 'non_binary'], min_age: 18, max_age: 120, relationship_intention: 'long_term' }
test('all intentions and exact gender categories configure a complete preference record', () => {
  for (const relationship_intention of ['long_term', 'casual', 'figuring_out']) assert.ok(preferencesConfigured({ ...valid, relationship_intention }))
  assert.ok(preferencesConfigured({ ...valid, preferred_genders: ['man', 'woman', 'non_binary', 'self_describe', 'prefer_not_to_say'] }))
  assert.equal(preferencesConfigured(null), false)
  for (const patch of [{ preferred_genders: [] }, { preferred_genders: ['man','man'] }, { preferred_genders: ['prefer_not_say'] }, { min_age: 17 }, { min_age: 121 }, { max_age: 121 }, { min_age: 40, max_age: 30 }, { min_age: 18.5 }, { max_age: NaN }, { relationship_intention: 'other' }]) assert.ok(Object.keys(validatePreferences({ ...valid, ...patch })).length)
})
function backend() {
  let row = null
  const options = {}, writes = []
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: options.wrongUser ? 'other' : 'me' } }, error: null }) },
    rpc(name,args){assert.ok(['get_dating_preference_consent','save_dating_preferences'].includes(name));return{async abortSignal(){if(name==='save_dating_preferences'&&!options.fail){assert.equal(args.p_consent_revision,1);assert.equal('user_id' in args.p_preferences,false);writes.push(args.p_preferences);row=preferencePatch(args.p_preferences)}return {data:name==='save_dating_preferences'?{saved:true,consent_revision:1}:{version,purpose,notice,notice_digest:'a'.repeat(64),active:true,revision:1,action:'grant',recorded_at:'2026-11-11T12:00:00Z'},error:options.fail?{message:'secret'}:null}}}},
    from(table) {
      assert.equal(table, 'dating_preferences')
      let patch
      const query = {
        select(columns) { assert.equal(columns, 'preferred_genders,min_age,max_age,relationship_intention'); return query },
        eq(key, id) { assert.equal(key, 'user_id'); assert.equal(id, 'me'); return query },
        insert(value) { assert.equal(value.user_id, 'me'); patch = value; writes.push(value); return query },
        update(value) { assert.equal('user_id' in value, false); patch = value; writes.push(value); return query },
        async maybeSingle() { return { data: row, error: options.fail ? { message: 'secret' } : null } },
        async single() { if (!options.fail) row = preferencePatch(patch); return { data: row, error: options.fail ? { message: 'secret' } : null } },
      }; return query
    },
  }
  return { client, options, writes, service: createPreferencesService(client, 'me') }
}
test('create, refresh and edit preferences without modifying onboarding or accepting payload ownership', async () => {
  const api = backend()
  assert.equal(await api.service.load(), null)
  await api.service.save({ ...valid, user_id: 'other', onboarding_completed_at: 'now' })
  assert.deepEqual(await createPreferencesService(api.client, 'me').load(), valid)
  await api.service.save({ ...valid, min_age: 25 })
  assert.equal((await api.service.load()).min_age, 25)
  assert.deepEqual(Object.keys(api.writes[0]), ['preferred_genders','min_age','max_age','relationship_intention'])
  assert.equal('onboarding_completed_at' in api.writes[1], false)
})
test('invalid input, expired identity and network failures never establish completion', async () => {
  const api = backend()
  await assert.rejects(api.service.save({ ...valid, preferred_genders: [] }))
  api.options.wrongUser = true
  await assert.rejects(api.service.load())
  await assert.rejects(api.service.save(valid))
  api.options.wrongUser = false; api.options.fail = true
  await assert.rejects(api.service.load(), error => !error.message.includes('secret'))
  assert.equal(api.writes.length, 0)
})
