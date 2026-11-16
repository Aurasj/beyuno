import type { SupabaseClient } from '@supabase/supabase-js'
import { createEncryptedUpload } from './photo-ingress-client'
import type { UploadProgress, UploadRecovery } from './photo-ingress-client'
export type PhotoStatus = { revision: number; has_photo: boolean; cleanup_pending: boolean }
export type PhotoRequest = { id: string; revision: number; file: File | null }
export type GalleryPhoto = { slot: number; position: number; primary: boolean }
export type GalleryStatus = { revision: number; photos: GalleryPhoto[]; cleanup_pending: boolean }
export type GalleryRequest = { id: string; revision: number; action: 'add' | 'replace' | 'remove' | 'primary' | 'reorder'; slot?: number; order?: number[]; file?: File }
export type PhotoService = {
  load(signal: AbortSignal): Promise<{ status: PhotoStatus; blob: Blob | null }>
  save(request: PhotoRequest, signal: AbortSignal): Promise<void>
  gallery(signal: AbortSignal): Promise<{ status: GalleryStatus; blobs: { slot: number; blob: Blob }[] }>
  change(request: GalleryRequest, signal: AbortSignal, progress?: (p: UploadProgress) => void): Promise<void>
  inspectUpload?(signal: AbortSignal): Promise<UploadRecovery | null>
  resumeUpload?(file: File | undefined, signal: AbortSignal, progress?: (p: UploadProgress) => void): Promise<void>
  cancelUpload?(signal: AbortSignal): Promise<void>
}
export function readGallery(value: unknown): GalleryStatus {
  const v = value as Partial<GalleryStatus> | null
  if (!v || !Number.isSafeInteger(v.revision) || v.revision! < 0 || typeof v.cleanup_pending !== 'boolean' || !Array.isArray(v.photos) || v.photos.length > 3) throw Error('Photo unavailable.')
  const photos = v.photos.map((p, i) => {
    if (!p || !Number.isInteger(p.slot) || p.slot < 1 || p.slot > 3 || p.position !== i + 1 || typeof p.primary !== 'boolean') throw Error('Photo unavailable.')
    return { slot: p.slot, position: p.position, primary: p.primary }
  })
  if (new Set(photos.map(p => p.slot)).size !== photos.length || photos.filter(p => p.primary).length !== (photos.length ? 1 : 0)) throw Error('Photo unavailable.')
  return { revision: v.revision!, photos, cleanup_pending: v.cleanup_pending }
}
async function abortable<T>(work: () => Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw Error('Photo unavailable.')
  let stop: () => void = () => {}
  const canceled = new Promise<never>((_resolve, reject) => { stop = () => reject(Error('Photo unavailable.')); signal.addEventListener('abort', stop, { once: true }) })
  try { return await Promise.race([work(), canceled]) } finally { signal.removeEventListener('abort', stop) }
}
async function isDisabledResponse(response: Response): Promise<boolean> {
  if (response.status !== 503 || response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') return false
  const reader = response.clone().body?.getReader()
  if (!reader) return false
  const parts: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > 512) { await reader.cancel(); return false }
      parts.push(value)
    }
    const body = JSON.parse(new TextDecoder().decode(concatBytes(parts))) as { code?: unknown }
    return body.code === 'PHOTO_EDGE_DISABLED'
  } catch { return false }
}
function concatBytes(parts: Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((total, part) => total + part.byteLength, 0))
  let offset = 0
  for (const part of parts) { result.set(part, offset); offset += part.byteLength }
  return result
}
function readStatus(value: unknown): PhotoStatus {
  const v = value as Partial<PhotoStatus> | null
  if (!v || !Number.isSafeInteger(v.revision) || v.revision! < 0 || typeof v.has_photo !== 'boolean' || typeof v.cleanup_pending !== 'boolean') throw Error('Photo unavailable.')
  return { revision: v.revision!, has_photo: v.has_photo, cleanup_pending: v.cleanup_pending }
}
export function createPhotoService(client: SupabaseClient, userId: string, request = fetch,
  options: { encrypted?: boolean; storage?: Storage } = {}): PhotoService {
  // Production never sends a 5 MB original through the buffered single-body route.
  // Server-side activation remains separately gated and disabled by default.
  const encrypted = options.encrypted ?? import.meta.env?.PROD === true
  const upload = encrypted ? createEncryptedUpload(client, userId, request, options.storage) : null
  async function verified(signal: AbortSignal) {
    const { data, error } = await abortable(() => client.auth.getUser(), signal)
    if (error || data.user?.id !== userId) throw Error('Photo unavailable.')
  }
  async function call(path: 'status' | 'self' | 'gallery', signal: AbortSignal, options: RequestInit = {}) {
    await verified(signal)
    const { data, error } = await abortable(() => client.auth.getSession(), signal)
    if (error || data.session?.user.id !== userId || signal.aborted) throw Error('Photo unavailable.')
    const response = await request(`/api/private-photo/${path}`, { ...options, signal, cache: 'no-store', credentials: 'omit', redirect: 'error', headers: { ...options.headers, Authorization: `Bearer ${data.session.access_token}` } })
    if (!response.ok || signal.aborted) {
      if (!signal.aborted && await isDisabledResponse(response)) throw Error('PHOTO_FEATURE_UNAVAILABLE')
      throw Error('Photo unavailable.')
    }
    await verified(signal)
    return response
  }
  return {
    ...(upload ? { inspectUpload: upload.inspect, cancelUpload: upload.cancel,
      async resumeUpload(file: File | undefined, signal: AbortSignal, progress?: (p: UploadProgress) => void) { readGallery(await upload.resume(file, signal, progress)) } } : {}),
    async gallery(signal) {
      const status = readGallery(await (await call('gallery', signal)).json())
      const blobs: { slot: number; blob: Blob }[] = []
      for (const photo of status.photos) {
        const response = await call('self', signal, { headers: { 'X-Photo-Slot': String(photo.slot) } })
        if (response.headers.get('content-type') !== 'image/jpeg') throw Error('Photo unavailable.')
        const blob = await response.blob()
        if (!blob.size || blob.size > 5_000_000) throw Error('Photo unavailable.')
        blobs.push({ slot: photo.slot, blob })
      }
      const current = readGallery(await (await call('gallery', signal)).json())
      if (JSON.stringify(current) !== JSON.stringify(status) || signal.aborted) throw Error('Photo unavailable.')
      await verified(signal)
      return { status, blobs }
    },
    async change(operation, signal, progress) {
      const file = operation.file
      if (file && (!file.size || file.size > 5_000_000)) throw Error('Choose an image up to 5 MB.')
      const binary = operation.action === 'add' || operation.action === 'replace'
      if (binary && !file) throw Error('Choose an image.')
      if (binary && upload) {
        readGallery(await upload.upload({ id: operation.id, revision: operation.revision, action: operation.action as 'add' | 'replace', slot: operation.slot! }, file!, signal, progress))
        return
      }
      const metadata = operation.action === 'primary' || operation.action === 'reorder'
      const details = operation.action === 'reorder' ? { order: operation.order } : { slot: operation.slot }
      const response = await call('self', signal, {
        method: binary ? operation.action === 'add' ? 'POST' : 'PUT' : metadata ? 'PATCH' : 'DELETE',
        headers: {
          'Content-Type': metadata ? 'application/json' : 'application/octet-stream',
          'Idempotency-Key': operation.id, 'If-Match': String(operation.revision),
          ...(metadata ? {} : { 'X-Photo-Slot': String(operation.slot) }),
        },
        body: binary ? file : metadata ? JSON.stringify({ action: operation.action, ...details }) : null,
      })
      readGallery(await response.json())
    },
    async load(signal) {
      const status = readStatus(await (await call('status', signal)).json())
      let blob: Blob | null = null
      if (status.has_photo) {
        const response = await call('self', signal)
        if (response.headers.get('content-type') !== 'image/jpeg') throw Error('Photo unavailable.')
        blob = await response.blob()
        if (blob.size < 1 || blob.size > 5_000_000) throw Error('Photo unavailable.')
      }
      await verified(signal)
      if (signal.aborted) throw Error('Photo unavailable.')
      return { status, blob }
    },
    async save(operation, signal) {
      if (encrypted && operation.file) throw Error('Use a gallery slot to upload a private photo.')
      if (operation.file && (operation.file.size < 1 || operation.file.size > 5_000_000)) throw Error('Choose an image up to 5 MB.')
      const response = await call('self', signal, {
        method: operation.file ? 'PUT' : 'DELETE',
        headers: { 'Content-Type': 'application/octet-stream', 'Idempotency-Key': operation.id, 'If-Match': String(operation.revision) },
        body: operation.file,
      })
      readStatus(await response.json())
    },
  }
}
