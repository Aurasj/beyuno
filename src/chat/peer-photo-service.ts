import type { SupabaseClient } from '@supabase/supabase-js'
import { isUuid } from './chat-contract'
export interface PhotoApproval { eligible: boolean; approved: boolean; access: boolean; revision: number; version: string }
export interface PhotoChoice { approve: boolean; revision: number; id: string; version: string }
export interface PeerPhotoTransport {
 state(signal: AbortSignal): Promise<PhotoApproval>
 choose(choice: PhotoChoice, signal: AbortSignal): Promise<void>
 gallery(signal: AbortSignal): Promise<{ primary: boolean; blob: Blob }[]>
}
export function readPhotoApproval(value: unknown): PhotoApproval {
 const v = value as PhotoApproval | null
 if (!v || typeof v.eligible !== 'boolean' || typeof v.approved !== 'boolean' || typeof v.access !== 'boolean' ||
  !Number.isSafeInteger(v.revision) || v.revision < 0 || typeof v.version !== 'string' || !/^[a-f0-9]{64}$/.test(v.version) || (v.approved && !v.eligible) || (v.access && !v.approved)) throw Error('Photos unavailable.')
 return { eligible: v.eligible, approved: v.approved, access: v.access, revision: v.revision, version: v.version }
}
export function readPeerGallery(value: unknown) {
 const v = value as { version: string; photos: { handle: string; position: number; primary: boolean }[] } | null
 if (!v || !/^[a-f0-9]{64}$/.test(v.version) || !Array.isArray(v.photos) || v.photos.length > 3) throw Error('Photos unavailable.')
 const photos = v.photos.map((p, i) => {
  if (!p || !isUuid(p.handle) || p.position !== i + 1 || typeof p.primary !== 'boolean') throw Error('Photos unavailable.')
  return { handle: p.handle, position: p.position, primary: p.primary }
 })
 if (new Set(photos.map(p => p.handle)).size !== photos.length || photos.filter(p => p.primary).length !== (photos.length ? 1 : 0)) throw Error('Photos unavailable.')
 return { version: v.version, photos }
}
export function createPeerPhotoTransport(client: SupabaseClient, userId: string, cid: string, request = fetch): PeerPhotoTransport {
 async function verify(signal: AbortSignal) {
  if (signal.aborted || !isUuid(cid)) throw Error('Photos unavailable.')
  const { data, error } = await client.auth.getUser()
  if (signal.aborted || error || data.user?.id !== userId) throw Error('Photos unavailable.')
 }
 async function rpc(name: string, args: Record<string, unknown>, signal: AbortSignal) {
  await verify(signal)
  const { data, error } = await client.rpc(name, args).abortSignal(signal)
  if (error || signal.aborted) throw Error('Photos unavailable.')
  await verify(signal); return data
 }
 async function call(path: 'peer-gallery' | 'peer', signal: AbortSignal, handle?: string) {
  await verify(signal)
  const { data, error } = await client.auth.getSession()
  if (error || signal.aborted || data.session?.user.id !== userId) throw Error('Photos unavailable.')
  const response = await request(`/api/private-photo/${path}`, { signal, cache: 'no-store', credentials: 'omit', redirect: 'error',
   headers: { Authorization: `Bearer ${data.session.access_token}`, 'X-Conversation': cid, ...(handle ? { 'X-Photo-Handle': handle } : {}) } })
  if (!response.ok || signal.aborted) throw Error('Photos unavailable.')
  await verify(signal); return response
 }
 return {
  async state(signal) { return readPhotoApproval(await rpc('get_conversation_photo_approval', { p_conversation: cid }, signal)) },
  async choose(choice, signal) {
   await rpc('set_conversation_photo_approval', { p_conversation: cid, p_approve: choice.approve, p_expected_revision: choice.revision, p_request_id: choice.id, p_version: choice.version }, signal)
   // A durable receipt is an acknowledgment, never present authorization.
  },
  async gallery(signal) {
   const g = readPeerGallery(await (await call('peer-gallery', signal)).json()), blobs = []
   for (const p of g.photos) {
    const response = await call('peer', signal, p.handle)
    if (response.headers.get('content-type') !== 'image/jpeg') throw Error('Photos unavailable.')
    const blob = await response.blob()
    if (!blob.size || blob.size > 5_000_000 || signal.aborted) throw Error('Photos unavailable.')
    blobs.push({ primary: p.primary, blob })
   }
   const current = readPeerGallery(await (await call('peer-gallery', signal)).json())
   if (JSON.stringify(g) !== JSON.stringify(current) || signal.aborted) throw Error('Photos unavailable.')
   return blobs
  },
 }
}
