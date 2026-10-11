import type { prepareGraph } from './graph'
import type { MatchingSolution } from './solver'

export type PreparedGraph = ReturnType<typeof prepareGraph>

// See docs/matching-scalable.md for the exact radix bounds and tie-break proof.
export function encodeObjectives({ vertices, n, neighbors, scarcity }: PreparedGraph) {
  const edges: [number, number][] = []
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) if (neighbors[i].has(j)) edges.push([i, j])
  }
  const tieBase = 1n << BigInt(edges.length)
  const recentScale = (BigInt(n) * BigInt(n) + 1n) * tieBase
  const waitingScale = (7n * BigInt(n) + 1n) * recentScale
  return edges.map(([i, j], rank): [number, number, bigint] => [i, j,
    (BigInt(vertices[i].waitingDays) + BigInt(vertices[j].waitingDays)) * waitingScale +
    BigInt(14 - (vertices[i].recentMatchCount ?? 0) - (vertices[j].recentMatchCount ?? 0)) * recentScale +
    BigInt(scarcity[i] + scarcity[j]) * tieBase + (1n << BigInt(edges.length - 1 - rank)),
  ])
}

// Validate the replaceable solver's output before producing domain-facing results.
export function validateAndScore(graph: PreparedGraph, mate: readonly number[]): MatchingSolution {
  const { vertices, n, neighbors, scarcity } = graph
  if (!Array.isArray(mate) || mate.length > n) throw new Error('Invalid matching result.')
  const result: MatchingSolution = { pairs: [], waitingDaysServed: 0, recentMatchesServed: 0, scarcityScore: 0 }
  for (let i = 0; i < n; i++) {
    // The core omits trailing isolated vertices from its mate array.
    if (i >= mate.length && neighbors[i].size !== 0) throw new Error('Invalid matching result.')
    const j = i < mate.length ? mate[i] : -1
    if (j === -1) continue
    if (!Number.isInteger(j) || j < 0 || j >= n || j === i || mate[j] !== i || !neighbors[i].has(j)) throw new Error('Invalid matching result.')
    if (i > j) continue
    result.pairs.push([vertices[i].id, vertices[j].id])
    result.waitingDaysServed += vertices[i].waitingDays + vertices[j].waitingDays
    result.recentMatchesServed += (vertices[i].recentMatchCount ?? 0) + (vertices[j].recentMatchCount ?? 0)
    result.scarcityScore += scarcity[i] + scarcity[j]
  }
  return result
}
