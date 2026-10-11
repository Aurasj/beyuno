import type { SyntheticUser } from './types'

export const DEMO_ROUND_ID = 'fictional-round-1'

export function createTwelveUserDemo(): SyntheticUser[] {
  const men = [['Alex', 1], ['Dan', 8], ['Eli', 2], ['Finn', 7], ['Hugo', 5], ['Ivan', 6], ['Leo', 4]] as const
  const women = [['Bianca', 3], ['Carmen', 9], ['Dora', 2], ['Emma', 6], ['Flora', 4]] as const
  return [...men.map(([name, waitingDays]) => ({ name, waitingDays, gender: 'man' as const })),
    ...women.map(([name, waitingDays]) => ({ name, waitingDays, gender: 'woman' as const }))].map((person, i) => ({
    ...person,
    id: person.name.toLowerCase(),
    age: 25 + i,
    onboardingCompleted: true,
    preferencesCompleted: true,
    preferences: { preferred_genders: [person.gender === 'man' ? 'woman' : 'man'], min_age: 18, max_age: 45, relationship_intention: 'long_term' },
    matchingActive: true,
    hasActiveDailyMatch: false,
    safetyExcluded: false,
    blockedIds: [], connectionIds: [], previousMatchIds: [],
  }))
}
