import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTs } from './load-ts.mjs'
import { enumerateOptima } from '../scripts/matching-oracle.mjs'

const { solveMaximumMatching: scalable } = await loadTs('../src/matching/scalable-solver.ts')
const { solveMaximumMatching: exact } = await loadTs('../src/matching/solver.ts')
const { prepareGraph, MAX_SYNTHETIC_USERS } = await loadTs('../src/matching/graph.ts')
const { validateAndScore } = await loadTs('../src/matching/objectives.ts')
const { buildCompatibilityGraph } = await loadTs('../src/matching/compatibility.ts')
const { simulateMatching } = await loadTs('../src/matching/engine.ts')
const { createTwentyUsers, createTwentyOneUsers, createRestrictedUsers } = await loadTs('../src/matching/scalable-fixtures.ts')
const { createTwelveUserDemo } = await loadTs('../src/matching/demo-fixture.ts')
const { createDifficultDemo, simulateDays } = await loadTs('../src/matching/scenarios.ts')

function compare(graph, oracle = true) {
  const actual = scalable(graph)
  assert.deepEqual(actual, exact(graph))
  if (oracle) {
    const expected = enumerateOptima(graph)
    assert.deepEqual(actual, { pairs: expected.pairs, waitingDaysServed: expected.waiting, recentMatchesServed: expected.recent, scarcityScore: expected.scarcity })
  }
  assert.deepEqual(scalable({ vertices: [...graph.vertices].reverse(), edges: [...graph.edges].reverse().map(([a,b]) => [b,a]) }), actual)
  return actual
}
function graph(n, edges) {
  return { vertices: Array.from({ length: n }, (_, i) => ({ id: `v${String(i).padStart(2,'0')}`, waitingDays: 0 })),
    edges: edges.map(([a,b]) => [`v${String(a).padStart(2,'0')}`, `v${String(b).padStart(2,'0')}`]) }
}

test('all 64 four-vertex graphs agree on full objectives and canonical pairs with both references', () => {
  const edges = [[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]]
  for (let mask = 0; mask < 64; mask++) compare(graph(4, edges.filter((_,i) => mask & (1 << i))))
})

test('seeded sparse and dense general graphs agree on all objectives, including replay', () => {
  let seed = 0x13b10550
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32 }
  for (let trial = 0; trial < 64; trial++) {
    const n = 3 + trial % 6, edges = []
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (random() < (trial % 2 ? 0.85 : 0.25)) edges.push([i,j])
    const input = graph(n, edges)
    input.vertices.forEach(v => { v.waitingDays = Math.floor(random() * 5); v.recentMatchCount = Math.floor(random() * 8) })
    compare(input)
  }
})

test('12-user, difficult and all four fairness days exactly reproduce the subset solver and oracle', () => {
  for (const users of [createTwelveUserDemo(), createDifficultDemo()]) compare(buildCompatibilityGraph(users, 'regression').graph)
  for (const row of simulateDays()) compare(buildCompatibilityGraph(row.before, row.result.roundId, row.day).graph)
})

test('empty, isolated, odd-cycle and triangle-with-three-stems graphs work', () => {
  for (const input of [graph(0,[]), graph(1,[]), graph(5,[]), graph(3,[[0,1],[1,2],[0,2]])]) compare(input)
  assert.equal(compare(graph(6,[[0,1],[1,2],[0,2],[0,3],[1,4],[2,5]])).pairs.length, 3)
})

test('exact weights beyond Number precision retain waiting, recent and >53 tie bits', () => {
  const input = graph(3, [[0,1],[0,2],[1,2]])
  input.vertices[0].waitingDays = Number.MAX_SAFE_INTEGER - 3
  input.vertices[1].waitingDays = 1
  input.vertices[2].waitingDays = 2
  input.vertices[2].recentMatchCount = 7
  assert.deepEqual(compare(input).pairs, [['v00','v02']])
  input.vertices[2].waitingDays = 1
  assert.deepEqual(compare(input).pairs, [['v00','v01']])
  const edges = []
  for (let i = 0; i < 16; i++) for (let j = i + 1; j < 16; j++) edges.push([i,j])
  assert.equal(compare(graph(16,edges), false).pairs.length, 8)
  compare(graph(12,edges.filter(([a,b]) => a < 12 && b < 12)))
})

function validateFixture(users, expected) {
  const { graph: input } = buildCompatibilityGraph(users, 'larger')
  const result = simulateMatching(users, 'larger')
  assert.equal(result.formedPairs, expected)
  assert.equal(new Set(result.pairs.flat()).size, expected * 2)
  const edges = new Set(input.edges.map(pair => JSON.stringify(pair)))
  for (const pair of result.pairs) assert.ok(edges.has(JSON.stringify(pair)))
  assert.deepEqual(simulateMatching([...users].reverse(), 'larger'), result)
  return { input, result }
}

test('20 adults attain the floor(n/2) bound and full coverage', () => {
  assert.equal(validateFixture(createTwentyUsers(),10).result.coveragePercentage, 100)
})
test('21 fully compatible adults attain the cardinality bound and serve the highest waiting sum', () => {
  const { input, result } = validateFixture(createTwentyOneUsers(),10)
  assert.equal(input.edges.length, 210)
  assert.equal(result.unmatched[0].id, 'fictional-00')
  assert.equal(result.fairness.waitingDaysServed, 210)
})
test('26 restricted adults attain an independently calculated connected-component upper bound', () => {
  const { input, result } = validateFixture(createRestrictedUsers(),12)
  const remaining = new Set(input.vertices.map(v => v.id)), sizes = []
  while (remaining.size) {
    const queue = [remaining.values().next().value]; remaining.delete(queue[0])
    for (let i = 0; i < queue.length; i++) {
      for (const [a,b] of input.edges) {
        const other = a === queue[i] ? b : b === queue[i] ? a : undefined
        if (remaining.delete(other)) queue.push(other)
      }
    }
    sizes.push(queue.length)
  }
  assert.deepEqual(sizes.sort((a,b) => a-b), [1,4,5,16])
  assert.equal(result.formedPairs, sizes.reduce((sum,n) => sum + Math.floor(n/2), 0))
  for (const id of ['carmen','dan','indigo']) assert.ok(result.pairs.flat().includes(id))
  assert.deepEqual(result.unmatched.map(u => [u.id,u.reason]), [['gale','not_selected_due_to_capacity'],['jules','no_compatible_candidates']])
  assert.ok(!input.edges.some(([a,b]) => a === 'fictional-00' && b === 'fictional-01'))
  assert.ok(!input.edges.some(([a,b]) => a === 'fictional-02' && b === 'fictional-03'))
})

test('invalid graphs and unsafe totals fail before optimization, with explicit separate pool limits', () => {
  for (const input of [null, {}, {vertices: [null], edges: []}, graph(2,[[0,0]]), graph(2,[[0,1],[1,0]]), graph(2,[[0,2]])]) assert.throws(() => scalable(input))
  for (const waitingDays of [-1, 0.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) {
    const input = graph(1,[]); input.vertices[0].waitingDays = waitingDays; assert.throws(() => scalable(input))
  }
  const input = graph(2,[[0,1]])
  input.vertices[0].waitingDays = Number.MAX_SAFE_INTEGER; input.vertices[1].waitingDays = 1
  assert.throws(() => scalable(input), /waiting/)
  input.vertices[1] = input.vertices[0]; assert.throws(() => scalable(input), /IDs/)
  for (const recentMatchCount of [-1,8,0.5,NaN]) {
    const bad = graph(1,[]); bad.vertices[0].recentMatchCount = recentMatchCount; assert.throws(() => scalable(bad), /Recent/)
  }
  assert.throws(() => scalable(graph(MAX_SYNTHETIC_USERS + 1,[])), /at most 128/)
  assert.throws(() => exact(graph(17,[])), /at most 16/)
})

test('adapter rejects self, asymmetric, repeated, out-of-range and incompatible assignments', () => {
  const prepared = prepareGraph(graph(4,[[0,1],[2,3]]))
  for (const mate of [[0,-1,-1,-1],[1,-1,-1,-1],[1,0,0,-1],[4,-1,-1,-1],[2,-1,0,-1],[1.5,-1,-1,-1],[1,0,3,2,-1]]) assert.throws(() => validateAndScore(prepared,mate))
  assert.equal(validateAndScore(prepared,[1,0,3,2]).pairs.length,2)
})
