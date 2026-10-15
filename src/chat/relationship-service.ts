import type { SupabaseClient } from '@supabase/supabase-js'
import { ChatError, isUuid } from './chat-contract'
export type Decision = { kind: 'temporary' | 'connection'; choice: 'keep' | 'let_go' | null; revision: number }
export type RelationshipIntent = { action: 'keep' | 'let_go' | 'end'; revision: number; id: string }
export interface RelationshipTransport {
 state(signal: AbortSignal): Promise<Decision>
 act(intent: RelationshipIntent, signal: AbortSignal): Promise<void>
}
export function readDecision(value: unknown): Decision {
 const v = value as Decision | null
 if (!v || !['temporary','connection'].includes(v.kind) || ![null,'keep','let_go'].includes(v.choice) || !Number.isSafeInteger(v.revision) || v.revision < 0 ||
  (v.kind === 'connection' && (v.choice !== null || v.revision !== 0)) || (v.kind === 'temporary' && ((v.revision === 0) !== (v.choice === null)))) throw new ChatError('network')
 return { kind: v.kind, choice: v.choice, revision: v.revision }
}
export function readConnections(value: unknown) {
 const v = value as { conversations: { conversation_id: string }[]; next_cursor: string | null } | null
 if (!v || !Array.isArray(v.conversations) || v.conversations.length > 20 || (v.next_cursor !== null && !isUuid(v.next_cursor))) throw new ChatError('network')
 const conversations = v.conversations.map(c => { if (!c || !isUuid(c.conversation_id)) throw new ChatError('network'); return { conversation_id: c.conversation_id } })
 if (new Set(conversations.map(c => c.conversation_id)).size !== conversations.length || (v.next_cursor !== null && v.next_cursor !== conversations.at(-1)?.conversation_id)) throw new ChatError('network')
 return { conversations, next_cursor: v.next_cursor }
}
export function createRelationshipService(client: SupabaseClient, userId: string) {
 async function rpc(name: string, args: Record<string, unknown>, signal: AbortSignal) {
  async function verify() {
   if (signal.aborted) throw new ChatError('network')
   const { data, error } = await client.auth.getUser()
   if (signal.aborted) throw new ChatError('network')
   if (error) throw new ChatError(error.status === 401 || error.status === 403 ? 'session' : 'network')
   if (data.user?.id !== userId) throw new ChatError('session')
  }
  await verify()
  const { data, error } = await client.rpc(name, args).abortSignal(signal)
  if (signal.aborted) throw new ChatError('network')
  if (error) throw new ChatError(error.code === '42501' ? 'unavailable' : error.code?.startsWith('PGRST30') ? 'session' : 'network')
  await verify(); return data
 }
 return {
  conversation(cid: string): RelationshipTransport {
   return {
    async state(signal) { if (!isUuid(cid)) throw new ChatError('unavailable'); return readDecision(await rpc('get_conversation_decision', { p_conversation: cid }, signal)) },
    async act(intent, signal) {
     if (!isUuid(cid)) throw new ChatError('unavailable')
     await rpc(intent.action === 'end' ? 'end_conversation_connection' : 'set_conversation_decision', { p_conversation: cid, p_request_id: intent.id,
      ...(intent.action === 'end' ? { p_confirm: true } : { p_choice: intent.action, p_expected_revision: intent.revision }) }, signal)
    },
   }
  },
  async list(cursor: string | null, signal: AbortSignal) { return readConnections(await rpc('list_my_connections', { p_cursor: cursor, p_limit: 20 }, signal)) },
 }
}
