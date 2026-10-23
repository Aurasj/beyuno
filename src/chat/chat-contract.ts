import { readInterestIds } from '../profile/interests'
import type { InterestId } from '../profile/interests'
import type { PeerPhotoTransport } from './peer-photo-service'
import type { RelationshipTransport } from './relationship-service'
export const MESSAGE_LIMIT = 4000
export const PAGE_SIZE = 30
export const WINDOW_LIMIT = 300
export type ChatStatus = 'loading' | 'active' | 'none' | 'scheduled' | 'expired' | 'unavailable' | 'session' | 'error'
export interface Message { id: string; body: string; created_at: string; sender: 'self' | 'other' }
export interface MessagePage { messages: Message[]; next_cursor: string | null }
export interface Conversation { conversation_id: string; kind: 'temporary' | 'connection'; expires_at: string | null }
export interface Receipt { id: string; created_at: string; sender: 'self' }
export interface RevealProgress {
 policy_version: 'persisted-valid-message-v1'; authorized: true;
 qualifying_messages: { total: number; self: number; other: number };
 unlocked_level: number;
 next_level: { level: number; total_remaining: number; self_remaining: number; other_remaining: number } | null;
 milestones: { level: number; total_required: number; each_required: number; unlocked: boolean }[];
}
export type ProgressStatus = 'idle' | 'loading' | 'ready' | 'unavailable'
export interface PeerDisclosure {
 policy_version: 'automatic-profile-disclosure-v1'; authorized: true; disclosure_enabled: true;
 unlocked_level: number; fields: { interests?: InterestId[]; first_name?: string; age?: number; bio?: string }; photo_access: false;
}
export type DisclosureStatus = ProgressStatus | 'undisclosed'
export interface ChatTransport {
 view?: (tab: string, active: boolean) => Promise<void>
 watch?: (changed: (reconnected?: boolean) => void) => () => void
 newer?: (cursor: string, limit: number, signal: AbortSignal) => Promise<MessagePage>
 photos?: PeerPhotoTransport
 relationship?: RelationshipTransport
 summary: (signal: AbortSignal) => Promise<Conversation>
 list: (cursor: string | null, limit: number, signal: AbortSignal) => Promise<MessagePage>
 send: (body: string, nonce: string, signal: AbortSignal) => Promise<Receipt>
 progress: (signal: AbortSignal) => Promise<RevealProgress>
 disclosure: (signal: AbortSignal) => Promise<PeerDisclosure>
}
export class ChatError extends Error {
 readonly kind: 'network' | 'unavailable' | 'session' | 'invalid' | 'scheduled' | 'expired'
 constructor(kind: ChatError['kind']) { super(kind); this.kind = kind }
}
export const isUuid = (value: unknown): value is string => typeof value === 'string' && /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(value)
const isInstant = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value))
function object(value: unknown): Record<string, unknown> {
 if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ChatError('network')
 return value as Record<string, unknown>
}
// Project only the approved RPC fields. Never retain a raw peer profile payload.
export function readPeerDisclosure(value: unknown): PeerDisclosure {
 const row = object(value)
 if (row.authorized !== true || row.disclosure_enabled !== true) throw new ChatError('unavailable')
 if (row.policy_version !== 'automatic-profile-disclosure-v1' || !Number.isInteger(row.unlocked_level) ||
  Number(row.unlocked_level) < 0 || Number(row.unlocked_level) > 4 || row.photo_access !== false) throw new ChatError('network')
 const source = object(row.fields), level = Number(row.unlocked_level), fields: PeerDisclosure['fields'] = {}
 if (source.interests !== undefined) {
  if (level < 1) throw new ChatError('network')
  try { fields.interests = readInterestIds(source.interests) } catch { throw new ChatError('network') }
 }
 if (source.first_name !== undefined) {
  if (level < 2 || typeof source.first_name !== 'string' || !source.first_name.trim() || Array.from(source.first_name).length > 50) throw new ChatError('network')
  fields.first_name = source.first_name
 }
 if (source.age !== undefined) {
  if (level < 2 || !Number.isSafeInteger(source.age) || Number(source.age) < 18) throw new ChatError('network')
  fields.age = Number(source.age)
 }
 if (source.bio !== undefined) {
  if (level < 3 || typeof source.bio !== 'string' || !source.bio.trim() || Array.from(source.bio).length > 500) throw new ChatError('network')
  fields.bio = source.bio
 }
 return { policy_version: 'automatic-profile-disclosure-v1', authorized: true, disclosure_enabled: true, unlocked_level: level, fields, photo_access: false }
}
// Validate the versioned server contract and project only anonymous progress.
// Consistency checks reject malformed data; only the server grants unlocks.
export function readRevealProgress(value: unknown): RevealProgress {
 const row = object(value)
 const integer = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) >= 0
 if (row.authorized !== true) throw new ChatError('unavailable')
 const counts = object(row.qualifying_messages)
 if (row.policy_version !== 'persisted-valid-message-v1' || !integer(counts.total) || !integer(counts.self) || !integer(counts.other) ||
  counts.total !== counts.self + counts.other || !integer(row.unlocked_level) || row.unlocked_level > 4 || !Array.isArray(row.milestones) || row.milestones.length !== 4) throw new ChatError('network')
 const total = counts.total, self = counts.self, other = counts.other
 const milestones = row.milestones.map((value, index) => {
  const m = object(value), level = index + 1
  if (m.level !== level || m.total_required !== level * 5 || m.each_required !== level * 2 ||
   m.unlocked !== (total >= level * 5 && self >= level * 2 && other >= level * 2)) throw new ChatError('network')
  return { level, total_required: level * 5, each_required: level * 2, unlocked: m.unlocked as boolean }
 })
 if (row.unlocked_level !== milestones.filter(m => m.unlocked).length) throw new ChatError('network')
 let next: RevealProgress['next_level'] = null
 if (row.unlocked_level === 4) { if (row.next_level !== null) throw new ChatError('network') }
 else {
  const n = object(row.next_level), level = row.unlocked_level + 1
  if (n.level !== level || n.total_remaining !== Math.max(0, level * 5 - total) || n.self_remaining !== Math.max(0, level * 2 - self) || n.other_remaining !== Math.max(0, level * 2 - other)) throw new ChatError('network')
  next = { level, total_remaining: n.total_remaining as number, self_remaining: n.self_remaining as number, other_remaining: n.other_remaining as number }
 }
 return { policy_version: 'persisted-valid-message-v1', authorized: true, qualifying_messages: { total, self, other }, unlocked_level: row.unlocked_level, milestones, next_level: next }
}
export function readConversation(value: unknown, expectedId: string): Conversation {
 const row = object(value)
 if (row.conversation_id !== expectedId || !['temporary','connection'].includes(String(row.kind)) ||
  (row.kind === 'temporary' ? !isInstant(row.expires_at) : row.expires_at !== null)) throw new ChatError('unavailable')
 return { conversation_id: expectedId, kind: row.kind as Conversation['kind'], expires_at: row.expires_at as string | null }
}
export function readReceipt(value: unknown): Receipt {
 const row = object(value)
 if (!isUuid(row.id) || !isInstant(row.created_at) || row.sender !== 'self') throw new ChatError('network')
 return { id: row.id, created_at: row.created_at, sender: 'self' }
}
export function readPage(value: unknown, limit: number, direction: 'older' | 'newer' = 'older'): MessagePage {
 const row = object(value)
 if (!Array.isArray(row.messages) || row.messages.length > limit || !(row.next_cursor === null || isUuid(row.next_cursor))) throw new ChatError('network')
 const messages = row.messages.map(item => {
  const m = object(item)
  if (!isUuid(m.id) || !isInstant(m.created_at) || typeof m.body !== 'string' || !['self','other'].includes(String(m.sender))) throw new ChatError('network')
  return { id: m.id, body: m.body, created_at: m.created_at, sender: m.sender as Message['sender'] }
 })
 if (new Set(messages.map(m => m.id)).size !== messages.length || (row.next_cursor !== null && row.next_cursor !== (direction === 'older' ? messages[0]?.id : messages.at(-1)?.id))) throw new ChatError('network')
 return { messages, next_cursor: row.next_cursor as string | null }
}
export function messageValidation(body: string): string | null {
 if (Array.from(body).length > MESSAGE_LIMIT || new TextEncoder().encode(body).length > 16000) return 'Keep your message within 4,000 characters.'
 // Intentional: mirror PostgreSQL's explicit whitespace/control contract.
 // oxlint-disable-next-line no-control-regex
 if (!body || /^[\u0009-\u000d\u0020\u0085\u00a0\u1680\u2000-\u200f\u2028\u2029\u202f\u205f\u2060\u3000\ufeff]*$/u.test(body)) return 'Write a message first.'
 // oxlint-disable-next-line no-control-regex
 if (/[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(body)) return 'Please remove unsupported control characters.'
 return null
}
export function shouldSendOnEnter(event: { key: string; shiftKey: boolean; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean; isComposing?: boolean; keyCode?: number }): boolean {
 return event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey && !event.isComposing && event.keyCode !== 229
}
// Never sort by timestamps: same-millisecond messages have server-defined order.
export function mergeLatest(history: Message[], latest: Message[]): Message[] {
 if (!latest.length) return []
 const overlap = history.findIndex(old => latest.some(m => m.id === old.id))
 const ids = new Set(latest.map(m => m.id))
 return [...(overlap < 0 ? [] : history.slice(0, overlap).filter(m => !ids.has(m.id))), ...latest].slice(-WINDOW_LIMIT)
}
export function countdown(deadline: string | null, now: number): string {
 if (!deadline) return 'Permanent connection'
 const seconds = Math.max(0, Math.ceil((Date.parse(deadline) - now) / 1000))
 if (!seconds) return 'Checking availability'
 return `${Math.floor(seconds / 3600)}h ${Math.floor(seconds % 3600 / 60)}m remaining`
}
