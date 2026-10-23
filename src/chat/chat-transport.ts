import { notificationService } from '../notifications/notification-service'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ChatError, isUuid, readConversation, readPage, readReceipt, readRevealProgress, readPeerDisclosure } from './chat-contract'
import type { ChatTransport } from './chat-contract'
import { watchChat } from './chat-realtime'
import { createPeerPhotoTransport } from './peer-photo-service'
import { createRelationshipService } from './relationship-service'

export function createChatTransport(client: SupabaseClient, userId: string, conversationId: string): ChatTransport {
 const cid = conversationId.toLowerCase()
 async function verify(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
  const { data: { user }, error } = await client.auth.getUser()
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
  if (error) throw new ChatError(error.status === 401 || error.status === 403 ? 'session' : 'network')
  if (!user || user.id !== userId) throw new ChatError('session')
 }
 async function rpc(name: string, args: Record<string, unknown>, signal: AbortSignal) {
  if (!isUuid(cid)) throw new ChatError('unavailable')
  await verify(signal)
  const { data, error } = await client.rpc(name, args).abortSignal(signal)
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
  if (error) {
   if (error.code === '42501') throw new ChatError('unavailable')
   if (error.code === 'PGRST301' || error.code === 'PGRST302' || error.code === 'PGRST303') throw new ChatError('session')
   if (error.code === '22023') throw new ChatError('invalid')
   throw new ChatError('network')
  }
  await verify(signal)
  return data
 }
 return {
  view: (tab,active) => notificationService(client,userId).view(cid,tab,active),
  watch: changed => watchChat(client, userId, cid, changed),
  async newer(cursor, limit, signal) { return readPage(await rpc('list_messages', { p_conversation: cid, p_cursor: cursor, p_limit: limit, p_direction: 'newer' }, signal), limit, 'newer') },
  photos: createPeerPhotoTransport(client, userId, cid),
  relationship: createRelationshipService(client, userId).conversation(cid),
  async summary(signal) { return readConversation(await rpc('get_conversation_summary', { p_conversation: cid }, signal), cid) },
  async list(cursor, limit, signal) { return readPage(await rpc('list_messages', { p_conversation: cid, p_cursor: cursor, p_limit: limit, p_direction: 'older' }, signal), limit) },
  async send(body, nonce, signal) { return readReceipt(await rpc('send_message', { p_conversation: cid, p_body: body, p_request_id: nonce }, signal)) },
  async progress(signal) { return readRevealProgress(await rpc('get_conversation_reveal_progress', { p_conversation: cid }, signal)) },
  async disclosure(signal) { return readPeerDisclosure(await rpc('get_conversation_disclosure', { p_conversation: cid }, signal)) },
 }
}
