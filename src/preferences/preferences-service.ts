import type { SupabaseClient } from '@supabase/supabase-js'
import { PREFERENCE_COLUMNS, preferencePatch, preferencesConfigured } from './preferences'
import type { Preferences } from './preferences'
import { createPreferenceConsentService } from '../privacy/preference-consent-service'
import { memberRpc } from '../profile/member-rpc'

export function createPreferencesService(client: SupabaseClient, userId: string) {
  async function verify() {
    const { data: { user }, error } = await client.auth.getUser()
    if (error || user?.id !== userId) throw new Error('Your session changed. Please log in again.')
  }
  function read(value: unknown): Preferences {
    if (!preferencesConfigured(value)) throw new Error('Your preferences could not be read. Please retry.')
    return preferencePatch(value)
  }
  async function load(): Promise<Preferences | null> {
    await verify()
    const consent=await createPreferenceConsentService(client,userId).load()
    if (!consent.active) return null
    const { data, error } = await client.from('dating_preferences').select(PREFERENCE_COLUMNS).eq('user_id', userId).maybeSingle()
    if (error) throw new Error('Could not load preferences.')
    await verify()
    const current=await createPreferenceConsentService(client,userId).load()
    if (!current.active) return null
    if (current.revision!==consent.revision) throw new Error('Preference consent changed. Reload current preferences.')
    return data === null ? null : read(data)
  }
  async function save(value: Preferences): Promise<Preferences> {
    if (!preferencesConfigured(value)) throw new Error('Please check your preferences.')
    const consent=await createPreferenceConsentService(client,userId).load()
    if (!consent.active) throw new Error('Explicit preference consent is required before saving.')
    const patch = preferencePatch(value)
    const receipt=await memberRpc(client,userId,'save_dating_preferences',{p_preferences:patch,p_consent_revision:consent.revision,p_request_id:crypto.randomUUID()}) as {saved?:unknown;consent_revision?:unknown}|null
    if (!receipt||receipt.saved!==true||receipt.consent_revision!==consent.revision) throw new Error('The preference save was not confirmed. Reload current preferences.')
    const current=await createPreferenceConsentService(client,userId).load()
    if (!current.active||current.revision!==consent.revision) throw new Error('Preference consent changed. Reload current preferences.')
    const saved=await load()
    if (!saved) throw new Error('The saved preferences could not be confirmed. Reload current preferences.')
    return saved
  }
  return { load, save }
}
