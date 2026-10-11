import type { CompatibilityGraph } from './types'
import { RECENT_WINDOW_DAYS } from './recent-history'

export const MAX_SYNTHETIC_USERS = 128
export function assertPoolLimit(count: number) {
  if (!Number.isInteger(count) || count < 0 || count > MAX_SYNTHETIC_USERS) throw new Error(`Synthetic matching supports at most ${MAX_SYNTHETIC_USERS} users.`)
}
export function compareIds(a: string, b: string) { return a < b ? -1 : a > b ? 1 : 0 }
export function validId(value: unknown): value is string { return typeof value === 'string' && value.trim().length > 0 }

export function prepareGraph(graph: CompatibilityGraph) {
  if (!graph || !Array.isArray(graph.vertices) || !Array.isArray(graph.edges)) throw new Error('Invalid graph.')
  assertPoolLimit(graph.vertices.length)
  if (graph.vertices.some(vertex => !vertex || typeof vertex !== 'object')) throw new Error('Invalid graph vertex.')
  if (graph.edges.some(edge => !Array.isArray(edge) || edge.length !== 2)) throw new Error('Invalid graph edge.')
  const vertices = [...graph.vertices].sort((a, b) => compareIds(a.id, b.id))
  const n = vertices.length
  const index = new Map(vertices.map((vertex, i) => [vertex.id, i]))
  if (index.size !== n || vertices.some(vertex => !validId(vertex.id) || !Number.isSafeInteger(vertex.waitingDays) || vertex.waitingDays < 0) ||
    !Number.isSafeInteger(vertices.reduce((sum, vertex) => sum + vertex.waitingDays, 0))) throw new Error('Invalid graph IDs or waiting days.')
  if (vertices.some(vertex => vertex.recentMatchCount !== undefined && (!Number.isInteger(vertex.recentMatchCount) || vertex.recentMatchCount < 0 || vertex.recentMatchCount > RECENT_WINDOW_DAYS))) throw new Error('Recent match counts must be integers from 0 to 7.')
  const neighbors = Array.from({ length: n }, () => new Set<number>())
  for (const [a, b] of graph.edges) {
    const i = index.get(a), j = index.get(b)
    if (i === undefined || j === undefined || i === j || neighbors[i].has(j)) throw new Error('Invalid or duplicate graph edge.')
    neighbors[i].add(j); neighbors[j].add(i)
  }
  // Degrees refer to the full compatible graph, never the shrinking subproblem.
  const scarcity = neighbors.map(values => n - values.size)
  return { vertices, n, index, neighbors, scarcity }
}
