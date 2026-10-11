import type { SupabaseClient } from '@supabase/supabase-js'
import { createProfileService } from '../onboarding/profile-service'
import { OnboardingError, PROFILE_COLUMNS, readProfile, stepPatch, validateStep } from '../onboarding/profile'
import type { ProfileDraft } from '../onboarding/profile'

export function createAccountProfileService(client: SupabaseClient, expectedUserId: string) {
  const onboarding = createProfileService(client, expectedUserId)
  async function verify() {
    const { data: { user }, error } = await client.auth.getUser()
    if (error || user?.id !== expectedUserId) throw new OnboardingError('Your session changed or expired. Please log in again.')
  }
  async function load() {
    const profile = await onboarding.load()
    await verify()
    return profile
  }
  async function save(draft: ProfileDraft) {
    if (Object.keys(validateStep(draft, 4)).length) throw new OnboardingError('Please check your profile before saving.')
    await verify()
    const { data, error } = await client.from('profiles').update(stepPatch(draft, 4))
      .eq('id', expectedUserId).select(PROFILE_COLUMNS).maybeSingle()
    if (error) throw new OnboardingError('We couldn’t save your profile. Your edits are still here. Please try again.')
    await verify()
    return readProfile(data)
  }
  return { load, save }
}
