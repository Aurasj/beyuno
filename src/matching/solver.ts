import type { CompatibilityGraph, Pair } from './types'
import { prepareGraph, compareIds } from './graph'
export { compareIds, validId } from './graph'

export const MAX_SYNTHETIC_USERS = 16
export interface MatchingSolution {
  pairs: Pair[]
  waitingDaysServed: number
  recentMatchesServed: number
  scarcityScore: number
}
export function assertPoolLimit(count: number) {
  if (count > MAX_SYNTHETIC_USERS) throw new Error(`Exact prototype supports at most ${MAX_SYNTHETIC_USERS} synthetic users; no fallback solver is used.`)
}
// Replaceable solver boundary: it knows vertices/edges and fairness weights only.
export function solveMaximumMatching(graph: CompatibilityGraph): MatchingSolution {
  assertPoolLimit(graph.vertices.length)
  const { vertices, n, neighbors, scarcity } = prepareGraph(graph)
  const memo = new Map<number, MatchingSolution>()
  function better(a: MatchingSolution, b: MatchingSolution) {
    if (a.pairs.length !== b.pairs.length) return a.pairs.length > b.pairs.length
    if (a.waitingDaysServed !== b.waitingDaysServed) return a.waitingDaysServed > b.waitingDaysServed
    if (a.recentMatchesServed !== b.recentMatchesServed) return a.recentMatchesServed < b.recentMatchesServed
    if (a.scarcityScore !== b.scarcityScore) return a.scarcityScore > b.scarcityScore
    for (let i = 0; i < a.pairs.length; i++) {
      for (const side of [0, 1] as const) {
        const order = compareIds(a.pairs[i][side], b.pairs[i][side])
        if (order) return order < 0
      }
    }
    return false
  }
  function solve(mask: number): MatchingSolution {
    const cached = memo.get(mask)
    if (cached) return cached
    if (!mask) return { pairs: [], waitingDaysServed: 0, recentMatchesServed: 0, scarcityScore: 0 }
    let i = 0
    while (!(mask & (1 << i))) i++
    const remainder = mask & ~(1 << i)
    // Every valid matching either leaves i unmatched or pairs i with a neighbor.
    let best = solve(remainder)
    for (let j = i + 1; j < n; j++) {
      if (!(remainder & (1 << j)) || !neighbors[i].has(j)) continue
      const tail = solve(remainder & ~(1 << j))
      const candidate: MatchingSolution = {
        pairs: [[vertices[i].id, vertices[j].id], ...tail.pairs],
        waitingDaysServed: tail.waitingDaysServed + vertices[i].waitingDays + vertices[j].waitingDays,
        recentMatchesServed: tail.recentMatchesServed + (vertices[i].recentMatchCount ?? 0) + (vertices[j].recentMatchCount ?? 0),
        scarcityScore: tail.scarcityScore + scarcity[i] + scarcity[j],
      }
      if (better(candidate, best)) best = candidate
    }
    memo.set(mask, best)
    return best
  }
  return solve((1 << n) - 1)
}
