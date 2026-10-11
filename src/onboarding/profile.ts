export const GENDERS = [
  { value: 'man', label: 'Man' },
  { value: 'woman', label: 'Woman' },
  { value: 'non_binary', label: 'Non-binary' },
  { value: 'self_describe', label: 'Let me describe' },
  { value: 'prefer_not_to_say', label: 'Prefer not to say' },
] as const

export type Gender = typeof GENDERS[number]['value']
export interface ProfileDraft {
  first_name: string
  gender: Gender | ''
  gender_custom: string
  city: string
  bio: string
}
export interface SavedProfile {
  first_name: string | null
  gender: Gender | null
  gender_custom: string | null
  city: string | null
  bio: string | null
  onboarding_completed_at: string | null
}
export type ProfileErrors = Partial<Record<keyof ProfileDraft, string>>
export const PROFILE_COLUMNS = 'first_name,gender,gender_custom,city,bio,onboarding_completed_at'
export class OnboardingError extends Error {}
// PostgreSQL char_length counts Unicode code points, not UTF-16 code units.
export const characterCount = (value: string) => Array.from(value).length

export function validateStep(values: ProfileDraft, step: number): ProfileErrors {
  const errors: ProfileErrors = {}
  const checkText = (field: 'first_name' | 'gender_custom' | 'city', label: string, max: number) => {
    const length = characterCount(values[field].trim())
    if (!length || length > max) errors[field] = `Enter ${label} between 1 and ${max} characters.`
    else if (values[field].includes('\0')) errors[field] = 'Remove the unsupported character and try again.'
  }
  if (step === 0 || step === 4) checkText('first_name', 'your first name', 50)
  if (step === 1 || step === 4) {
    if (!GENDERS.some(gender => gender.value === values.gender)) errors.gender = 'Choose how you identify.'
    if (values.gender === 'self_describe') checkText('gender_custom', 'your description', 100)
  }
  if (step === 2 || step === 4) checkText('city', 'your city', 100)
  if ((step === 3 || step === 4) && (characterCount(values.bio) > 500 || values.bio.includes('\0'))) {
    errors.bio = 'Use up to 500 characters, without unsupported characters.'
  }
  return errors
}

// Explicit allowlist: never spread a form or a fetched row into an UPDATE.
export function stepPatch(values: ProfileDraft, step: number) {
  const all = {
    first_name: values.first_name.trim(),
    gender: values.gender as Gender,
    gender_custom: values.gender === 'self_describe' ? values.gender_custom.trim() : null,
    city: values.city.trim(),
    bio: values.bio,
  }
  switch (step) {
    case 0: return { first_name: all.first_name }
    case 1: return { gender: all.gender, gender_custom: all.gender_custom }
    case 2: return { city: all.city }
    case 3: return { bio: all.bio }
    case 4: return all
    default: throw new Error('Unknown onboarding step.')
  }
}

export function toDraft(profile: SavedProfile): ProfileDraft {
  return { first_name: profile.first_name ?? '', gender: profile.gender ?? '',
    gender_custom: profile.gender_custom ?? '', city: profile.city ?? '', bio: profile.bio ?? '' }
}

export function resumeStep(profile: SavedProfile): number {
  const draft = toDraft(profile)
  for (let step = 0; step < 4; step++) {
    if (Object.keys(validateStep(draft, step)).length || (step === 3 && profile.bio === null)) return step
  }
  return 4
}

export function readProfile(value: unknown): SavedProfile {
  if (!value || typeof value !== 'object') throw new OnboardingError('Your profile could not be found. Please contact the app developer.')
  const record = value as Record<string, unknown>
  for (const field of PROFILE_COLUMNS.split(',')) {
    if (record[field] !== null && typeof record[field] !== 'string') throw new OnboardingError('Your saved profile could not be read. Please try again.')
  }
  if (record.gender !== null && !GENDERS.some(gender => gender.value === record.gender)) throw new OnboardingError('Your saved gender could not be read. Please contact the app developer.')
  if (record.onboarding_completed_at !== null && !Number.isFinite(Date.parse(record.onboarding_completed_at as string))) throw new OnboardingError('Your profile status could not be read. Please try again.')
  return record as unknown as SavedProfile
}
