import { ChatError, mergeLatest, messageValidation, PAGE_SIZE, WINDOW_LIMIT } from './chat-contract'
import type { ChatStatus, ChatTransport, Conversation, Message, RevealProgress, ProgressStatus, PeerDisclosure, DisclosureStatus } from './chat-contract'
export interface ChatState {
 status: ChatStatus; conversation: Conversation | null; messages: Message[]; older: string | null;
 busy: 'load' | 'older' | 'send' | 'sync' | null; draft: string; notice: string | null;
 retry: { body: string; nonce: string } | null; retryBlocked: boolean; deadlinePending: boolean;
 revision: number; change: 'replace' | 'prepend' | 'append' | 'sent'
 progress: RevealProgress | null; progressStatus: ProgressStatus;
 disclosure: PeerDisclosure | null; disclosureStatus: DisclosureStatus;
}
export function createChatController(transport: ChatTransport | null, nonce = () => crypto.randomUUID(), timeoutMs = 15000) {
 let state: ChatState = { status: transport ? 'loading' : 'none', conversation: null, messages: [], older: null, busy: null,
  draft: '', notice: null, retry: null, retryBlocked: false, deadlinePending: false, revision: 0, change: 'replace', progress: null, progressStatus: 'idle', disclosure: null, disclosureStatus: 'idle' }
 const initial = state
 const listeners = new Set<() => void>()
 let alive = true, epoch = 0, abort: AbortController | null = null
 let synchronization = 0, syncing = false
 let syncWaiters: Array<(ok: boolean) => void> = []
 const terminal = () => ['unavailable','session','expired','scheduled','none'].includes(state.status)
 function cancelSync() { const pending = syncWaiters; syncWaiters = []; pending.forEach(done => done(false)) }
 let progressEpoch = 0, progressAbort: AbortController | null = null
 let disclosureEpoch = 0, disclosureAbort: AbortController | null = null
 const emit = (patch: Partial<ChatState>) => { if (!alive) return; state = { ...state, ...patch }; listeners.forEach(fn => fn()) }
 function clearProgress(progressStatus: ProgressStatus = 'idle') {
  progressEpoch++; progressAbort?.abort(); progressAbort = null; emit({ progress: null, progressStatus })
  clearDisclosure(progressStatus)
 }
 function clearDisclosure(disclosureStatus: DisclosureStatus = 'idle') {
  disclosureEpoch++; disclosureAbort?.abort(); disclosureAbort = null; emit({ disclosure: null, disclosureStatus })
 }
 async function refreshDisclosure() {
  if (!alive || !transport || state.status !== 'active' || state.deadlinePending || !state.conversation) return
  clearDisclosure('loading')
  const current = disclosureEpoch, cid = state.conversation.conversation_id, request = new AbortController()
  disclosureAbort = request
  let rejectAbort: () => void = () => {}
  const aborted = new Promise<never>((_resolve, reject) => { rejectAbort = () => reject(new DOMException('Aborted', 'AbortError')); request.signal.addEventListener('abort', rejectAbort, { once: true }) })
  const timer = setTimeout(() => request.abort(), Math.min(15000, Math.max(1, timeoutMs)))
  const relevant = () => alive && current === disclosureEpoch && state.status === 'active' && state.conversation?.conversation_id === cid && !state.deadlinePending
  try {
   const disclosure = await Promise.race([transport.disclosure(request.signal), aborted])
   if (!request.signal.aborted && relevant()) emit({ disclosure, disclosureStatus: 'ready' })
  } catch (error) {
   if (!relevant()) return
   emit({ disclosure: null, disclosureStatus: error instanceof ChatError && error.kind === 'unavailable' ? 'undisclosed' : 'unavailable' })
   if (error instanceof ChatError && ['session', 'expired', 'scheduled'].includes(error.kind)) fail(error)
   else if (error instanceof ChatError && error.kind === 'unavailable') {
    // Enrollment and relationship denials intentionally share 42501. Never
    // infer which member opted out. Recheck access ONCE, without a refresh loop.
    try {
     const summary = await Promise.race([transport.summary(request.signal), aborted])
     if (relevant() && !request.signal.aborted && summary.conversation_id !== cid) fail(new ChatError('unavailable'))
    } catch (accessError) {
     if (relevant() && accessError instanceof ChatError && ['session', 'unavailable', 'expired', 'scheduled'].includes(accessError.kind)) fail(accessError)
    }
   }
  } finally {
   clearTimeout(timer); request.signal.removeEventListener('abort', rejectAbort)
   if (current === disclosureEpoch) disclosureAbort = null
  }
 }
 async function refreshProgress() {
  // Both read the backend independently; progress never grants personal fields.
  await Promise.all([fetchProgress(), refreshDisclosure()])
 }
 async function fetchProgress() {
  if (!alive || !transport || state.status !== 'active' || state.deadlinePending || !state.conversation) return
  clearProgress('loading')
  const current = progressEpoch, cid = state.conversation.conversation_id, request = new AbortController()
  progressAbort = request
  let rejectAbort: () => void = () => {}
  const aborted = new Promise<never>((_resolve, reject) => { rejectAbort = () => reject(new DOMException('Aborted', 'AbortError')); request.signal.addEventListener('abort', rejectAbort, { once: true }) })
  const timer = setTimeout(() => request.abort(), Math.min(15000, Math.max(1, timeoutMs)))
  const relevant = () => alive && current === progressEpoch && state.status === 'active' && state.conversation?.conversation_id === cid && !state.deadlinePending
  try {
   const progress = await Promise.race([transport.progress(request.signal), aborted])
   if (!request.signal.aborted && relevant()) emit({ progress, progressStatus: 'ready' })
  } catch (error) {
   if (!relevant()) return
   if (error instanceof ChatError && ['unavailable', 'session', 'expired', 'scheduled'].includes(error.kind)) fail(error)
   else emit({ progress: null, progressStatus: 'unavailable' })
  } finally {
   clearTimeout(timer); request.signal.removeEventListener('abort', rejectAbort)
   if (current === progressEpoch) progressAbort = null
  }
 }
 function fail(error: unknown) {
  const kind = error instanceof ChatError ? error.kind : 'network'
  if (['unavailable','session','scheduled','expired'].includes(kind)) {
   epoch++; abort?.abort()
   cancelSync()
   clearProgress()
   emit({ status: kind as ChatStatus, messages: [], conversation: null, older: null, draft: '', retry: null, retryBlocked: false, notice: null, deadlinePending: false, busy: null })
  } else if (kind === 'invalid') {
   clearProgress('unavailable')
   emit({ status: state.status === 'loading' ? 'error' : state.status, notice: state.retry ? 'This send could not be confirmed. Reopen the conversation before sending a new message.' : 'We couldn’t load this message page. Refresh the conversation and try again.', retryBlocked: !!state.retry })
  } else { clearProgress('unavailable'); emit({ status: state.status === 'loading' ? 'error' : state.status, notice: state.retry ? 'Sending could not be confirmed. Retry this same message.' : 'We couldn’t refresh the conversation. Check your connection and try again.' }) }
 }
 async function run(busy: NonNullable<ChatState['busy']>, work: (signal: AbortSignal) => Promise<void>) {
  if (!alive || !transport || state.busy) return
  if (busy !== 'older') clearProgress('loading')
  const current = ++epoch; const request = new AbortController(); abort = request; const signal = request.signal
  emit({ busy, notice: null })
  let rejectAbort: () => void = () => {}
  const aborted = new Promise<never>((_resolve,reject) => { rejectAbort = () => reject(new DOMException('Aborted','AbortError')); signal.addEventListener('abort',rejectAbort,{once:true}) })
  const timer = setTimeout(() => request.abort(), Math.min(15000,Math.max(1,timeoutMs)))
  try { await Promise.race([work(signal),aborted]) } catch (error) { if (alive && current === epoch) fail(error) }
  finally { clearTimeout(timer); signal.removeEventListener('abort',rejectAbort); if (alive && current === epoch) { emit({ busy: null }); void flushSync() } }
 }
 // At most WINDOW_LIMIT new rows per operation. If more remain, queue another
 // bounded operation. Advance using opaque server cursors, never timestamps.
 async function canonical(signal: AbortSignal, change: ChatState['change']): Promise<boolean> {
  if (!transport!.newer || !state.messages.length) {
   const page = await transport!.list(null, PAGE_SIZE, signal)
   if (signal.aborted || !alive) return false
   const preserve = state.messages.length < WINDOW_LIMIT && page.messages.some(m => state.messages.some(old => old.id === m.id))
   const messages = preserve ? mergeLatest(state.messages, page.messages) : page.messages
   synchronization++
   emit({ messages, older: preserve && messages.length > page.messages.length ? state.older : page.next_cursor,
    revision: state.revision + 1, change })
   return true
  }
  for (let pages = 0; pages < WINDOW_LIMIT / PAGE_SIZE; pages++) {
   const cursor = state.messages.at(-1)!.id
   const page = await transport!.newer(cursor, PAGE_SIZE, signal)
   if (signal.aborted || !alive) return false
   if (page.next_cursor !== null && (!page.messages.length || page.messages.at(-1)!.id === cursor)) throw new ChatError('network')
   const ids = new Set(state.messages.map(m => m.id))
   if (page.messages.some(m => ids.has(m.id))) throw new ChatError('network')
   const combined = [...state.messages, ...page.messages]
   const messages = combined.slice(-WINDOW_LIMIT)
   if (page.next_cursor === null) synchronization++
   emit({ messages, older: combined.length > WINDOW_LIMIT ? messages[0].id : state.older,
    revision: state.revision + 1, change })
   if (page.next_cursor === null) return true
  }
  return false
 }
 function reconcile(): Promise<boolean> {
  if (!alive || !transport || terminal()) return Promise.resolve(false)
  return new Promise(resolve => { syncWaiters.push(resolve); void flushSync() })
 }
 async function flushSync() {
  if (!alive || !transport || syncing || state.busy || !syncWaiters.length) return
  if (terminal()) { cancelSync(); return }
  syncing = true
  const pending = syncWaiters; syncWaiters = []
  let complete = false, partial = false
  await run('sync', async signal => {
   const conversation = await transport.summary(signal)
   if (signal.aborted || !alive) return
   emit({ status: 'active', conversation, deadlinePending: state.deadlinePending && conversation.kind === 'temporary' })
   complete = await canonical(signal, 'append')
   if (signal.aborted || !alive) return
   partial = !complete
   if (complete) void refreshProgress()
  })
  syncing = false
  if (partial && alive && !terminal()) {
   // Keep callers pending until the complete gap is repaired. Yield between
   // batches so history/send actions can run; no second message store.
   syncWaiters.unshift(...pending)
   await new Promise<void>(resolve => setTimeout(resolve, 0))
  } else pending.forEach(done => done(complete && alive && !terminal()))
  void flushSync()
 }
 async function refresh(deadline = false) {
  if (['unavailable','session','expired','scheduled','none'].includes(state.status)) return
  if (deadline) emit({ deadlinePending: true })
  await run('load', async signal => {
   const conversation = await transport!.summary(signal)
   if (signal.aborted || !alive) return
   emit({ status: 'active', conversation, deadlinePending: deadline && conversation.kind === 'temporary' })
   if (transport!.newer && state.messages.length < WINDOW_LIMIT) {
    const complete = await canonical(signal, 'append')
    if (!complete && !signal.aborted && alive) void reconcile()
   } else {
    const page = await transport!.list(null, PAGE_SIZE, signal)
    if (signal.aborted || !alive) return
    const preserve = state.messages.length < WINDOW_LIMIT && page.messages.some(m => state.messages.some(old => old.id === m.id))
    const messages = preserve ? mergeLatest(state.messages, page.messages) : page.messages
    synchronization++
    emit({ messages, older: preserve && messages.length > page.messages.length ? state.older : page.next_cursor,
     revision: state.revision + 1, change: state.messages.at(-1)?.id !== messages.at(-1)?.id ? 'append' : 'replace' })
   }
   void refreshProgress()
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
   void refreshProgress()
   // Render canonical server rows only, never a speculative delivered bubble.
   const conversation = await transport!.summary(signal)
   if (signal.aborted || !alive) return
   if (transport!.newer) {
    emit({ conversation })
    const complete = await canonical(signal, 'sent')
    if (!complete && !signal.aborted && alive) void reconcile()
   } else {
    const page = await transport!.list(null, PAGE_SIZE, signal)
    if (signal.aborted || !alive) return
    const messages = mergeLatest(state.messages, page.messages)
    synchronization++
    emit({ conversation, messages, older: messages.length > page.messages.length ? state.older : page.next_cursor, revision: state.revision + 1, change: 'sent' })
   }
  })
 }
 return {
  subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } }, getSnapshot: () => state,
  refresh, loadOlder, send, refreshProgress, refreshDisclosure, reconcile,
  getSynchronization: () => synchronization,
  close(kind: 'session' | 'unavailable' = 'unavailable') { fail(new ChatError(kind)) },
  connect() { if (!alive) { alive = true; emit({ ...initial }); } },
  setDraft(draft: string) { if ((!state.busy || state.busy === 'sync') && !state.retry && state.status === 'active' && !state.deadlinePending) emit({ draft, notice: null }) },
  dispose() { alive = false; cancelSync(); epoch++; progressEpoch++; disclosureEpoch++; abort?.abort(); progressAbort?.abort(); disclosureAbort?.abort(); listeners.clear(); state = { ...state, draft: '', retry: null, messages: [], conversation: null, progress: null, progressStatus: 'idle', disclosure: null, disclosureStatus: 'idle' } },
 }
}
