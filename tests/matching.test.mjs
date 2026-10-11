import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTs } from './load-ts.mjs'

const { simulateMatching } = await loadTs('../src/matching/engine.ts')
const { buildCompatibilityGraph } = await loadTs('../src/matching/compatibility.ts')
const { solveMaximumMatching } = await loadTs('../src/matching/solver.ts')
const { createTwelveUserDemo, DEMO_ROUND_ID } = await loadTs('../src/matching/demo-fixture.ts')
const { MAX_SYNTHETIC_USERS } = await loadTs('../src/matching/graph.ts')
const round = 'round-one'
function user(id, changes = {}) {
  return { id, name: id, age: 30, gender: 'man', onboardingCompleted: true, preferencesCompleted: true,
    matchingActive: true, hasActiveDailyMatch: false, safetyExcluded: false, waitingDays: 0,
    preferences: { preferred_genders: ['man', 'woman', 'non_binary', 'self_describe', 'prefer_not_to_say'], min_age: 18, max_age: 120, relationship_intention: 'long_term' },
    blockedIds: [], connectionIds: [], previousMatchIds: [], ...changes }
}
function preferenceUser(id, preferences, changes = {}) { return user(id, { ...changes, preferences: { ...user(id).preferences, ...preferences } }) }
const simulate = users => simulateMatching(users, round)
const hasPair = (a, b) => simulate([a, b]).formedPairs === 1
function graph(ids, edges, waits = {}) { return { vertices: ids.map(id => ({ id, waitingDays: waits[id] ?? 0 })), edges } }
function freeze(value) { Object.freeze(value); for (const child of Object.values(value)) if (child && typeof child === 'object') freeze(child); return value }

test('12 fictional adults form exactly five pairs; longer-waiting men receive capacity', () => {
  const users = createTwelveUserDemo()
  const result = simulateMatching(users, DEMO_ROUND_ID)
  assert.equal(users.length, 12)
  assert.equal(users.filter(user => user.gender === 'man').length, 7)
  assert.equal(users.filter(user => user.gender === 'woman').length, 5)
  assert.equal(result.eligibleUsers, 12)
  assert.equal(result.formedPairs, 5)
  assert.equal(result.matchedUsers, 10)
  assert.equal(result.coveragePercentage, 10 / 12 * 100)
  assert.deepEqual(result.unmatched, ['alex', 'eli'].map(id => ({ id, reason: 'not_selected_due_to_capacity', candidateCount: 5 })))
  assert.equal(result.fairness.waitingDaysServed, 54)
})

test('global outcome beats greedy: Alex + Carmen and Dan + Bianca, two pairs instead of one', () => {
  const users = [
    preferenceUser('alex', { preferred_genders: ['woman'] }, { age: 30 }),
    preferenceUser('bianca', { preferred_genders: ['man'] }, { gender: 'woman', age: 30 }),
    preferenceUser('carmen', { preferred_genders: ['man'], max_age: 31 }, { gender: 'woman', age: 30 }),
    preferenceUser('dan', { preferred_genders: ['woman'] }, { age: 35 }),
  ]
  const { graph } = buildCompatibilityGraph(users, round)
  assert.deepEqual(graph.edges, [['alex', 'bianca'], ['alex', 'carmen'], ['bianca', 'dan']])
  const greedyUsed = new Set()
  let greedyPairs = 0
  for (const [a, b] of graph.edges) if (!greedyUsed.has(a) && !greedyUsed.has(b)) { greedyPairs++; greedyUsed.add(a); greedyUsed.add(b) }
  assert.equal(greedyPairs, 1)
  assert.deepEqual(simulate(users).pairs, [['alex', 'carmen'], ['bianca', 'dan']])
})

test('one-way gender preferences never create an edge', () => {
  assert.equal(hasPair(preferenceUser('a', { preferred_genders: ['woman'] }), preferenceUser('b', { preferred_genders: ['woman'] }, { gender: 'woman' })), false)
})
test('multiple categories and same-gender edges support general graphs, including odd cycles', () => {
  const users = [user('a'), user('b', { gender: 'woman' }), user('c', { gender: 'non_binary' })]
  assert.equal(buildCompatibilityGraph(users, round).graph.edges.length, 3)
  assert.equal(simulate(users).formedPairs, 1)
  assert.equal(simulate(users).unmatched.length, 1)
  assert.equal(hasPair(preferenceUser('a', { preferred_genders: ['man'] }), preferenceUser('b', { preferred_genders: ['man'] })), true)
  const blossom = graph(['a','b','c','d','e','f'], [['a','b'],['b','c'],['a','c'],['a','d'],['b','e'],['c','f']])
  assert.deepEqual(solveMaximumMatching(blossom).pairs, [['a','d'],['b','e'],['c','f']])
})
test('self-described and undisclosed categories require explicit reciprocal selection, never free text', () => {
  const a = preferenceUser('a', { preferred_genders: ['prefer_not_to_say'] }, { gender: 'self_describe', gender_custom: 'ignored text' })
  const b = preferenceUser('b', { preferred_genders: ['self_describe'] }, { gender: 'prefer_not_to_say' })
  assert.equal(hasPair(a, b), true)
  b.preferences.preferred_genders = ['man']
  assert.equal(hasPair(a, b), false)
  assert.throws(() => simulate([user('bad', { gender: 'prefer_not_say' })]), /gender/)
})
test('age bounds are inclusive and reciprocal, with minors excluded and invalid ranges rejected', () => {
  const a = preferenceUser('a', { min_age: 18, max_age: 30 })
  assert.equal(hasPair(a, user('b', { age: 18 })), true)
  assert.equal(hasPair(a, user('b', { age: 30 })), true)
  assert.equal(hasPair(a, user('b', { age: 31 })), false)
  assert.equal(hasPair(a, preferenceUser('b', { min_age: 31 })), false)
  assert.equal(simulate([user('minor', { age: 17 })]).unmatched[0].reason, 'ineligible')
  for (const preferences of [{ min_age: 17 }, { min_age: 40, max_age: 30 }, { max_age: 121 }, { min_age: 18.5 }, { min_age: NaN }]) assert.throws(() => simulate([preferenceUser('a', preferences)]), /preferences/)
  for (const age of [-1, 18.5, NaN, Infinity, 121]) assert.throws(() => simulate([user('a', { age })]), /age/)
})
test('all nine intention combinations obey the agreed matrix', () => {
  for (const a of ['long_term', 'casual', 'figuring_out']) {
    for (const b of ['long_term', 'casual', 'figuring_out']) {
      assert.equal(hasPair(preferenceUser('a', { relationship_intention: a }), preferenceUser('b', { relationship_intention: b })), a === b || a === 'figuring_out' || b === 'figuring_out', `${a}/${b}`)
    }
  }
})
test('long-term/casual flexibility needs explicit approval from BOTH users in this round', () => {
  const a = preferenceUser('a', { relationship_intention: 'long_term' })
  const b = preferenceUser('b', { relationship_intention: 'casual' })
  a.temporaryIntentionFlexibility = { approved: true, roundId: round }
  assert.equal(hasPair(a, b), false)
  b.temporaryIntentionFlexibility = { approved: false, roundId: round }
  assert.equal(hasPair(a, b), false)
  b.temporaryIntentionFlexibility = { approved: true, roundId: 'previous-round' }
  assert.equal(hasPair(a, b), false)
  b.temporaryIntentionFlexibility = { approved: true, roundId: round }
  assert.equal(hasPair(a, b), true)
  assert.equal(simulateMatching([a, b], 'next-round').formedPairs, 0)
})
test('temporary age approvals affect only their round and never mutate permanent preferences', () => {
  const a = preferenceUser('a', { max_age: 30 })
  const b = user('b', { age: 40 })
  a.temporaryAgeRange = { approved: false, roundId: round, min_age: 18, max_age: 45 }
  assert.equal(hasPair(a, b), false)
  a.temporaryAgeRange.approved = true
  const input = freeze([a, b])
  const before = JSON.stringify(input)
  assert.equal(simulate(input).formedPairs, 1)
  assert.equal(simulateMatching(input, 'next-round').formedPairs, 0)
  assert.equal(JSON.stringify(input), before)
  for (const range of [{ min_age: 17, max_age: 45 }, { min_age: 40, max_age: 30 }, { min_age: 18, max_age: 121 }]) {
    assert.throws(() => simulate([user('x', { temporaryAgeRange: { approved: true, roundId: round, ...range } })]), /temporary age/)
  }
})
test('either-sided blocks, permanent connections and previous matches always exclude an edge', () => {
  for (const field of ['blockedIds', 'connectionIds', 'previousMatchIds']) {
    for (const side of [0, 1]) {
      const users = [user('a'), user('b')]
      users[side][field] = [users[1 - side].id]
      assert.equal(simulate(users).formedPairs, 0, `${field}/${side}`)
      assert.equal(simulate(users).unmatched[0].reason, 'no_compatible_candidates')
    }
  }
})
test('paused, incomplete, already matched and safety-excluded users cannot participate', () => {
  for (const changes of [{ matchingActive: false }, { onboardingCompleted: false }, { preferencesCompleted: false, preferences: null }, { hasActiveDailyMatch: true }, { safetyExcluded: true }]) {
    const result = simulate([user('a', changes), user('b')])
    assert.equal(result.eligibleUsers, 1)
    assert.equal(result.formedPairs, 0)
    assert.equal(result.unmatched[0].reason, changes.safetyExcluded ? 'excluded_by_safety_rule' : 'ineligible')
  }
})
test('an isolated eligible user is distinct from a candidate left out due to capacity', () => {
  const result = simulate([user('a'), user('b'), user('c'), preferenceUser('isolated', { preferred_genders: ['woman'] })])
  assert.equal(result.formedPairs, 1)
  assert.deepEqual(result.unmatched, [{ id: 'c', reason: 'not_selected_due_to_capacity', candidateCount: 2 }, { id: 'isolated', reason: 'no_compatible_candidates', candidateCount: 0 }])
})
test('waiting days precede scarcity and stable IDs among equally large matchings', () => {
  const result = solveMaximumMatching(graph(['a','b','c'], [['a','b'],['a','c']], { b: 1, c: 10 }))
  assert.deepEqual(result.pairs, [['a','c']])
  const edges = [['a','b'],['a','c'],['b','c'],['c','d'],['d','e']]
  assert.deepEqual(solveMaximumMatching(graph(['a','b','c','d','e'], edges)).pairs, [['a','b'],['d','e']])
  const longerWait = solveMaximumMatching(graph(['a','b','c','d','e'], edges, { c: 10 }))
  assert.equal(longerWait.pairs.length, 2)
  assert.ok(longerWait.pairs.flat().includes('c'))
})
test('execution and input ordering are deterministic; nobody receives two pairs', () => {
  const users = freeze(createTwelveUserDemo())
  const original = simulate(users)
  assert.deepEqual(simulate(users), original)
  assert.deepEqual(simulate([...users].reverse()), original)
  assert.equal(new Set(original.pairs.flat()).size, original.pairs.length * 2)
  const input = graph(['c','a','b'], [['b','c'],['a','c'],['b','a']])
  assert.deepEqual(solveMaximumMatching(input).pairs, [['a','b']])
})
test('empty and single-user pools are graceful; oversize and malformed inputs fail explicitly', () => {
  assert.equal(simulate([]).coveragePercentage, 0)
  assert.equal(simulate([]).eligibleUsers, 0)
  assert.deepEqual(simulate([user('solo')]).unmatched, [{ id: 'solo', reason: 'no_compatible_candidates', candidateCount: 0 }])
  const tooMany = Array.from({ length: MAX_SYNTHETIC_USERS + 1 }, (_, i) => user(String(i), { matchingActive: false }))
  assert.throws(() => simulate(tooMany), /at most 128/)
  assert.throws(() => solveMaximumMatching(graph(tooMany.map(user => user.id), [])), /at most 16/)
  assert.throws(() => simulate([user('a'), user('a')]), /Duplicate/)
  for (const changes of [{ waitingDays: -1 }, { waitingDays: 1.5 }, { matchingActive: 'yes' }, { preferences: null }, { blockedIds: ['a'] }, { temporaryIntentionFlexibility: { roundId: round } }]) assert.throws(() => simulate([user('a', changes)]))
  assert.throws(() => simulate([preferenceUser('a', { preferred_genders: ['man','man'] })]), /preferences/)
  assert.throws(() => simulateMatching([], ''), /round/)
  assert.throws(() => solveMaximumMatching(graph(['a','b'], [['a','a']])), /edge/)
})

test('exact solver agrees with an independent edge-subset oracle on all graphs of four vertices', () => {
  const ids = ['a','b','c','d'], possible = []
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) possible.push([ids[i], ids[j]])
  // Only four vertices: enumerate edge sets, then independently enumerate disjoint edge subsets.
  for (let mask = 0; mask < (1 << possible.length); mask++) {
    const edges = possible.filter((_, i) => mask & (1 << i))
    let maximum = 0
    for (let selected = 0; selected < (1 << edges.length); selected++) {
      const pairs = edges.filter((_, i) => selected & (1 << i))
      if (new Set(pairs.flat()).size === pairs.length * 2) maximum = Math.max(maximum, pairs.length)
    }
    assert.equal(solveMaximumMatching(graph(ids, edges)).pairs.length, maximum)
  }
})
