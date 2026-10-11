import { GENDERS } from '../onboarding/profile'
import type { Gender } from '../onboarding/profile'

export const MIN_AGE = 18
export const MAX_AGE = 120
export const INTENTIONS = [
  { value: 'long_term', label: 'Long-term relationship', description: 'Looking for a lasting connection.' },
  { value: 'casual', label: 'Casual dating', description: 'Meeting people without a long-term expectation.' },
  { value: 'figuring_out', label: 'Still figuring it out', description: 'Open to exploring what feels right.' },
] as const
export interface Preferences {
  preferred_genders: Gender[]
  min_age: number
  max_age: number
  relationship_intention: string
}
export type PreferenceErrors = Partial<Record<keyof Preferences, string>>
export const PREFERENCE_COLUMNS = 'preferred_genders,min_age,max_age,relationship_intention'
export function validatePreferences(value: Preferences): PreferenceErrors {
  const errors: PreferenceErrors = {}
  if (!Array.isArray(value.preferred_genders) || !value.preferred_genders.length ||
    new Set(value.preferred_genders).size !== value.preferred_genders.length ||
    value.preferred_genders.some(gender => !GENDERS.some(item => item.value === gender))) {
    errors.preferred_genders = 'Choose at least one supported gender category, without duplicates.'
  }
  for (const field of ['min_age', 'max_age'] as const) {
    if (!Number.isInteger(value[field]) || value[field] < MIN_AGE || value[field] > MAX_AGE) errors[field] = 'Enter a whole age from 18 to 120.'
  }
  if (!errors.min_age && !errors.max_age && value.min_age > value.max_age) errors.max_age = 'Maximum age must be at least the minimum age.'
  if (!INTENTIONS.some(item => item.value === value.relationship_intention)) errors.relationship_intention = 'Choose your relationship intention.'
  return errors
}
export function preferencesConfigured(value: unknown): value is Preferences {
  return !!value && typeof value === 'object' && Object.keys(validatePreferences(value as Preferences)).length === 0
}
export function preferencePatch(value: Preferences): Preferences {
  return { preferred_genders: [...value.preferred_genders], min_age: value.min_age, max_age: value.max_age, relationship_intention: value.relationship_intention }
}
