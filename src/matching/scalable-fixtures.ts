import { createDifficultDemo } from './scenarios'
import type { SyntheticUser } from './types'

const genders = ['man', 'woman', 'non_binary', 'self_describe', 'prefer_not_to_say'] as const
function adult(i: number): SyntheticUser {
  const id = `fictional-${String(i).padStart(2, '0')}`
  return {
    id, name: id, age: 30, gender: genders[i % genders.length], waitingDays: i,
    onboardingCompleted: true, preferencesCompleted: true, matchingActive: true,
    hasActiveDailyMatch: false, safetyExcluded: false,
    preferences: { preferred_genders: [...genders], min_age: 18, max_age: 120, relationship_intention: 'long_term' },
    blockedIds: [], connectionIds: [], previousMatchIds: [],
  }
}

export function createTwentyUsers(): SyntheticUser[] {
  return Array.from({ length: 20 }, (_, i) => {
    const user = adult(i)
    return { ...user, gender: i < 10 ? 'man' : 'woman',
      preferences: { ...user.preferences!, preferred_genders: [i < 10 ? 'woman' : 'man'] } }
  })
}

export function createTwentyOneUsers(): SyntheticUser[] {
  return Array.from({ length: 21 }, (_, i) => adult(i))
}

export function createRestrictedUsers(): SyntheticUser[] {
  // Separate age bands give components of sizes 4, 5, 1, 16. Hence <=12 pairs.
  // The small component supplies scarce candidates, an odd cycle and an isolate.
  const older = Array.from({ length: 16 }, (_, i) => {
    const user = adult(i)
    return { ...user, age: 70 + i,
      preferences: { ...user.preferences!, min_age: 70, max_age: 90, relationship_intention: 'figuring_out' as const } }
  })
  older[0] = { ...older[0], blockedIds: [older[1].id] }
  older[2] = { ...older[2], previousMatchIds: [older[3].id] }
  return [...createDifficultDemo(), ...older]
}
