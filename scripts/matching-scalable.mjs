import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { loadTs } from '../tests/load-ts.mjs'
import { enumerateOptima } from './matching-oracle.mjs'

const { solveMaximumMatching, SOLVER_NAME } = await loadTs('../src/matching/scalable-solver.ts')
const { solveMaximumMatching: exact } = await loadTs('../src/matching/solver.ts')
const { buildCompatibilityGraph } = await loadTs('../src/matching/compatibility.ts')
const { simulateMatching } = await loadTs('../src/matching/engine.ts')
const { createTwelveUserDemo } = await loadTs('../src/matching/demo-fixture.ts')
const { createDifficultDemo, simulateDays } = await loadTs('../src/matching/scenarios.ts')
const { createTwentyUsers, createTwentyOneUsers, createRestrictedUsers } = await loadTs('../src/matching/scalable-fixtures.ts')

console.log(`Synthetic data only. Solver: ${SOLVER_NAME}`)
console.log('Time measures one solver call, including encoding/validation; excludes loading and graph construction. Not a load benchmark.\n')
function report(name, users, roundId = name, day) {
  const { graph } = buildCompatibilityGraph(users, roundId, day)
  const start = performance.now()
  const solution = solveMaximumMatching(graph)
  const elapsed = performance.now() - start
  const result = simulateMatching(users, roundId, day)
  assert.deepEqual(solution.pairs, result.pairs)
  let verified = 'unavailable (>16 users); see cardinality certificate in documentation'
  if (graph.vertices.length <= 16) {
    assert.deepEqual(solution, exact(graph))
    verified = 'PASS (all scores and canonical pairs)'
    if (graph.vertices.length <= 12) {
      const oracle = enumerateOptima(graph)
      assert.deepEqual(solution, { pairs: oracle.pairs, waitingDaysServed: oracle.waiting, recentMatchesServed: oracle.recent, scarcityScore: oracle.scarcity })
      verified += '; independent oracle PASS'
    }
  }
  console.log(`${name}: eligible=${result.eligibleUsers}, edges=${graph.edges.length}, pairs=${result.formedPairs}, matched=${result.matchedUsers}, unmatched=${result.unmatched.length}, coverage=${result.coveragePercentage.toFixed(2)}%`)
  console.log(`  Objectives: pairs=${result.formedPairs}, waiting=${solution.waitingDaysServed}, recent=${solution.recentMatchesServed}, scarcity=${solution.scarcityScore}; time=${elapsed.toFixed(3)} ms`)
  console.log(`  Canonical pairs: ${solution.pairs.map(pair => pair.join('+')).join('; ')}`)
  console.log(`  Unmatched: ${result.unmatched.map(u => `${u.id} (${u.reason})`).join(', ') || 'none'}`)
  console.log(`  Exact reference: ${verified}`)
}
report('A — Original 12', createTwelveUserDemo())
report('B — Difficult 10', createDifficultDemo())
for (const row of simulateDays()) report(`C — Fairness day ${row.day}`, row.before, row.result.roundId, row.day)
report('D — Balanced 20', createTwentyUsers())
report('E — Fully compatible 21', createTwentyOneUsers())
report('F — Restricted 26', createRestrictedUsers())
