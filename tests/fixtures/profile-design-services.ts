// Offline UI preview only: synthetic state lives in this browser's sessionStorage.
// No Supabase client, network transport, credentials or operational runner.
import { stepPatch } from '../../src/onboarding/profile'
import { DISCLOSURE_NOTICE, DISCLOSURE_NOTICE_VERSION } from '../../src/profile/disclosure-notice'

export const mode = new URLSearchParams(location.search).get('mode') ?? 'complete'
const storageKey = 'beyuno-offline-design3'
export let currentId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const full = { first_name: 'Ana', gender: 'woman', gender_custom: null, city: 'Bucharest', bio: 'Books and coffee.', onboarding_completed_at: '2026-10-23T00:00:00Z' }
const blank = { first_name: null, gender: null, gender_custom: null, city: null, bio: null, onboarding_completed_at: null }
const state = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null') ?? {
  profile: mode === 'new' ? blank : full,
  sensitiveConsent: mode !== 'new', consentRevision: mode === 'new' ? 0 : 1,
  interests: { catalog_version: 'curated-interests-v1', ids: [], revision: 0 },
  preferences: mode === 'new' ? null : { preferred_genders: ['man'], min_age: 25, max_age: 40, relationship_intention: 'long_term' },
  gallery: { revision: 1, photos: [{ slot: 1, position: 1, primary: true }, { slot: 2, position: 2, primary: false }], cleanup_pending: false },
}
const original = state
const second = { ...structuredClone(state), profile: { ...full, first_name: 'Other', city: 'Cluj', bio: 'A different account.' } }
function own() { return currentId.startsWith('a') ? original : second }
const calls: { kind: string; step?: number; action?: string }[] = []
const failures = new Set<string>()
let uploadRecovery: { id: string; slot: number; state: string; cleanup: string; needsFile: boolean } | null = null
let releaseSave: (() => void) | null = null, hold = false
function persist() { sessionStorage.setItem(storageKey, JSON.stringify(own())) }
async function check(id: string, kind: string) {
  if (currentId !== id) throw Error('offline_identity_rejected')
  if (failures.delete(kind)) throw Error('offline_unavailable')
  if (hold && kind === 'profile-save') await new Promise<void>(resolve => { releaseSave = resolve })
  if (currentId !== id) throw Error('offline_identity_changed')
}
Object.assign(window, { design3Preview: {
  calls, snapshot: () => structuredClone(own()), fail: (kind: string) => failures.add(kind),
  hold: () => { hold = true }, release: () => { hold = false; releaseSave?.() },
  cleanupPending: () => { own().gallery.cleanup_pending = true },
  uploadPending: (cleanup = false) => { uploadRecovery = { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', slot: 3, state: cleanup ? 'committed' : 'uploading', cleanup: cleanup ? 'uncertain' : 'pending', needsFile: !cleanup } },
  switchAccount: () => { currentId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'; window.dispatchEvent(new Event('preview-account')) },
} })
export const user = () => ({ id: currentId, email_confirmed_at: '2026-10-23T00:00:00Z' })
export const supabase = {
  auth: {
    async getUser() { return { data: { user: mode === 'stale' ? null : user() }, error: null } },
    async signInWithPassword() { window.dispatchEvent(new Event('preview-account')); return { data: { session: { user: user() } }, error: null } },
  },
  from() { return { select() { return { eq() { return { async maybeSingle() { return { data: own().profile, error: null } } } } } } } },
}
export function createProfileService(_client: unknown, id: string) {
  return {
    async load() { await check(id, 'profile-load'); return structuredClone(own().profile) },
    async save(draft: Parameters<typeof stepPatch>[0], step = 4) {
      await check(id, 'profile-save'); await check(id, 'profile-step-' + step)
      calls.push({ kind: 'profile-save', step }); Object.assign(own().profile, stepPatch(draft, step)); persist()
      return structuredClone(own().profile)
    },
    async complete() { await check(id, 'complete'); calls.push({ kind: 'complete' }); own().profile.onboarding_completed_at = '2026-10-26T00:00:00Z'; persist() },
  }
}
export const createAccountProfileService = createProfileService
export function createInterestsService(_client: unknown, id: string) {
  return {
    async load() { await check(id, 'interests-load'); return structuredClone(own().interests) },
    async save(ids: string[], revision: number) { await check(id, 'interests-save'); if (revision !== own().interests.revision) throw Error('revision_changed')
      calls.push({ kind: 'interests-save' }); own().interests = { ...own().interests, ids, revision: revision + 1 }; persist(); return structuredClone(own().interests) },
  }
}
export function createPreferenceConsentService(_client: unknown,id: string) {
 return {
  async load() { await check(id,'consent-load');return {active:own().sensitiveConsent,revision:own().consentRevision,notice_digest:'a'.repeat(64),action:own().consentRevision===0?null:own().sensitiveConsent?'grant':'withdraw',recorded_at:own().consentRevision===0?null:'2026-11-11T12:00:00Z'} },
  async choose(status: {revision:number},action:string,_request:string,confirm:boolean) {await check(id,'consent-choice');if(!confirm||status.revision!==own().consentRevision)throw Error('consent_conflict');own().sensitiveConsent=action==='grant';own().consentRevision++;if(action==='withdraw')own().preferences=null;calls.push({kind:'preference-consent-'+action});persist();if(failures.delete('consent-lost-ack'))throw Error('uncertain')},
 }
}
export function createPreferencesService(_client: unknown, id: string) {
  return {
    async load() { await check(id, 'preferences-load'); return own().sensitiveConsent ? structuredClone(own().preferences) : null },
    async save(value: unknown) { await check(id, 'preferences-save'); if(!own().sensitiveConsent)throw Error('consent_required'); calls.push({ kind: 'preferences-save' }); own().preferences = structuredClone(value); persist(); return structuredClone(value) },
  }
}
export function createPhotoService(_client: unknown, id: string) {
  return {
    async inspectUpload() { await check(id, 'gallery-inspect'); return uploadRecovery },
    async resumeUpload(file: File | undefined, _signal: AbortSignal, progress?: (p: { stage: string; confirmed: number; total: number }) => void) {
      await check(id, 'gallery-resume'); if (uploadRecovery?.needsFile && !file) throw Error('same_file_required')
      progress?.({ stage: 'uploading', confirmed: file?.size ?? 1, total: file?.size ?? 1 }); uploadRecovery = null; calls.push({ kind: 'gallery-resume' })
    },
    async cancelUpload() { await check(id, 'gallery-cancel'); uploadRecovery = null; calls.push({ kind: 'gallery-cancel' }) },
    async gallery() {
      await check(id, 'gallery-load')
      const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6xQAAAAASUVORK5CYII='), c => c.charCodeAt(0))
      return { status: structuredClone(own().gallery), blobs: own().gallery.photos.map((p: { slot: number }) => ({ slot: p.slot, blob: new Blob([png], { type: 'image/png' }) })) }
    },
    async change(operation: { action: string; slot: number; order: number[]; revision: number }) {
      await check(id, 'gallery-change'); const gallery = own().gallery
      if (operation.revision !== gallery.revision) throw Error('revision_changed')
      calls.push({ kind: 'gallery-change', action: operation.action })
      if (operation.action === 'add') gallery.photos.push({ slot: operation.slot, position: gallery.photos.length + 1, primary: false })
      if (operation.action === 'remove') gallery.photos = gallery.photos.filter((p: { slot: number }) => p.slot !== operation.slot)
      if (operation.action === 'primary') gallery.photos.forEach((p: { slot: number; primary: boolean }) => { p.primary = p.slot === operation.slot })
      if (operation.action === 'reorder') gallery.photos.sort((a: { slot: number }, b: { slot: number }) => operation.order.indexOf(a.slot) - operation.order.indexOf(b.slot))
      if (gallery.photos.length && !gallery.photos.some((p: { primary: boolean }) => p.primary)) gallery.photos[0].primary = true
      gallery.photos.forEach((p: { position: number }, i: number) => { p.position = i + 1 }); gallery.revision++; persist()
    },
  }
}
export function createDisclosureEnrollmentService(_client: unknown, id: string) {
  return {
    async load() { await check(id, 'disclosure-load'); return {
      notice_version: DISCLOSURE_NOTICE_VERSION, notice: DISCLOSURE_NOTICE,
      preview: { interests: own().interests.ids, first_name: own().profile.first_name, bio: own().profile.bio, age: 30 },
      eligible: true, token: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', expires_at: '2026-10-26T23:59:59Z',
      enrollment: { active: false, revision: 0, notice_version: DISCLOSURE_NOTICE_VERSION, accepted_at: null, revoked_at: null },
    } },
    async enroll() { throw Error('No enrollment action in this preview') }, async withdraw() { throw Error('No withdrawal action in this preview') },
  }
}
