import type { SupabaseClient } from '@supabase/supabase-js'
import { memberRpc } from '../profile/member-rpc'

export type DailyState = 'disabled' | 'setup' | 'paused' | 'scheduled' | 'preparing' | 'delayed' | 'unmatched' | 'failed' | 'matched'
export interface DailyStatus {
 state: DailyState; enabled: boolean; revision: number; next_round: string | null;
 conversation_id: string | null; round_date: string; publication_enabled: boolean;
}
const states: DailyState[] = ['disabled','setup','paused','scheduled','preparing','delayed','unmatched','failed','matched']
const uuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v)
const date = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
export function readDailyStatus(value: unknown): DailyStatus {
 const v = value as DailyStatus | null
 if (!v || !states.includes(v.state) || typeof v.enabled !== 'boolean' || typeof v.publication_enabled !== 'boolean' ||
  !Number.isSafeInteger(v.revision) || v.revision < 0 || !date(v.round_date) ||
  (v.next_round !== null && !date(v.next_round)) ||
  (v.conversation_id !== null && !uuid(v.conversation_id)) || (v.state === 'matched') !== (v.conversation_id !== null)) throw Error('Daily matching is unavailable. Please retry.')
 return {state:v.state,enabled:v.enabled,revision:v.revision,next_round:v.next_round,conversation_id:v.conversation_id,round_date:v.round_date,publication_enabled:v.publication_enabled}
}
export const dailyCopy: Record<DailyState, string> = {
 disabled: 'Daily matching is not enabled yet.', setup: 'Complete your preferences and review automatic profile disclosure to be ready.',
 paused: 'Matching is paused. Your existing conversations stay open.', scheduled: 'You’re in for your next eligible daily round.',
 preparing: 'Your daily connection is being prepared.', delayed: 'Your connection is taking a little longer.',
 unmatched: 'Not today. Maybe tomorrow.', failed: "We couldn't complete today's matching. You're automatically in for tomorrow.",
 matched: 'Your connection is ready.',
}
export function createDailyService(client: SupabaseClient, userId: string) {
 return {
  async load(signal?: AbortSignal) {
   return readDailyStatus(await memberRpc(client,userId,'get_my_daily_matching',{},15000,signal))
  },
  async change(enabled: boolean, revision: number, requestId: string) {
   if (!Number.isSafeInteger(revision) || revision < 0 || !uuid(requestId)) throw Error('Reload matching settings.')
   await memberRpc(client,userId,enabled ? 'resume_matching' : 'pause_matching', {expected_revision:revision,request_id:requestId})
  },
  async resolveMatch(matchId: string, signal?: AbortSignal) {
   if (!uuid(matchId)) throw Error('Conversation unavailable.')
   const data=await memberRpc(client,userId,'resolve_my_match',{p_match:matchId},15000,signal)
   if (!uuid(data)) throw Error('Conversation unavailable.')
   return data
  },
 }
}
