// Independent, tiny-fixture verifier. Enumerates disjoint edge combinations,
// without using the subset solver, its comparator, or its memoization.
export function enumerateOptima(graph) {
  if (graph.vertices.length > 12) throw new Error('The verification oracle is limited to 12 vertices.')
  const degree = new Map(graph.vertices.map(vertex => [vertex.id, 0]))
  for (const [a, b] of graph.edges) { degree.set(a, degree.get(a) + 1); degree.set(b, degree.get(b) + 1) }
  const wait = new Map(graph.vertices.map(vertex => [vertex.id, vertex.waitingDays]))
  const recent = new Map(graph.vertices.map(vertex => [vertex.id, vertex.recentMatchCount ?? 0]))
  const solutions = []
  let maximum = -1
  const used = new Set(), selected = []
  function visit(start) {
    if (selected.length > maximum) { maximum = selected.length; solutions.length = 0 }
    if (selected.length === maximum) {
      solutions.push({ pairs: selected.map(pair => [...pair].sort()).sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0),
        waiting: [...used].reduce((sum, id) => sum + wait.get(id), 0),
        recent: [...used].reduce((sum, id) => sum + recent.get(id), 0),
        scarcity: [...used].reduce((sum, id) => sum + graph.vertices.length - degree.get(id), 0) })
    }
    for (let i = start; i < graph.edges.length; i++) {
      const [a, b] = graph.edges[i]
      if (used.has(a) || used.has(b)) continue
      used.add(a); used.add(b); selected.push([a, b])
      visit(i + 1)
      selected.pop(); used.delete(a); used.delete(b)
    }
  }
  visit(0)
  const waiting = Math.max(...solutions.map(value => value.waiting))
  const byWaiting = solutions.filter(value => value.waiting === waiting)
  const recentCount = Math.min(...byWaiting.map(value => value.recent))
  const byRecent = byWaiting.filter(value => value.recent === recentCount)
  const scarcity = Math.max(...byRecent.map(value => value.scarcity))
  const finalists = byRecent.filter(value => value.scarcity === scarcity)
  // Compare actual ID tuples: JSON escaping changes the order of valid IDs.
  // Keep this independent of the production comparator and weight encoder.
  finalists.sort((a, b) => {
    for (let i = 0; i < a.pairs.length; i++) {
      for (let side = 0; side < 2; side++) {
        if (a.pairs[i][side] < b.pairs[i][side]) return -1
        if (a.pairs[i][side] > b.pairs[i][side]) return 1
      }
    }
    return 0
  })
  return { maximum, waiting, recent: recentCount, scarcity, pairs: finalists[0].pairs, solutions, byWaiting, byRecent }
}
