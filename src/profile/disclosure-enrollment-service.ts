import type { SupabaseClient } from '@supabase/supabase-js'
import { DISCLOSURE_NOTICE, DISCLOSURE_NOTICE_VERSION } from './disclosure-notice'
import { readPeerDisclosure, isUuid } from '../chat/chat-contract'
import type { PeerDisclosure } from '../chat/chat-contract'
import { memberRpc } from './member-rpc'
export interface EnrollmentStatus { active: boolean; revision: number; notice_version: typeof DISCLOSURE_NOTICE_VERSION; accepted_at: string | null; revoked_at: string | null }
export interface DisclosureNoticeBundle {
 notice_version: typeof DISCLOSURE_NOTICE_VERSION; notice: typeof DISCLOSURE_NOTICE;
 preview: PeerDisclosure['fields']; eligible: boolean; token: string | null; expires_at: string | null; enrollment: EnrollmentStatus;
}
function canonical(value: unknown): string {
 if (Array.isArray(value)) return '['+value.map(canonical).join(',')+']'
 if (value && typeof value === 'object') return '{'+Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>JSON.stringify(k)+':'+canonical(v)).join(',')+'}'
 return JSON.stringify(value)
}
function record(value: unknown): Record<string, unknown> { if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Disclosure settings unavailable.');return value as Record<string, unknown> }
const instant = (v: unknown): v is string | null => v === null || typeof v === 'string' && Number.isFinite(Date.parse(v))
export function readEnrollmentStatus(value: unknown): EnrollmentStatus {
 const v=record(value)
 if (v.notice_version !== DISCLOSURE_NOTICE_VERSION || typeof v.active !== 'boolean' || !Number.isSafeInteger(v.revision) || Number(v.revision)<0 || !instant(v.accepted_at) || !instant(v.revoked_at)) throw new Error('Disclosure settings unavailable.')
 return { notice_version: DISCLOSURE_NOTICE_VERSION, active: v.active, revision: Number(v.revision), accepted_at: v.accepted_at, revoked_at: v.revoked_at }
}
export function readDisclosureNotice(value: unknown): DisclosureNoticeBundle {
 const v=record(value)
 if (v.notice_version !== DISCLOSURE_NOTICE_VERSION || canonical(v.notice) !== canonical(DISCLOSURE_NOTICE) || typeof v.eligible !== 'boolean' || !instant(v.expires_at) ||
  (v.eligible ? !isUuid(v.token) || v.expires_at === null : v.token !== null || v.expires_at !== null)) throw new Error('Review the current disclosure notice again.')
 // This is the caller's own preview, not a peer disclosure or a milestone grant.
 const preview=readPeerDisclosure({policy_version:'automatic-profile-disclosure-v1',authorized:true,disclosure_enabled:true,unlocked_level:3,photo_access:false,fields:v.preview}).fields
 return { notice_version: DISCLOSURE_NOTICE_VERSION, notice: DISCLOSURE_NOTICE, preview, eligible: v.eligible, token: v.token as string | null, expires_at: v.expires_at, enrollment: readEnrollmentStatus(v.enrollment) }
}
export function createDisclosureEnrollmentService(client: SupabaseClient, userId: string) {
 async function rpc(name: string, args = {}) {
  return memberRpc(client,userId,name,args)
 }
 return {
  async load() { return readDisclosureNotice(await rpc('get_profile_disclosure_notice')) },
  async enroll(bundle: DisclosureNoticeBundle, requestId: string) {
   if (!bundle.eligible || !bundle.token || bundle.enrollment.active) throw new Error('Review the current notice first.')
   return readEnrollmentStatus(await rpc('enroll_profile_disclosure',{p_notice_version:bundle.notice_version,p_notice_token:bundle.token,p_expected_revision:bundle.enrollment.revision,p_request_id:requestId,p_confirm:true}))
  },
  async withdraw() { await rpc('revoke_profile_disclosure_enrollment') },
 }
}
export type DisclosureEnrollmentService = ReturnType<typeof createDisclosureEnrollmentService>
