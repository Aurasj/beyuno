import blossom from './vendor/blossom.js'
import { prepareGraph } from './graph'
import { encodeObjectives, validateAndScore } from './objectives'
import type { CompatibilityGraph } from './types'
export { compareIds } from './graph'

export const SOLVER_NAME = 'Edmonds weighted Blossom (exact BigInt, max cardinality)'

export function solveMaximumMatching(graph: CompatibilityGraph) {
  const prepared = prepareGraph(graph)
  const edges = encodeObjectives(prepared)
  // Cardinality is optimized independently of weights by the Blossom algorithm.
  return validateAndScore(prepared, blossom(edges, true))
}
