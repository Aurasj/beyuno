// Reuse the existing TypeScript loader; no database, credentials or app startup.
import { loadTs } from '../tests/load-ts.mjs'

const { simulateMatching } = await loadTs('../src/matching/engine.ts')
const { createTwelveUserDemo, DEMO_ROUND_ID } = await loadTs('../src/matching/demo-fixture.ts')
const users = createTwelveUserDemo()
const byId = new Map(users.map(user => [user.id, user]))
const result = simulateMatching(users, DEMO_ROUND_ID)
const label = id => `${byId.get(id).name} (${byId.get(id).waitingDays} waiting days)`
console.log('Synthetic matching prototype — 7 men / 5 women')
console.log('All names and data are fictional. No matches are published.\n')
for (const [a, b] of result.pairs) console.log(`  ${label(a)} + ${label(b)}`)
console.log('\nUnmatched:')
for (const user of result.unmatched) console.log(`  ${label(user.id)} — ${user.reason} (${user.candidateCount} candidates)`)
console.log(`\nEligible users: ${result.eligibleUsers}`)
console.log(`Formed pairs: ${result.formedPairs}`)
console.log(`Users receiving a match: ${result.matchedUsers}`)
console.log(`Coverage: ${result.coveragePercentage.toFixed(2)}% of eligible users`)
console.log(`Waiting days served: ${result.fairness.waitingDaysServed}`)
console.log('\nFive women and seven men accept only the other category in this fixture, so five pairs is the maximum.\nAmong maximum solutions, the five longest-waiting men are selected. The two others have candidates but no remaining capacity.')
