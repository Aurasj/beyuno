import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTs } from './load-ts.mjs'
import { enumerateOptima } from '../scripts/matching-oracle.mjs'

const { createDifficultDemo, DIFFICULT_ROUND, simulateDays } = await loadTs('../src/matching/scenarios.ts')
const { createTwelveUserDemo } = await loadTs('../src/matching/demo-fixture.ts')
const { simulateMatching } = await loadTs('../src/matching/engine.ts')
const { buildCompatibilityGraph } = await loadTs('../src/matching/compatibility.ts')
const key = pair => JSON.stringify([...pair].sort())
function freeze(value) { Object.freeze(value); for (const child of Object.values(value)) if (child && typeof child === 'object') freeze(child); return value }
function checkOptimal(users, roundId, result, dayIndex) {
  const { graph } = buildCompatibilityGraph(users, roundId, dayIndex)
  // Independently derive the oracle's rolling counts from raw assignments.
  for (const vertex of graph.vertices) {
    const days = users.find(user => user.id === vertex.id).dailyMatchDays ?? []
    const count = days.filter(day => day < dayIndex && dayIndex - day <= 7).length
    assert.equal(vertex.recentMatchCount, count)
    vertex.recentMatchCount = count
  }
  const expected = enumerateOptima(graph)
  assert.equal(result.formedPairs, expected.maximum)
  assert.equal(result.fairness.waitingDaysServed, expected.waiting)
  assert.equal(result.fairness.recentMatchesServed, expected.recent)
  assert.equal(result.fairness.scarcityScore, expected.scarcity)
  assert.deepEqual(result.pairs, expected.pairs)
  assert.equal(new Set(result.pairs.flat()).size, result.formedPairs * 2)
  const edges = new Set(graph.edges.map(key))
  for (const pair of result.pairs) {
    assert.ok(edges.has(key(pair)))
    const [a, b] = pair.map(id => users.find(user => user.id === id))
    // Independently validate these fixtures' permanent reciprocal requirements.
    for (const [self, other] of [[a, b], [b, a]]) {
      assert.ok(self.preferences.preferred_genders.includes(other.gender))
      assert.ok(other.age >= self.preferences.min_age && other.age <= self.preferences.max_age)
      for (const field of ['blockedIds','connectionIds','previousMatchIds']) assert.ok(!self[field].includes(other.id))
    }
    assert.ok(a.preferences.relationship_intention === b.preferences.relationship_intention || [a.preferences.relationship_intention, b.preferences.relationship_intention].includes('figuring_out'))
  }
  return expected
}

test('difficult distribution uses real preferences and oracle proves four pairs versus three greedy pairs', () => {
  const users = freeze(createDifficultDemo())
  const { graph } = buildCompatibilityGraph(users, DIFFICULT_ROUND)
  assert.deepEqual(graph.edges, [['alex','bianca'],['alex','carmen'],['bianca','dan'],['esme','farah'],['esme','gale'],['farah','gale'],['gale','harper'],['harper','indigo']])
  const result = simulateMatching(users, DIFFICULT_ROUND)
  assert.equal(checkOptimal(users, DIFFICULT_ROUND, result).maximum, 4)
  const used = new Set()
  for (const [a, b] of graph.edges) if (!used.has(a) && !used.has(b)) { used.add(a); used.add(b) }
  assert.equal(used.size / 2, 3)
  for (const id of ['carmen','dan','indigo']) {
    assert.equal(graph.edges.filter(pair => pair.includes(id)).length, 1)
    assert.ok(result.pairs.flat().includes(id))
  }
  assert.equal(result.eligibleUsers, 10)
  assert.equal(result.coveragePercentage, 80)
  assert.deepEqual(result.unmatched, [{ id: 'gale', reason: 'not_selected_due_to_capacity', candidateCount: 3 }, { id: 'jules', reason: 'no_compatible_candidates', candidateCount: 0 }])
  assert.deepEqual(simulateMatching([...users].reverse(), DIFFICULT_ROUND), result)
})
test('difficult fixture verifies waiting then scarcity across multiple maximum solutions', () => {
  const users = createDifficultDemo()
  const result = simulateMatching(users, DIFFICULT_ROUND)
  const optimum = checkOptimal(users, DIFFICULT_ROUND, result)
  assert.ok(optimum.solutions.length > 1)
  assert.ok(new Set(optimum.byWaiting.map(value => value.scarcity)).size > 1)
  const changed = users.map(user => user.id === 'gale' ? { ...user, waitingDays: 20 } : user)
  const prioritized = simulateMatching(changed, DIFFICULT_ROUND)
  const waitingOptimum = checkOptimal(changed, DIFFICULT_ROUND, prioritized)
  assert.ok(new Set(waitingOptimum.solutions.map(value => value.waiting)).size > 1)
  assert.ok(prioritized.pairs.flat().includes('gale'))
  assert.ok(prioritized.fairness.scarcityScore < result.fairness.scarcityScore)
  assert.equal(prioritized.formedPairs, result.formedPairs)
})
test('four days preserve maximum cardinality, all tie-breaks, reciprocal history and one match per user', () => {
  const initial = freeze(createTwelveUserDemo())
  const before = JSON.stringify(initial)
  const rounds = simulateDays(initial)
  const seen = new Set(), reached = new Set()
  for (const row of rounds) {
    checkOptimal(row.before, row.result.roundId, row.result, row.day)
    assert.equal(row.result.formedPairs, 5)
    for (const pair of row.result.pairs) {
      assert.ok(!seen.has(key(pair))); seen.add(key(pair))
      for (const id of pair) reached.add(id)
    }
    assert.deepEqual(row.reachedIds, [...reached].sort())
    for (const user of row.after) {
      const old = row.before.find(value => value.id === user.id)
      const pair = row.result.pairs.find(pair => pair.includes(user.id))
      assert.equal(user.waitingDays, pair ? 0 : old.waitingDays + 1)
      assert.deepEqual(user.preferences, old.preferences)
      assert.deepEqual(user.previousMatchIds, pair ? [...old.previousMatchIds, pair.find(id => id !== user.id)] : old.previousMatchIds)
      assert.deepEqual(user.dailyMatchDays, pair ? [...(old.dailyMatchDays ?? []), row.day] : old.dailyMatchDays ?? [])
    }
    if (row.day > 1) assert.deepEqual(row.before, rounds[row.day - 2].after)
  }
  const initiallyUnmatched = rounds[0].result.unmatched.map(user => user.id)
  assert.equal(initiallyUnmatched.length, 2)
  assert.ok(initiallyUnmatched.every(id => rounds[1].result.pairs.flat().includes(id)))
  assert.equal(rounds[1].reachedIds.length, 12)
  assert.equal(JSON.stringify(initial), before)
  assert.deepEqual(simulateDays(initial), rounds)
  assert.deepEqual(simulateDays([...initial].reverse()), rounds)
})
test('updated waiting counters broaden access relative to unchanged initial priorities, without claiming equal lifetime totals', () => {
  const rounds = simulateDays()
  let baseline = createTwelveUserDemo()
  const counts = new Map(baseline.map(user => [user.id, 0]))
  for (let day = 1; day <= 4; day++) {
    const result = simulateMatching(baseline, `baseline-${day}`)
    assert.equal(result.formedPairs, 5)
    baseline = baseline.map(user => {
      const other = result.pairs.find(pair => pair.includes(user.id))?.find(id => id !== user.id)
      if (other) counts.set(user.id, counts.get(user.id) + 1)
      return { ...user, previousMatchIds: other ? [...user.previousMatchIds, other] : user.previousMatchIds }
    })
  }
  const actual = new Map(baseline.map(user => [user.id, rounds.filter(row => row.result.pairs.flat().includes(user.id)).length]))
  const maleIds = baseline.filter(user => user.gender === 'man').map(user => user.id)
  const spread = counter => Math.max(...maleIds.map(id => counter.get(id))) - Math.min(...maleIds.map(id => counter.get(id)))
  assert.equal([...actual.values()].filter(value => value > 0).length, 12)
  assert.equal([...counts.values()].filter(value => value > 0).length, 10)
  assert.ok(spread(actual) < spread(counts))
  assert.ok(spread(actual) > 0, 'waiting-since-last-match does not equalize cumulative totals')
})
test('ineligible users do not accrue eligible waiting days and existing active matches are never cleared by the harness', () => {
  const initial = createTwelveUserDemo().map((user, index) => index === 0 ? { ...user, matchingActive: false } : index === 1 ? { ...user, hasActiveDailyMatch: true } : index === 2 ? { ...user, safetyExcluded: true } : user)
  for (const row of simulateDays(initial, 3)) {
    for (const user of initial.slice(0, 3)) {
      assert.ok(!row.result.pairs.flat().includes(user.id))
      const after = row.after.find(value => value.id === user.id)
      assert.equal(after.waitingDays, user.waitingDays)
      assert.equal(after.hasActiveDailyMatch, user.hasActiveDailyMatch)
    }
  }
})
test('an isolated eligible user accrues waiting without an impossible match; snapshots and bounds are safe', () => {
  const initial = freeze(createDifficultDemo())
  const rounds = simulateDays(initial, 3)
  for (const row of rounds) {
    assert.equal(row.after.find(user => user.id === 'jules').waitingDays, 12 + row.day)
    assert.equal(row.result.unmatched.find(user => user.id === 'jules').reason, 'no_compatible_candidates')
  }
  rounds[0].after[0].preferences.min_age = 90
  assert.notEqual(rounds[1].before[0].preferences.min_age, 90)
  for (const days of [0, 6, 1.5]) assert.throws(() => simulateDays(initial, days), /1–5/)
  assert.throws(() => simulateDays(Array.from({ length: 129 }, (_, i) => ({ ...initial[0], id: `extra-${i}` }))), /at most 128/)
})
