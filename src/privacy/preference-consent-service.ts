import type { SupabaseClient } from '@supabase/supabase-js'
import { memberRpc } from '../profile/member-rpc'
import { SENSITIVE_PREFERENCE_NOTICE, SENSITIVE_PREFERENCE_PURPOSE, SENSITIVE_PREFERENCE_VERSION } from './sensitive-preference-notice'
export interface PreferenceConsent { active: boolean; revision: number; notice_digest: string; action: 'grant' | 'withdraw' | null; recorded_at: string | null }
function stable(value: unknown): string {
 if (Array.isArray(value)) return '['+value.map(stable).join(',')+']'
 if (value && typeof value==='object') return '{'+Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>JSON.stringify(k)+':'+stable(v)).join(',')+'}'
 return JSON.stringify(value)
}
export function readPreferenceConsent(value: unknown): PreferenceConsent {
 const v=value as Record<string,unknown> | null
 if (!v || v.version!==SENSITIVE_PREFERENCE_VERSION || v.purpose!==SENSITIVE_PREFERENCE_PURPOSE || stable(v.notice)!==stable(SENSITIVE_PREFERENCE_NOTICE)
  || typeof v.active!=='boolean' || !Number.isSafeInteger(v.revision) || Number(v.revision)<0
  || typeof v.notice_digest!=='string' || !/^[a-f0-9]{64}$/.test(v.notice_digest)
  || ![null,'grant','withdraw'].includes(v.action as never) || !(v.recorded_at===null || typeof v.recorded_at==='string' && Number.isFinite(Date.parse(v.recorded_at)))
  || (v.revision===0)!==(v.action===null) || Number(v.revision)>0 && v.recorded_at===null || v.active && v.action!=='grant') throw Error('Review the current preference consent notice again.')
 return {active:v.active,revision:Number(v.revision),notice_digest:v.notice_digest,action:v.action as PreferenceConsent['action'],recorded_at:v.recorded_at as string|null}
}
export function createPreferenceConsentService(client: SupabaseClient,userId: string) {
 return {
  async load() { return readPreferenceConsent(await memberRpc(client,userId,'get_dating_preference_consent')) },
  async choose(status: PreferenceConsent,action: 'grant'|'withdraw',requestId: string,confirmed: boolean) {
   if (confirmed!==true || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(requestId) || action==='grant' && status.active) throw Error('A new explicit choice is required.')
   await memberRpc(client,userId,'set_dating_preference_consent',{p_action:action,p_version:SENSITIVE_PREFERENCE_VERSION,p_notice_digest:status.notice_digest,p_expected_revision:status.revision,p_request_id:requestId,p_confirm:true})
   // An acknowledged prior request is not proof of CURRENT consent.
  },
 }
}
