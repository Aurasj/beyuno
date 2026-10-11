import type { Gender } from '../onboarding/profile'
import type { INTENTIONS, Preferences } from '../preferences/preferences'

export type RelationshipIntention = typeof INTENTIONS[number]['value']
export type PermanentPreferences = Omit<Preferences, 'relationship_intention'> & { relationship_intention: RelationshipIntention }

// Synthetic input only. No auth client, database IDs, clock, or I/O is required.
export interface SyntheticUser {
  readonly id: string
  readonly name: string
  readonly age: number
  readonly gender: Gender
  readonly onboardingCompleted: boolean
  readonly preferencesCompleted: boolean
  readonly preferences: PermanentPreferences | null
  readonly matchingActive: boolean
  readonly hasActiveDailyMatch: boolean
  readonly safetyExcluded: boolean
  readonly waitingDays: number
  readonly dailyMatchDays?: readonly number[]
  readonly blockedIds: readonly string[]
  readonly connectionIds: readonly string[]
  readonly previousMatchIds: readonly string[]
  readonly temporaryAgeRange?: {
    readonly approved: boolean
    readonly roundId: string
    readonly min_age: number
    readonly max_age: number
  }
  readonly temporaryIntentionFlexibility?: {
    readonly approved: boolean
    readonly roundId: string
  }
}

export type Pair = readonly [string, string]
export interface CompatibilityGraph {
  readonly vertices: readonly { readonly id: string; readonly waitingDays: number; readonly recentMatchCount?: number }[]
  readonly edges: readonly Pair[]
}
export type UnmatchedReason = 'no_compatible_candidates' | 'not_selected_due_to_capacity' | 'ineligible' | 'excluded_by_safety_rule'
export interface UnmatchedUser {
  readonly id: string
  readonly reason: UnmatchedReason
  readonly candidateCount: number
}
