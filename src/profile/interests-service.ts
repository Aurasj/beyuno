import type { SupabaseClient } from '@supabase/supabase-js'
import { readInterestIds, readInterestSelection } from './interests'
import { memberRpc } from './member-rpc'
export function createInterestsService(client: SupabaseClient, userId: string) {
 async function rpc(name: string, args = {}) {
  return readInterestSelection(await memberRpc(client,userId,name,args))
 }
 return { load: () => rpc('get_my_profile_interests'), save: (ids: unknown, revision: number) => rpc('set_my_profile_interests', { p_ids: readInterestIds(ids), p_expected_revision: revision }) }
}
export type InterestsService = ReturnType<typeof createInterestsService>
