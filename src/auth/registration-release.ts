// Public deployment material only. This is a UI release gate, never Auth,
// invitation, age, matching or database authorization.
export const registrationOrigin = 'https://beyuno.example.invalid'
export const registrationProject = 'https://exampleprojectrefabc.supabase.co'
export interface LegalDocument { version: string; sha256: string; text: string }
export interface RegistrationRelease { schema_version: 1; enabled: true; origin: string; supabase_url: string; terms: LegalDocument; privacy: LegalDocument; translations?: {ro:{terms:LegalDocument;privacy:LegalDocument}} }
export interface RegistrationContext { origin: string; supabaseUrl: string | undefined; production: boolean }
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const keys = (v: Record<string, unknown>, names: string) => Object.keys(v).sort().join(',') === names
export function hostedRegistrationContext(c: RegistrationContext): boolean {
  return c.production === true && c.origin === registrationOrigin && c.supabaseUrl === registrationProject
}
async function document(value: unknown): Promise<LegalDocument> {
  if (!object(value) || !keys(value, 'sha256,text,version') || typeof value.version !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/.test(value.version) || /^(?:dev|draft|local)(?:[._-]|$)/i.test(value.version) ||
    typeof value.text !== 'string' || value.text.trim().length < 100 || value.text.length > 40000 || value.text.includes('\0') ||
    typeof value.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.sha256)) throw Error('REGISTRATION_DOCUMENT_REJECTED')
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value.text))
  if (Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('') !== value.sha256) throw Error('REGISTRATION_DOCUMENT_REJECTED')
  return Object.freeze({ version: value.version, sha256: value.sha256, text: value.text })
}
export async function validateRegistrationRelease(value: unknown): Promise<RegistrationRelease | null> {
  if (!object(value) || value.schema_version !== 1) throw Error('REGISTRATION_RELEASE_REJECTED')
  if (value.enabled === false && keys(value, 'enabled,schema_version')) return null
  if (!(keys(value, 'enabled,origin,privacy,schema_version,supabase_url,terms') || keys(value,'enabled,origin,privacy,schema_version,supabase_url,terms,translations')) || value.enabled !== true ||
    value.origin !== registrationOrigin || value.supabase_url !== registrationProject) throw Error('REGISTRATION_RELEASE_REJECTED')
  let translations: RegistrationRelease['translations']
  if (value.translations!==undefined) {
    if (!object(value.translations)||!keys(value.translations,'ro')||!object(value.translations.ro)||!keys(value.translations.ro,'privacy,terms')) throw Error('REGISTRATION_TRANSLATION_REJECTED')
    translations=Object.freeze({ro:Object.freeze({terms:await document(value.translations.ro.terms),privacy:await document(value.translations.ro.privacy)})})
  }
  return Object.freeze({ schema_version: 1, enabled: true, origin: registrationOrigin, supabase_url: registrationProject,
    terms: await document(value.terms), privacy: await document(value.privacy),...(translations?{translations}:{}) })
}
export function sameRegistrationRelease(a: RegistrationRelease, b: RegistrationRelease): boolean {
  return a.terms.version === b.terms.version && a.terms.sha256 === b.terms.sha256 &&
    a.privacy.version === b.privacy.version && a.privacy.sha256 === b.privacy.sha256 &&
    a.translations?.ro.terms.version===b.translations?.ro.terms.version && a.translations?.ro.terms.sha256===b.translations?.ro.terms.sha256 &&
    a.translations?.ro.privacy.version===b.translations?.ro.privacy.version && a.translations?.ro.privacy.sha256===b.translations?.ro.privacy.sha256
}
export async function loadRegistrationRelease(context: RegistrationContext, { signal, request = fetch, timeoutMs = 5000 }:
  { signal?: AbortSignal; request?: typeof fetch; timeoutMs?: number } = {}): Promise<RegistrationRelease | null> {
  if (!hostedRegistrationContext(context) || signal?.aborted) return null
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 5000) throw Error('REGISTRATION_TIMEOUT_REJECTED')
  const controller = new AbortController(), cancel = () => controller.abort()
  signal?.addEventListener('abort', cancel, { once: true })
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => { timer = setTimeout(() => { cancel(); reject(Error('REGISTRATION_RELEASE_UNAVAILABLE')) }, timeoutMs) })
  const read = async () => {
    const response = await request(registrationOrigin + '/registration-release.json', { cache: 'no-store', credentials: 'omit', redirect: 'error', signal: controller.signal })
    if (controller.signal.aborted || response.status !== 200 || response.headers.get('content-type')?.split(';')[0] !== 'application/json') {
      await response.body?.cancel().catch(() => {}); throw Error('REGISTRATION_RELEASE_UNAVAILABLE')
    }
    const reader = response.body?.getReader()
    if (!reader) throw Error('REGISTRATION_RELEASE_UNAVAILABLE')
    const parts: Uint8Array[] = []; let size = 0
    const abortRead = () => { void reader.cancel().catch(() => {}) }
    controller.signal.addEventListener('abort', abortRead, { once: true })
    try {
      while (true) { const { done, value } = await reader.read(); if (done) break
        size += value.byteLength; if (size > 262144 || controller.signal.aborted) throw Error('REGISTRATION_RELEASE_UNAVAILABLE'); parts.push(value)
      }
      if (controller.signal.aborted) throw Error('REGISTRATION_RELEASE_UNAVAILABLE')
      const bytes = new Uint8Array(size); let at = 0
      for (const part of parts) { bytes.set(part, at); at += part.byteLength }
      const result = await validateRegistrationRelease(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)))
      if (controller.signal.aborted) throw Error('REGISTRATION_RELEASE_UNAVAILABLE')
      return result
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); controller.signal.removeEventListener('abort', abortRead) }
  }
  try { return await Promise.race([read(), deadline]) }
  catch { throw Error('REGISTRATION_RELEASE_UNAVAILABLE') }
  finally { clearTimeout(timer); signal?.removeEventListener('abort', cancel) }
}
