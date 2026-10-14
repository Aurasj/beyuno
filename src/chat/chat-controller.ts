import { ChatError, mergeLatest, messageValidation, PAGE_SIZE, WINDOW_LIMIT } from './chat-contract'
import type { ChatStatus, ChatTransport, Conversation, Message } from './chat-contract'
export interface ChatState {
 status: ChatStatus; conversation: Conversation | null; messages: Message[]; older: string | null;
 busy: 'load' | 'older' | 'send' | null; draft: string; notice: string | null;
 retry: { body: string; nonce: string } | null; retryBlocked: boolean; deadlinePending: boolean;
 revision: number; change: 'replace' | 'prepend' | 'append' | 'sent'
}
export function createChatController(transport: ChatTransport | null, nonce = () => crypto.randomUUID(), timeoutMs = 15000) {
 let state: ChatState = { status: transport ? 'loading' : 'none', conversation: null, messages: [], older: null, busy: null,
  draft: '', notice: null, retry: null, retryBlocked: false, deadlinePending: false, revision: 0, change: 'replace' }
 const initial = state
 const listeners = new Set<() => void>()
 let alive = true, epoch = 0, abort: AbortController | null = null
 const emit = (patch: Partial<ChatState>) => { if (!alive) return; state = { ...state, ...patch }; listeners.forEach(fn => fn()) }
 function fail(error: unknown) {
  const kind = error instanceof ChatError ? error.kind : 'network'
  if (['unavailable','session','scheduled','expired'].includes(kind)) {
   emit({ status: kind as ChatStatus, messages: [], conversation: null, older: null, draft: '', retry: null, retryBlocked: false, notice: null, deadlinePending: false })
  } else if (kind === 'invalid') {
   emit({ status: state.status === 'loading' ? 'error' : state.status, notice: state.retry ? 'This send could not be confirmed. Reopen the conversation before sending a new message.' : 'We couldn’t load this message page. Refresh the conversation and try again.', retryBlocked: !!state.retry })
  } else emit({ status: state.status === 'loading' ? 'error' : state.status, notice: state.retry ? 'Sending could not be confirmed. Retry this same message.' : 'We couldn’t refresh the conversation. Check your connection and try again.' })
 }
 async function run(busy: NonNullable<ChatState['busy']>, work: (signal: AbortSignal) => Promise<void>) {
  if (!alive || !transport || state.busy) return
  const current = ++epoch; const request = new AbortController(); abort = request; const signal = request.signal
  emit({ busy, notice: null })
  let rejectAbort: () => void = () => {}
  const aborted = new Promise<never>((_resolve,reject) => { rejectAbort = () => reject(new DOMException('Aborted','AbortError')); signal.addEventListener('abort',rejectAbort,{once:true}) })
  const timer = setTimeout(() => request.abort(), Math.min(15000,Math.max(1,timeoutMs)))
  try { await Promise.race([work(signal),aborted]) } catch (error) { if (alive && current === epoch) fail(error) }
  finally { clearTimeout(timer); signal.removeEventListener('abort',rejectAbort); if (alive && current === epoch) emit({ busy: null }) }
 }
 async function refresh(deadline = false) {
  if (['unavailable','session','expired','scheduled','none'].includes(state.status)) return
  if (deadline) emit({ deadlinePending: true })
  await run('load', async signal => {
   const conversation = await transport!.summary(signal)
   if (signal.aborted || !alive) return
   const page = await transport!.list(null, PAGE_SIZE, signal)
   if (signal.aborted || !alive) return
   const preserve = state.messages.length < WINDOW_LIMIT && page.messages.some(m => state.messages.some(old => old.id === m.id))
   const messages = preserve ? mergeLatest(state.messages, page.messages) : page.messages
   emit({ status: 'active', conversation, messages, older: preserve && messages.length > page.messages.length ? state.older : page.next_cursor,
    revision: state.revision + 1, change: state.messages.at(-1)?.id !== messages.at(-1)?.id ? 'append' : 'replace',
    deadlinePending: deadline && conversation.kind === 'temporary' })
  })
 }
 async function loadOlder() {
  if (state.status !== 'active' || !state.older || state.messages.length >= WINDOW_LIMIT || state.deadlinePending) return
  await run('older', async signal => {
   const conversation = await transport!.summary(signal)
   if (signal.aborted || !alive) return
   const page = await transport!.list(state.messages[0]?.id ?? null, Math.min(PAGE_SIZE, WINDOW_LIMIT - state.messages.length), signal)
   if (signal.aborted || !alive) return
   const ids = new Set(state.messages.map(m => m.id))
   emit({ conversation, messages: [...page.messages.filter(m => !ids.has(m.id)), ...state.messages], older: page.next_cursor, revision: state.revision + 1, change: 'prepend' })
  })
 }
 async function send() {
  if (state.status !== 'active' || state.busy || state.deadlinePending || state.retryBlocked) return
  const body = state.retry?.body ?? state.draft
  const validation = messageValidation(body)
  if (validation) { emit({ notice: validation }); return }
  const intent = state.retry ?? { body, nonce: nonce() }
  emit({ retry: intent })
  await run('send', async signal => {
   await transport!.send(intent.body, intent.nonce, signal)
   if (signal.aborted || !alive) return
   emit({ draft: '', retry: null, notice: 'Message sent.' })
   // Render canonical server rows only, never a speculative delivered bubble.
   const conversation = await transport!.summary(signal)
   if (signal.aborted || !alive) return
   const page = await transport!.list(null, PAGE_SIZE, signal)
   if (signal.aborted || !alive) return
   const messages = mergeLatest(state.messages, page.messages)
   emit({ conversation, messages, older: messages.length > page.messages.length ? state.older : page.next_cursor, revision: state.revision + 1, change: 'sent' })
  })
 }
 return {
  subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } }, getSnapshot: () => state,
  refresh, loadOlder, send,
  connect() { if (!alive) { alive = true; emit({ ...initial }); } },
  setDraft(draft: string) { if (!state.busy && !state.retry && state.status === 'active' && !state.deadlinePending) emit({ draft, notice: null }) },
  dispose() { alive = false; epoch++; abort?.abort(); listeners.clear(); state = { ...state, draft: '', retry: null, messages: [], conversation: null } },
 }
}
