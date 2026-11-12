import type { SupabaseClient } from '@supabase/supabase-js'
export type UploadProgress = { stage: 'preparing' | 'reserving' | 'uploading' | 'processing'; confirmed: number; total: number }
export type UploadRecovery = { id: string; slot: number; state: string; cleanup: string; needsFile: boolean }
type Spec = { id: string; revision: number; action: 'add' | 'replace'; slot: number; total: number; hash: string; hashes: string[] }
type Record = { session: string; spec: Spec }
type State = { upload: string; state: string; cleanup: string; expires_at: number; received: boolean[]; physical_erasure_verified: false; result?: unknown }
const chunkSize = 2_500_000, uuid = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v)
const digest = async (v: Uint8Array<ArrayBuffer>) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', v))].map(b => b.toString(16).padStart(2, '0')).join('')
const unavailable = () => Error('Upload not confirmed. Keep this request and check its status before trying again.')
async function interruptible<T>(work: () => Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw unavailable()
  let stop = () => {}
  const cancelled = new Promise<never>((_resolve, reject) => { stop = () => reject(unavailable()); signal.addEventListener('abort', stop, { once: true }) })
  try { return await Promise.race([work(), cancelled]) } finally { signal.removeEventListener('abort', stop) }
}
export function createEncryptedUpload(client: SupabaseClient, user: string, request = fetch, storage: Storage = sessionStorage) {
  const key = `beyuno.photo-ingress.${user}`
  function read(): Record | null {
    const raw = storage.getItem(key); if (!raw) return null
    const r = JSON.parse(raw) as Record, s = r?.spec
    if (!uuid(r?.session) || !s || !uuid(s.id) || !Number.isSafeInteger(s.revision) || s.revision < 0 || !['add', 'replace'].includes(s.action) || ![1, 2, 3].includes(s.slot) ||
      !Number.isInteger(s.total) || s.total < 1 || s.total > 5_000_000 || !/^[a-f0-9]{64}$/.test(s.hash) || !Array.isArray(s.hashes) || s.hashes.length !== Math.ceil(s.total / chunkSize) || s.hashes.some(h => !/^[a-f0-9]{64}$/.test(h))) throw unavailable()
    return r
  }
  async function session(signal: AbortSignal, expected?: string) {
    if (signal.aborted) throw unavailable()
    const { data, error } = await interruptible(() => client.auth.getSession(), signal), s = data.session
    if (error || !s || s.user.id !== user || signal.aborted) throw unavailable()
    const { data: verified, error: denied } = await interruptible(() => client.auth.getUser(s.access_token), signal)
    let claims: { sub?: string; session_id?: string }
    try { claims = JSON.parse(atob(s.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as typeof claims } catch { throw unavailable() }
    if (denied || verified.user?.id !== user || claims.sub !== user || !uuid(claims.session_id) || (expected && claims.session_id !== expected) || signal.aborted) throw unavailable()
    return { token: s.access_token, id: claims.session_id }
  }
  function state(value: unknown, r: Record): State {
    const v = value as State
    if (!v || v.upload !== r.spec.id || !['uploading', 'processing', 'committed', 'cancelled', 'failed', 'uncertain', 'expired'].includes(v.state) ||
      !['not_required', 'pending', 'acknowledged_absent', 'uncertain'].includes(v.cleanup) || v.physical_erasure_verified !== false || !Number.isSafeInteger(v.expires_at) ||
      !Array.isArray(v.received) || v.received.length !== r.spec.hashes.length || v.received.some(x => typeof x !== 'boolean')) throw unavailable()
    return v
  }
  async function call(r: Record, path: string, signal: AbortSignal, options: RequestInit = {}) {
    const a = await session(signal, r.session)
    const response = await request(`/api/private-photo/ingress/${path}`, { ...options, signal, cache: 'no-store', credentials: 'omit', redirect: 'error',
      headers: { ...options.headers, Authorization: `Bearer ${a.token}` } })
    if (!response.ok || signal.aborted) throw unavailable()
    const value: unknown = await response.json(); await session(signal, r.session)
    return state(value, r)
  }
  function settle(r: Record, s: State) {
    if (s.cleanup === 'acknowledged_absent' && ['committed', 'cancelled', 'failed', 'expired'].includes(s.state)) {
      // Never remove a successor's record or reinterpret an uncertain gallery write.
      if (read()?.spec.id === r.spec.id) storage.removeItem(key)
    }
  }
  async function drive(r: Record, signal: AbortSignal, file?: File, progress?: (p: UploadProgress) => void) {
    let bytes: Uint8Array<ArrayBuffer> | undefined
    const update = (stage: UploadProgress['stage'], confirmed = 0) => progress?.({ stage, confirmed, total: r.spec.total })
    try {
      if (file) {
        update('preparing'); bytes = new Uint8Array(await file.arrayBuffer())
        if (bytes.length !== r.spec.total || await digest(bytes) !== r.spec.hash) throw Error('Choose the same original photo to resume this upload.')
      }
      update('reserving')
      let s = await call(r, 'reserve', signal, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(r.spec) })
      if (s.state === 'uploading') {
        for (let i = 0; i < s.received.length; i++) {
          if (!s.received[i]) {
            if (!bytes) throw Error('Choose the same original photo to resume, or cancel this upload.')
            s = await call(r, `${r.spec.id}/chunks/${i}`, signal, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(bytes.slice(i * chunkSize, (i + 1) * chunkSize)) })
            if (!s.received[i]) throw unavailable()
          }
          update('uploading', s.received.reduce((n, yes, index) => n + (yes ? Math.min(chunkSize, r.spec.total - index * chunkSize) : 0), 0))
        }
      }
      if (!['uploading', 'committed'].includes(s.state)) { settle(r, s); throw unavailable() }
      update('processing', r.spec.total)
      s = await call(r, `${r.spec.id}/complete`, signal, { method: 'POST' })
      if (s.state !== 'committed' || !s.result) throw unavailable()
      settle(r, s); return s.result
    } finally { bytes?.fill(0) }
  }
  return {
    async upload(spec: Omit<Spec, 'total' | 'hash' | 'hashes'>, file: File, signal: AbortSignal, progress?: (p: UploadProgress) => void) {
      if (!file.size || file.size > 5_000_000) throw Error('Choose an image up to 5 MB.')
      if (!uuid(spec.id) || !Number.isSafeInteger(spec.revision) || spec.revision < 0 || ![1, 2, 3].includes(spec.slot) || !['add', 'replace'].includes(spec.action)) throw unavailable()
      const a = await session(signal)
      let prior = read()
      // A newly verified Auth session has no retry authority over the old one.
      // Forget only local retry metadata; SQL retains/fences all old uploads/debt.
      if (prior && prior.session !== a.id) { storage.removeItem(key); prior = null }
      if (prior) {
        if (prior.session !== a.id || prior.spec.id !== spec.id || prior.spec.revision !== spec.revision || prior.spec.slot !== spec.slot || prior.spec.action !== spec.action) throw unavailable()
        return drive(prior, signal, file, progress)
      }
      progress?.({ stage: 'preparing', confirmed: 0, total: file.size })
      const bytes = new Uint8Array(await file.arrayBuffer())
      let r: Record
      try {
        r = { session: a.id, spec: { ...spec, total: bytes.length, hash: await digest(bytes), hashes: [] } }
        for (let i = 0; i < bytes.length; i += chunkSize) r.spec.hashes.push(await digest(bytes.slice(i, i + chunkSize)))
      } finally { bytes.fill(0) }
      await session(signal, a.id)
      // Metadata only: never persist original bytes, bearer tokens or Storage keys.
      storage.setItem(key, JSON.stringify(r))
      if (storage.getItem(key) !== JSON.stringify(r)) throw unavailable()
      return drive(r, signal, file, progress)
    },
    async inspect(signal: AbortSignal): Promise<UploadRecovery | null> {
      const r = read(); if (!r) return null
      const a = await session(signal)
      if (a.id !== r.session) { storage.removeItem(key); return null }
      let s: State
      try { s = await call(r, r.spec.id, signal) } catch {
        await session(signal, r.session)
        return { id: r.spec.id, slot: r.spec.slot, state: 'unknown', cleanup: 'uncertain', needsFile: true }
      }
      settle(r, s)
      if (!read()) return null
      return { id: r.spec.id, slot: r.spec.slot, state: s.state, cleanup: s.cleanup, needsFile: s.state === 'uploading' && s.received.some(x => !x) }
    },
    async resume(file: File | undefined, signal: AbortSignal, progress?: (p: UploadProgress) => void) {
      const r = read(); if (!r) throw unavailable()
      return drive(r, signal, file, progress)
    },
    async cancel(signal: AbortSignal) {
      const r = read(); if (!r) return
      const s = await call(r, r.spec.id, signal, { method: 'DELETE' }); settle(r, s)
      if (read()) throw Error('Upload cleanup or its outcome remains unconfirmed. Keep this request for review.')
    },
  }
}
