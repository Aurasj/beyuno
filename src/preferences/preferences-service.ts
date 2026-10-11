import type { SupabaseClient } from '@supabase/supabase-js'
import { PREFERENCE_COLUMNS, preferencePatch, preferencesConfigured } from './preferences'
import type { Preferences } from './preferences'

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
    const { data, error } = await client.from('dating_preferences').select(PREFERENCE_COLUMNS).eq('user_id', userId).maybeSingle()
    if (error) throw new Error('Could not load preferences.')
    await verify()
    return data === null ? null : read(data)
  }
  async function save(value: Preferences): Promise<Preferences> {
    if (!preferencesConfigured(value)) throw new Error('Please check your preferences.')
    // Separate insert/update avoids granting UPDATE on the immutable owner ID.
    const existing = await load()
    await verify()
    const patch = preferencePatch(value)
    const query = existing ? client.from('dating_preferences').update(patch).eq('user_id', userId)
      : client.from('dating_preferences').insert({ user_id: userId, ...patch })
    const { data, error } = await query.select(PREFERENCE_COLUMNS).single()
    if (error) throw new Error('Could not save preferences. Please retry.')
    await verify()
    return read(data)
  }
  return { load, save }
}
