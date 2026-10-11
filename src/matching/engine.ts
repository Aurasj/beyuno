import { buildCompatibilityGraph } from './compatibility'
import { compareIds, solveMaximumMatching } from './scalable-solver'
import type { SyntheticUser, UnmatchedUser } from './types'

export function simulateMatching(users: readonly SyntheticUser[], roundId: string, dayIndex?: number) {
  const { graph, excluded } = buildCompatibilityGraph(users, roundId, dayIndex)
  const solution = solveMaximumMatching(graph)
  const matched = new Set(solution.pairs.flat())
  const candidateCounts = new Map(graph.vertices.map(vertex => [vertex.id, 0]))
  for (const [a, b] of graph.edges) {
    candidateCounts.set(a, candidateCounts.get(a)! + 1)
    candidateCounts.set(b, candidateCounts.get(b)! + 1)
  }
  const unmatched: UnmatchedUser[] = [...excluded]
  for (const { id } of graph.vertices) {
    if (matched.has(id)) continue
    const candidateCount = candidateCounts.get(id)!
    unmatched.push({ id, candidateCount, reason: candidateCount ? 'not_selected_due_to_capacity' : 'no_compatible_candidates' })
  }
  unmatched.sort((a, b) => compareIds(a.id, b.id))
  return {
    roundId,
    pairs: solution.pairs,
    unmatched,
    eligibleUsers: graph.vertices.length,
    formedPairs: solution.pairs.length,
    matchedUsers: matched.size,
    coveragePercentage: graph.vertices.length ? matched.size / graph.vertices.length * 100 : 0,
    fairness: { waitingDaysServed: solution.waitingDaysServed, recentMatchesServed: solution.recentMatchesServed, scarcityScore: solution.scarcityScore },
  }
}
