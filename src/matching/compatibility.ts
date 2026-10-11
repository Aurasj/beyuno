import { GENDERS } from '../onboarding/profile'
import { MIN_AGE, MAX_AGE, preferencesConfigured } from '../preferences/preferences'
import { assertPoolLimit, compareIds, validId } from './graph'
import { countRecentMatches, validateDayIndex } from './recent-history'
import type { CompatibilityGraph, Pair, SyntheticUser, UnmatchedUser } from './types'

function validateUser(user: SyntheticUser) {
  if (!user || !validId(user.id) || !validId(user.name)) throw new Error('Synthetic users need nonempty IDs and names.')
  if (!Number.isInteger(user.age) || user.age < 0 || user.age > MAX_AGE) throw new Error('Invalid synthetic age; use a whole age from 0 to 120.')
  if (!GENDERS.some(item => item.value === user.gender)) throw new Error('Unsupported gender category.')
  for (const flag of ['onboardingCompleted', 'preferencesCompleted', 'matchingActive', 'hasActiveDailyMatch', 'safetyExcluded'] as const) {
    if (typeof user[flag] !== 'boolean') throw new Error(`Invalid synthetic eligibility flag: ${flag}.`)
  }
  if (!Number.isSafeInteger(user.waitingDays) || user.waitingDays < 0) throw new Error('Waiting days must be a nonnegative safe integer.')
  if (user.preferences !== null && !preferencesConfigured(user.preferences)) throw new Error('Invalid permanent dating preferences.')
  // Array.some skips holes. Validate every supplied slot at this matching boundary.
  if (user.preferences !== null && [...user.preferences.preferred_genders].some(gender => !GENDERS.some(item => item.value === gender))) throw new Error('Invalid permanent dating preferences.')
  if (user.preferencesCompleted && user.preferences === null) throw new Error('Completed preferences require a valid preference record.')
  for (const field of ['blockedIds', 'connectionIds', 'previousMatchIds'] as const) {
    const ids = user[field]
    if (!Array.isArray(ids) || [...ids].some(id => !validId(id) || id === user.id) || new Set(ids).size !== ids.length) throw new Error(`Invalid synthetic exclusion list: ${field}.`)
  }
  for (const override of [user.temporaryAgeRange, user.temporaryIntentionFlexibility]) {
    if (override !== undefined && (!override || typeof override.approved !== 'boolean' || !validId(override.roundId))) throw new Error('Temporary consent needs an explicit approval and round ID.')
  }
  const age = user.temporaryAgeRange
  // Invalid overrides are rejected even if unapproved or for another round.
  if (age && (!Number.isInteger(age.min_age) || !Number.isInteger(age.max_age) || age.min_age < MIN_AGE || age.max_age > MAX_AGE || age.min_age > age.max_age)) throw new Error('Invalid temporary age range.')
}

function eligible(user: SyntheticUser) {
  return user.age >= MIN_AGE && user.onboardingCompleted && user.preferencesCompleted && user.preferences !== null && user.matchingActive && !user.hasActiveDailyMatch && !user.safetyExcluded
}
function acceptsAge(user: SyntheticUser, age: number, roundId: string) {
  const override = user.temporaryAgeRange
  const range = override?.approved === true && override.roundId === roundId ? override : user.preferences!
  return age >= range.min_age && age <= range.max_age
}
function allowsIntentionFlexibility(user: SyntheticUser, roundId: string) {
  return user.temporaryIntentionFlexibility?.approved === true && user.temporaryIntentionFlexibility.roundId === roundId
}
function compatible(a: SyntheticUser, b: SyntheticUser, roundId: string) {
  for (const field of ['blockedIds', 'connectionIds', 'previousMatchIds'] as const) {
    if (a[field].includes(b.id) || b[field].includes(a.id)) return false
  }
  if (!a.preferences!.preferred_genders.includes(b.gender) || !b.preferences!.preferred_genders.includes(a.gender)) return false
  if (!acceptsAge(a, b.age, roundId) || !acceptsAge(b, a.age, roundId)) return false
  const intentionA = a.preferences!.relationship_intention, intentionB = b.preferences!.relationship_intention
  return intentionA === intentionB || intentionA === 'figuring_out' || intentionB === 'figuring_out' ||
    (allowsIntentionFlexibility(a, roundId) && allowsIntentionFlexibility(b, roundId))
}

export function buildCompatibilityGraph(users: readonly SyntheticUser[], roundId: string, dayIndex?: number): { graph: CompatibilityGraph; excluded: UnmatchedUser[] } {
  if (!Array.isArray(users)) throw new Error('A synthetic user array is required.')
  assertPoolLimit(users.length)
  validateDayIndex(dayIndex)
  if (!validId(roundId)) throw new Error('An explicit simulated round ID is required.')
  users.forEach(validateUser)
  users.forEach(user => countRecentMatches(user.dailyMatchDays, dayIndex))
  if (new Set(users.map(user => user.id)).size !== users.length) throw new Error('Duplicate synthetic user IDs.')
  if (!Number.isSafeInteger(users.reduce((sum, user) => sum + user.waitingDays, 0))) throw new Error('Total waiting days exceed the safe integer range.')
  const sorted = [...users].sort((a, b) => compareIds(a.id, b.id))
  const active = sorted.filter(eligible)
  const excluded: UnmatchedUser[] = sorted.filter(user => !eligible(user)).map(user => ({ id: user.id, reason: user.safetyExcluded ? 'excluded_by_safety_rule' : 'ineligible', candidateCount: 0 }))
  const edges: Pair[] = []
  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      if (compatible(active[i], active[j], roundId)) edges.push([active[i].id, active[j].id])
    }
  }
  return { graph: { vertices: active.map(user => ({ id: user.id, waitingDays: user.waitingDays, recentMatchCount: countRecentMatches(user.dailyMatchDays, dayIndex) })), edges }, excluded }
}
