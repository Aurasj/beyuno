import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTs } from './load-ts.mjs'
import { enumerateOptima } from '../scripts/matching-oracle.mjs'

const { countRecentMatches } = await loadTs('../src/matching/recent-history.ts')
const { createTwelveUserDemo } = await loadTs('../src/matching/demo-fixture.ts')
const { createDifficultDemo, simulateDays } = await loadTs('../src/matching/scenarios.ts')
const { simulateMatching } = await loadTs('../src/matching/engine.ts')
const { buildCompatibilityGraph } = await loadTs('../src/matching/compatibility.ts')
const { solveMaximumMatching } = await loadTs('../src/matching/solver.ts')

function choiceFixture() {
  const base = createTwelveUserDemo()[0]
  return [
    { ...base, id: 'a', waitingDays: 0 },
    { ...base, id: 'b', gender: 'woman', waitingDays: 0, preferences: { ...base.preferences, preferred_genders: ['man'] }, dailyMatchDays: [1,2,3] },
    { ...base, id: 'c', gender: 'woman', waitingDays: 0, preferences: { ...base.preferences, preferred_genders: ['man'] }, dailyMatchDays: [] },
  ]
}
function verify(users, day) {
  const result = simulateMatching(users, `day-${day}`, day)
  const { graph } = buildCompatibilityGraph(users, `day-${day}`, day)
  // Oracle independently counts raw assignment days, not the production helper.
  const expected = enumerateOptima({ ...graph, vertices: graph.vertices.map(vertex => ({ ...vertex,
    recentMatchCount: (users.find(user => user.id === vertex.id).dailyMatchDays ?? []).filter(assigned => assigned < day && assigned >= day - 7).length,
  })) })
  assert.equal(result.formedPairs, expected.maximum)
  assert.equal(result.fairness.waitingDaysServed, expected.waiting)
  assert.equal(result.fairness.recentMatchesServed, expected.recent)
  assert.equal(result.fairness.scarcityScore, expected.scarcity)
  assert.deepEqual(result.pairs, expected.pairs)
  return result
}
test('equal waiting and cardinality choose fewer recent assignments instead of the old ID tie', () => {
  const users = choiceFixture()
  assert.deepEqual(simulateMatching(users.map(user => ({ ...user, dailyMatchDays: undefined })), 'old').pairs, [['a','b']])
  assert.deepEqual(verify(users, 4).pairs, [['a','c']])
  users[1].waitingDays = 1
  assert.deepEqual(verify(users, 4).pairs, [['a','b']], 'waiting remains more important than recent opportunity counts')
})
test('recent history precedes scarcity but never loses an additional valid pair', () => {
  const users = createDifficultDemo().map(user => ({ ...user, dailyMatchDays: user.id === 'indigo' ? [1,2,3] : [] }))
  const old = simulateMatching(users.map(user => ({ ...user, dailyMatchDays: undefined })), 'old')
  const current = verify(users, 4)
  assert.equal(current.formedPairs, 4)
  assert.equal(current.fairness.waitingDaysServed, old.fairness.waitingDaysServed)
  assert.ok(current.fairness.scarcityScore < old.fairness.scarcityScore)
  assert.ok(!current.pairs.flat().includes('indigo'))
  const saturated = createTwelveUserDemo().map(user => ({ ...user, dailyMatchDays: [0,1,2,3,4,5,6] }))
  assert.equal(verify(saturated, 7).formedPairs, 5, 'no smaller matching may win by serving fewer recent assignments')
})
test('seven-day window includes its lower bound, excludes current/future rounds and counts no skipped days', () => {
  assert.equal(countRecentMatches(undefined), 0)
  assert.equal(countRecentMatches([], 10), 0)
  assert.equal(countRecentMatches([2,3,9,10,11], 10), 2)
  assert.equal(countRecentMatches([3,4,5,6,7,8,9], 10), 7)
  assert.equal(countRecentMatches([3,4,5,6,7,8,9], 17), 0)
  assert.equal(countRecentMatches([1,5], 7), 2)
  assert.deepEqual(verify(choiceFixture(), 11).pairs, [['a','b']], 'old opportunities expire and deterministic tie resumes')
  const users = choiceFixture().map(user => ({ ...user, dailyMatchDays: [] }))
  assert.deepEqual(verify(users, 4).pairs, simulateMatching(users.map(user => ({ ...user, dailyMatchDays: undefined })), 'legacy').pairs)
})
test('new history and day inputs are validated including ineligible users and direct solver counts', () => {
  for (const history of [null, '1', [1,1], [-1], [1.5], [NaN], [Infinity], [Number.MAX_SAFE_INTEGER + 1], Array(1)]) {
    assert.throws(() => simulateMatching([{ ...choiceFixture()[0], matchingActive: false, dailyMatchDays: history }], 'round', 4), /assignment/)
  }
  assert.throws(() => simulateMatching(choiceFixture(), 'round'), /day index/)
  for (const day of [-1, NaN, 1.5, Infinity, null]) assert.throws(() => simulateMatching([], 'round', day), /day index/)
  for (const count of [-1, 8, 0.5, NaN, null]) assert.throws(() => solveMaximumMatching({ vertices: [{ id: 'a', waitingDays: 0, recentMatchCount: count }], edges: [] }), /Recent/)
})
test('same four-day population becomes near-even with all opportunities, history and replay preserved', () => {
  const initial = createTwelveUserDemo()
  const untouched = JSON.stringify(initial)
  const old = simulateDays(initial, 4, { recentFairness: false })
  const current = simulateDays(initial)
  const men = initial.filter(user => user.gender === 'man').map(user => user.id)
  const totals = rounds => men.map(id => rounds.filter(row => row.result.pairs.flat().includes(id)).length)
  assert.deepEqual(totals(old), [2,4,2,4,4,2,2])
  const counts = totals(current)
  assert.equal(counts.reduce((sum, count) => sum + count, 0), 20)
  assert.equal(Math.max(...counts) - Math.min(...counts), 1)
  assert.equal(current[1].reachedIds.length, 12)
  const seen = new Set()
  for (const row of current) {
    assert.equal(verify(row.before, row.day).formedPairs, 5)
    for (const pair of row.result.pairs) {
      const key = JSON.stringify([...pair].sort())
      assert.ok(!seen.has(key)); seen.add(key)
    }
  }
  assert.deepEqual(simulateDays(initial), current)
  assert.equal(JSON.stringify(initial), untouched)
})
test('unmatched and paused users gain no opportunities; fairness never bypasses safety or reciprocal rules', () => {
  const initial = createTwelveUserDemo().map((user, i) => i === 0 ? { ...user, matchingActive: false } : user)
  for (const row of simulateDays(initial, 3)) {
    assert.deepEqual(row.after.find(user => user.id === initial[0].id).dailyMatchDays, [])
    assert.equal(row.after.find(user => user.id === initial[0].id).waitingDays, initial[0].waitingDays)
    for (const user of row.after) {
      const old = row.before.find(value => value.id === user.id)
      assert.equal(user.dailyMatchDays.length - (old.dailyMatchDays?.length ?? 0), row.result.pairs.flat().includes(user.id) ? 1 : 0)
    }
  }
  for (const patch of [{ blockedIds: ['a'] }, { previousMatchIds: ['a'] }, { connectionIds: ['a'] }, { safetyExcluded: true }, { preferences: { ...initial[0].preferences, preferred_genders: ['woman'] } }]) {
    const users = choiceFixture(); users[2] = { ...users[2], ...patch }
    assert.deepEqual(verify(users, 4).pairs, [['a','b']])
  }
})
