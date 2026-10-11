import { loadTs } from '../tests/load-ts.mjs'
import { enumerateOptima } from './matching-oracle.mjs'
const { createDifficultDemo, DIFFICULT_ROUND, simulateDays } = await loadTs('../src/matching/scenarios.ts')
const { simulateMatching } = await loadTs('../src/matching/engine.ts')
const { buildCompatibilityGraph } = await loadTs('../src/matching/compatibility.ts')
const { countRecentMatches } = await loadTs('../src/matching/recent-history.ts')

const users = createDifficultDemo()
const { graph } = buildCompatibilityGraph(users, DIFFICULT_ROUND)
const result = simulateMatching(users, DIFFICULT_ROUND)
const oracle = enumerateOptima(graph)
console.log('A — Difficult compatibility (fictional data only)')
console.log(`Eligible: ${result.eligibleUsers} | Edges: ${graph.edges.length} | Independent maximum: ${oracle.maximum} | Actual pairs: ${result.formedPairs} | Coverage: ${result.coveragePercentage.toFixed(2)}%`)
console.log('Pairs: ' + result.pairs.map(pair => pair.join(' + ')).join('; '))
for (const user of result.unmatched) console.log(`Unmatched: ${user.id} — ${user.reason} (${user.candidateCount} candidates)`)
console.log(`Fairness: ${result.fairness.waitingDaysServed} waiting days served; scarcity score ${result.fairness.scarcityScore}.`)
console.log('Carmen, Dan and Indigo each have one candidate and all receive a match. Gale loses the equal-wait tie to scarcer candidates; Jules has no compatible edge.\n')

const rounds = simulateDays()
const baseline = simulateDays(undefined, 4, { recentFairness: false })
const totals = rows => rows[0].before.map(user => `${user.id}=${rows.filter(row => row.result.pairs.flat().includes(user.id)).length}`).join(', ')
console.log('BEFORE (replayed Phase 1.1): pairs/day ' + baseline.map(row => row.result.formedPairs).join(', '))
console.log('BEFORE opportunities: ' + totals(baseline))
console.log('B — Four synthetic days; previous conversations expire between rounds')
console.log('Day | Pairs/max | Matched IDs | Unmatched IDs | Cumulative reached')
for (const row of rounds) {
  const { graph } = buildCompatibilityGraph(row.before, row.result.roundId, row.day)
  const verified = enumerateOptima(graph)
  const maximum = verified.maximum
  if (row.result.formedPairs !== maximum || row.result.fairness.waitingDaysServed !== verified.waiting || row.result.fairness.recentMatchesServed !== verified.recent || row.result.fairness.scarcityScore !== verified.scarcity) throw new Error('Independent fairness verification failed.')
  console.log(`${row.day} | ${row.result.formedPairs}/${maximum} | ${row.result.pairs.flat().sort().join(', ')} | ${row.result.unmatched.map(user => user.id).join(', ')} | ${row.reachedIds.length}/12`)
  console.log('  Pairs: ' + row.result.pairs.map(pair => pair.join('+')).join('; '))
  console.log('  Waiting after round: ' + row.after.map(user => `${user.id}=${user.waitingDays}`).join(', '))
  console.log('  Recent counts entering round: ' + row.before.map(user => `${user.id}=${countRecentMatches(user.dailyMatchDays, row.day)}`).join(', '))
  console.log(`  Coverage: ${row.result.coveragePercentage.toFixed(2)}%; all lexicographic scores independently verified.`)
}
const initiallyUnmatched = rounds[0].result.unmatched.map(user => user.id)
console.log('\nInitially unmatched: ' + initiallyUnmatched.map(id => `${id} first matched on day ${rounds.find(row => row.result.pairs.flat().includes(id))?.day ?? 'never'}`).join('; '))
console.log('AFTER opportunities: ' + totals(rounds))
const men = rounds[0].before.filter(user => user.gender === 'man')
const spread = rows => {
  const counts = men.map(user => rows.filter(row => row.result.pairs.flat().includes(user.id)).length)
  return Math.max(...counts) - Math.min(...counts)
}
console.log(`Male opportunity spread: ${spread(baseline)} before → ${spread(rounds)} after. ${spread(rounds) < spread(baseline) ? 'Distribution improved' : spread(rounds) === spread(baseline) ? 'Distribution unchanged' : 'Distribution worsened'} with the same pair count.`)
console.log('Waiting improves allocation when candidates exist; it cannot give an isolated user a match. No database, jobs, or real matches are involved.')
