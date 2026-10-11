import type { SupabaseClient } from '@supabase/supabase-js'
import { OnboardingError, PROFILE_COLUMNS, readProfile, stepPatch, validateStep } from './profile'
import type { ProfileDraft, SavedProfile } from './profile'

// expectedUserId comes exclusively from AuthProvider, never from editable input.
export function createProfileService(client: SupabaseClient, expectedUserId: string) {
  async function verifiedUser() {
    const { data: { user }, error } = await client.auth.getUser()
    if (error || !user || user.id !== expectedUserId) throw new OnboardingError('Your session changed or expired. Please log in again before saving.')
    return user.id
  }
  async function load(): Promise<SavedProfile> {
    const id = await verifiedUser()
    const { data, error } = await client.from('profiles').select(PROFILE_COLUMNS).eq('id', id).maybeSingle()
    if (error) throw new OnboardingError('We couldn’t load your profile. Check your connection and try again.')
    return readProfile(data)
  }
  async function save(values: ProfileDraft, step: number): Promise<SavedProfile> {
    const errors = validateStep(values, step)
    if (Object.keys(errors).length) throw new OnboardingError('Please check your answers before saving.')
    const id = await verifiedUser()
    const { data, error } = await client.from('profiles').update(stepPatch(values, step))
      .eq('id', id).is('onboarding_completed_at', null).select(PROFILE_COLUMNS).maybeSingle()
    if (error) throw new OnboardingError('We couldn’t save your answer. Your changes are still here. Check your connection and try again.')
    if (!data) throw new OnboardingError('Your profile was not updated. It may have been completed in another tab. Reload your saved profile to continue.')
    return readProfile(data)
  }
  async function complete(values: ProfileDraft): Promise<void> {
    // A previous RPC may have committed even if its response was lost.
    const existing = await load()
    if (existing.onboarding_completed_at !== null) return
    await save(values, 4)
    await verifiedUser()
    const { error } = await client.rpc('complete_onboarding')
    if (error) throw new OnboardingError('Your answers are saved, but we couldn’t complete your profile. Please retry. If this continues, contact the app developer.')
    const completed = await load()
    if (completed.onboarding_completed_at === null) throw new OnboardingError('Your answers are saved, but completion has not been confirmed. Please retry.')
  }
  return { load, save, complete }
}
