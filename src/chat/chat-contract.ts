export const MESSAGE_LIMIT = 4000
export const PAGE_SIZE = 30
export const WINDOW_LIMIT = 300
export type ChatStatus = 'loading' | 'active' | 'none' | 'scheduled' | 'expired' | 'unavailable' | 'session' | 'error'
export interface Message { id: string; body: string; created_at: string; sender: 'self' | 'other' }
export interface MessagePage { messages: Message[]; next_cursor: string | null }
export interface Conversation { conversation_id: string; kind: 'temporary' | 'connection'; expires_at: string | null }
export interface Receipt { id: string; created_at: string; sender: 'self' }
export interface ChatTransport {
 summary: (signal: AbortSignal) => Promise<Conversation>
 list: (cursor: string | null, limit: number, signal: AbortSignal) => Promise<MessagePage>
 send: (body: string, nonce: string, signal: AbortSignal) => Promise<Receipt>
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
export function readPage(value: unknown, limit: number): MessagePage {
 const row = object(value)
 if (!Array.isArray(row.messages) || row.messages.length > limit || !(row.next_cursor === null || isUuid(row.next_cursor))) throw new ChatError('network')
 const messages = row.messages.map(item => {
  const m = object(item)
  if (!isUuid(m.id) || !isInstant(m.created_at) || typeof m.body !== 'string' || !['self','other'].includes(String(m.sender))) throw new ChatError('network')
  return { id: m.id, body: m.body, created_at: m.created_at, sender: m.sender as Message['sender'] }
 })
 if (new Set(messages.map(m => m.id)).size !== messages.length || (row.next_cursor !== null && row.next_cursor !== messages[0]?.id)) throw new ChatError('network')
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
