import type { SupabaseClient } from '@supabase/supabase-js'
import type { RegistrationRelease } from './registration-release'
import { memberRpc } from '../profile/member-rpc'

export interface PublicRegistrationPolicy { mode: 'public_open_beta'; enabled: boolean; google_enabled: boolean }
export interface PublicRegistrationStatus { state: 'pending' | 'complete' | 'closed'; provider: 'google' | 'email'; registration_open: boolean }
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
export function readRegistrationPolicy(v: unknown): PublicRegistrationPolicy {
  if (!object(v) || Object.keys(v).sort().join(',') !== 'enabled,google_enabled,mode' || v.mode !== 'public_open_beta' || typeof v.enabled !== 'boolean' || typeof v.google_enabled !== 'boolean') throw Error('Registration availability could not be verified.')
  return { mode: v.mode, enabled: v.enabled, google_enabled: v.google_enabled }
}
export function readRegistrationStatus(v: unknown): PublicRegistrationStatus {
  if (!object(v) || Object.keys(v).sort().join(',') !== 'provider,registration_open,state' || !['pending','complete','closed'].includes(String(v.state)) || !['google','email'].includes(String(v.provider)) || typeof v.registration_open !== 'boolean') throw Error('Your registration status could not be verified.')
  return v as unknown as PublicRegistrationStatus
}
export async function loadPublicRegistrationPolicy(client: SupabaseClient, signal?: AbortSignal): Promise<PublicRegistrationPolicy> {
  const {data,error} = await client.rpc('get_public_registration_policy').abortSignal(signal ?? AbortSignal.timeout(5000))
  if (error) throw Error('Registration availability could not be verified.')
  return readRegistrationPolicy(data)
}
export async function loadPublicRegistrationStatus(client: SupabaseClient, userId: string): Promise<PublicRegistrationStatus> {
  return readRegistrationStatus(await memberRpc(client,userId,'get_public_registration_status',{},5000))
}
export async function completePublicRegistration(client: SupabaseClient, userId: string, release: RegistrationRelease,
  values: {birthDate:string;ageConfirmed:boolean;termsAccepted:boolean;privacyAcknowledged:boolean}, requestId: string): Promise<void> {
  if (!values.ageConfirmed || !values.termsAccepted || !values.privacyAcknowledged || !/^\d{4}-\d{2}-\d{2}$/.test(values.birthDate) || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(requestId)) throw Error('Review your birth date and each required acknowledgment.')
  const result = await memberRpc(client,userId,'complete_public_registration',{
    p_birth_date:values.birthDate,p_terms_version:release.terms.version,p_terms_sha256:release.terms.sha256,
    p_privacy_version:release.privacy.version,p_privacy_sha256:release.privacy.sha256,
    p_age_confirmed:true,p_terms_accepted:true,p_privacy_acknowledged:true,p_request_id:requestId,
  })
  if (!object(result) || result.state !== 'complete' || result.recorded !== true) throw Error('Registration could not be confirmed. Reload to check before trying again.')
  const status = await loadPublicRegistrationStatus(client,userId)
  if (status.state !== 'complete') throw Error('Registration could not be confirmed. Reload to check before trying again.')
}
