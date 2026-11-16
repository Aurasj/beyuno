import type { SupabaseClient } from '@supabase/supabase-js'
import { googleDeletionSession, clearGoogleReauthIntent } from './google-reauth'

export type DeletionStatus = { state: 'queued' | 'retention_review' | 'unknown'; access_closed?: boolean; operational_erasure_verified?: boolean; erasure_complete?: false; application_photo_deletion_complete?: boolean; managed_operational_processing_complete?: boolean; physical_erasure_verified?: false }
const receiptPattern = /^[a-f0-9]{64}$/
export function newDeletionReceipt() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), x => x.toString(16).padStart(2, '0')).join('')
}
export function validReceipt(value: string) { return receiptPattern.test(value) }
// Defense in depth: new backend columns cannot silently enter a downloaded file.
export function validatePersonalExport(data: unknown, expected: string): Record<string, unknown> {
  if (!data || typeof data !== 'object') throw Error('privacy_export_unavailable')
  const v = data as Record<string, unknown>
  const fields: Record<string, string[]> = {
    account: ['id', 'email', 'created_at', 'email_confirmed_at'],
    profile: ['first_name', 'birth_date', 'gender', 'gender_custom', 'city', 'bio', 'onboarding_completed_at', 'created_at', 'updated_at'],
    preferences: ['preferred_genders', 'min_age', 'max_age', 'relationship_intention', 'updated_at'],
    interests: ['selected_ids', 'catalog_version', 'updated_at'],
    participation: ['enabled', 'eligible_from_round_date', 'allow_second_chances', 'second_chances_disclosure_version', 'updated_at'],
    disclosure: ['accepted_at', 'revoked_at', 'notice_version'],
    photos: ['slot', 'position', 'created_at'],
    legal_acceptances: ['document_id', 'document_type', 'accepted_at'],
    sent_messages: ['conversation_reference', 'body', 'created_at'],
  }
  const roots = [...Object.keys(fields), 'format', 'generated_at', 'access_request_required_for', 'contact_status']
  if (Object.keys(v).some(k => !roots.includes(k) && k !== 'notifications') || roots.some(k => !(k in v))) throw Error('privacy_export_unavailable')
  if (v.format !== 'beyuno-personal-data-v1' || (v.account as Record<string, unknown>)?.id !== expected) throw Error('privacy_export_unavailable')
  for (const [name, allowed] of Object.entries(fields)) {
    const rows = ['photos', 'legal_acceptances', 'sent_messages'].includes(name) ? v[name] : [v[name]]
    if (!Array.isArray(rows)) throw Error('privacy_export_unavailable')
    for (const row of rows) if (row !== null && (typeof row !== 'object' || Array.isArray(row) || Object.keys(row).some(k => !allowed.includes(k)))) throw Error('privacy_export_unavailable')
  }
  if (v.notifications !== undefined) {
    const n = v.notifications as Record<string, unknown>
    if (!n || Object.keys(n).sort().join(',') !== 'dismissed,enabled,subscribed_devices' || typeof n.enabled !== 'boolean' || typeof n.dismissed !== 'boolean' || !Number.isInteger(n.subscribed_devices) || Number(n.subscribed_devices) < 0 || Number(n.subscribed_devices) > 20) throw Error('privacy_export_unavailable')
  }
  if (JSON.stringify(v).length > 8000000) throw Error('privacy_export_unavailable')
  return v
}
export function parseDeletionStatus(value: unknown): DeletionStatus {
  if (!value || typeof value !== 'object') throw Error('privacy_response_unconfirmed')
  const v = value as Record<string, unknown>
  if (!['queued', 'retention_review', 'unknown'].includes(String(v.state)) || v.erasure_complete === true || (v.physical_erasure_verified !== undefined && v.physical_erasure_verified !== false) || (v.managed_operational_processing_complete === true && v.application_photo_deletion_complete !== true)) throw Error('privacy_response_unconfirmed')
  for (const flag of ['access_closed', 'operational_erasure_verified', 'erasure_complete', 'application_photo_deletion_complete', 'managed_operational_processing_complete']) {
    if (v[flag] !== undefined && typeof v[flag] !== 'boolean') throw Error('privacy_response_unconfirmed')
  }
  return { state: v.state as DeletionStatus['state'], access_closed: v.access_closed as boolean | undefined, operational_erasure_verified: v.operational_erasure_verified as boolean | undefined, erasure_complete: v.erasure_complete as false | undefined, application_photo_deletion_complete: v.application_photo_deletion_complete as boolean | undefined, managed_operational_processing_complete: v.managed_operational_processing_complete as boolean | undefined, physical_erasure_verified: v.physical_erasure_verified as false | undefined }
}
export function createPrivacyService(client: SupabaseClient) {
  async function identity(expected: string) {
    const { data, error } = await client.auth.getUser()
    if (error || data.user?.id !== expected || !data.user.email || !data.user.email_confirmed_at || data.user.is_anonymous) throw Error('privacy_identity_changed')
    return data.user
  }
  async function submitDeletion(expected: string, token: string, confirmation: string, receipt: string) {
      const { data, error } = await client.rpc('request_my_account_deletion', { p_confirmation: confirmation, p_receipt: receipt }).setHeader('Authorization', `Bearer ${token}`)
      if (error) throw Error('privacy_request_unconfirmed')
      const result = parseDeletionStatus(data)
      if (result.state === 'unknown') throw Error('privacy_request_unconfirmed')
      // Server uses only auth.uid(); it never accepts a browser-supplied owner UUID.
      // Signout failure cannot reverse accepted closure or imply erasure failed.
      try {
        const current = await client.auth.getSession()
        if (current.data.session?.user.id === expected) await client.auth.signOut({ scope: 'local' })
      } catch { /* durable request remains pending; worker revokes all server sessions */ }
      return result
  }
  return {
    async exportData(expected: string) {
      await identity(expected)
      const { data: session } = await client.auth.getSession()
      const token = session.session?.access_token
      if (!token || session.session?.user.id !== expected) throw Error('privacy_identity_changed')
      const { data, error } = await client.rpc('export_my_personal_data').setHeader('Authorization', `Bearer ${token}`)
      if (error || data?.format !== 'beyuno-personal-data-v1' || data.account?.id !== expected) throw Error('privacy_export_unavailable')
      await identity(expected)
      return validatePersonalExport(data, expected)
    },
    async requestDeletion(expected: string, password: string, confirmation: string, receipt: string) {
      if (!password || confirmation !== 'DELETE' || !validReceipt(receipt)) throw Error('privacy_confirmation_required')
      const before = await identity(expected)
      const { data: reauth, error: rejected } = await client.auth.signInWithPassword({ email: before.email!, password })
      if (rejected || reauth.user?.id !== expected) throw Error('privacy_reauthentication_required')
      const token = reauth.session?.access_token
      if (!token || reauth.session?.user.id !== expected) throw Error('privacy_reauthentication_required')
      await identity(expected)
      return submitDeletion(expected, token, confirmation, receipt)
    },
    async requestDeletionWithGoogle(expected: string, confirmation: string, receipt: string,
      options: {storage?: Pick<Storage,'getItem'|'setItem'|'removeItem'>;now?:()=>number} = {}) {
      if (confirmation !== 'DELETE' || !validReceipt(receipt)) throw Error('privacy_confirmation_required')
      const session = await googleDeletionSession(client, expected, options)
      // The SQL RPC independently requires live-session fresh OAuth AMR and a
      // completed registration; a browser intent never authorizes deletion.
      const result = await submitDeletion(expected, session.access_token, confirmation, receipt)
      clearGoogleReauthIntent(options.storage)
      return result
    },
    async status(receipt: string) {
      if (!validReceipt(receipt)) throw Error('privacy_receipt_required')
      const { data, error } = await client.rpc('get_account_deletion_status', { p_receipt: receipt })
      if (error) throw Error('privacy_status_unavailable')
      return parseDeletionStatus(data)
    },
  }
}
