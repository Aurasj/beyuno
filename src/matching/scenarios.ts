import { createTwelveUserDemo } from './demo-fixture'
import { simulateMatching } from './engine'
import { buildCompatibilityGraph } from './compatibility'
import { compareIds } from './solver'
import type { SyntheticUser } from './types'

export const DIFFICULT_ROUND = 'difficult-round'

export function createDifficultDemo(): SyntheticUser[] {
  // Ages create a four-person greedy trap and a five-person triangle/tail.
  // Intention and gender preferences keep the groups separate; Jules has no edges.
  const rows = [
    ['alex', 'man', 30, 'woman', 18, 40, 'long_term', 1],
    ['bianca', 'woman', 30, 'man', 18, 40, 'long_term', 3],
    ['carmen', 'woman', 30, 'man', 18, 31, 'long_term', 9],
    ['dan', 'man', 35, 'woman', 18, 40, 'long_term', 8],
    ['esme', 'non_binary', 50, 'non_binary', 48, 52, 'casual', 4],
    ['farah', 'non_binary', 51, 'non_binary', 48, 52, 'casual', 4],
    ['gale', 'non_binary', 52, 'non_binary', 48, 53, 'casual', 4],
    ['harper', 'non_binary', 53, 'non_binary', 52, 54, 'casual', 4],
    ['indigo', 'non_binary', 54, 'non_binary', 53, 54, 'casual', 4],
    ['jules', 'woman', 30, 'man', 18, 40, 'casual', 12],
  ] as const
  return rows.map(([id, gender, age, preferred, min_age, max_age, relationship_intention, waitingDays]) => ({
    id, name: id[0].toUpperCase() + id.slice(1), gender, age, waitingDays,
    preferences: { preferred_genders: [preferred], min_age, max_age, relationship_intention },
    onboardingCompleted: true, preferencesCompleted: true, matchingActive: true,
    hasActiveDailyMatch: false, safetyExcluded: false,
    blockedIds: [], connectionIds: [], previousMatchIds: [],
  }))
}

export interface DailyRound {
  day: number
  before: SyntheticUser[]
  after: SyntheticUser[]
  result: ReturnType<typeof simulateMatching>
  reachedIds: string[]
}

// Fictional rounds only: newly formed conversations expire before the next
// iteration. Existing active-match flags in the supplied fixture are NOT cleared.
export function simulateDays(initial: readonly SyntheticUser[] = createTwelveUserDemo(), days = 4, options: { recentFairness?: boolean } = {}): DailyRound[] {
  if (!Number.isInteger(days) || days < 1 || days > 5) throw new Error('Use 1–5 synthetic rounds.')
  let users = structuredClone([...initial]).sort((a, b) => compareIds(a.id, b.id))
  const reached = new Set<string>()
  const rounds: DailyRound[] = []
  for (let day = 1; day <= days; day++) {
    const before = structuredClone(users)
    const roundId = `fairness-day-${day}`
    const { graph } = buildCompatibilityGraph(before, roundId, day)
    // Omitting this optional signal reproduces Phase 1.1 for comparison only.
    const scoringUsers = options.recentFairness === false ? before.map(user => ({ ...user, dailyMatchDays: undefined })) : before
    const result = simulateMatching(scoringUsers, roundId, day)
    const eligible = new Set(graph.vertices.map(user => user.id))
    const partner = new Map<string, string>()
    for (const [a, b] of result.pairs) { partner.set(a, b); partner.set(b, a); reached.add(a); reached.add(b) }
    users = users.map(user => {
      const other = partner.get(user.id)
      const waitingDays = other !== undefined ? 0 : user.waitingDays + (eligible.has(user.id) ? 1 : 0)
      if (!Number.isSafeInteger(waitingDays)) throw new Error('Synthetic waiting counter exceeds safe integer range.')
      const dailyMatchDays = [...(user.dailyMatchDays ?? [])]
      if (other !== undefined && !dailyMatchDays.includes(day)) dailyMatchDays.push(day)
      return { ...user, waitingDays, dailyMatchDays, previousMatchIds: other === undefined ? [...user.previousMatchIds] : [...user.previousMatchIds, other] }
    })
    rounds.push({ day, before, after: structuredClone(users), result, reachedIds: [...reached].sort(compareIds) })
  }
  return rounds
}
