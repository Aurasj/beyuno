import { ChatError } from './chat-contract'
import type { Decision, RelationshipIntent, RelationshipTransport } from './relationship-service'
export function createRelationshipController(transport: RelationshipTransport, closed: (kind?: 'session' | 'unavailable') => void, nonce = () => crypto.randomUUID(), timeout = 15000) {
 let state: { value: Decision | null; busy: boolean; error: boolean; retry: RelationshipIntent | null } = { value: null, busy: false, error: false, retry: null }
 const listeners = new Set<() => void>()
 let alive = true, generation = 0, request: AbortController | null = null
 const emit = (patch: Partial<typeof state>) => { if (alive) { state = { ...state, ...patch }; listeners.forEach(f => f()) } }
 async function run(intent?: RelationshipIntent) {
  if (!alive || state.busy) return
  const g = ++generation, abort = new AbortController(); request?.abort(); request = abort
  emit({ busy: true, value: null, error: false, ...(intent ? { retry: intent } : {}) })
  let cancel: () => void = () => {}
  const canceled = new Promise<never>((_r, reject) => { cancel = () => reject(new ChatError('network')); abort.signal.addEventListener('abort', cancel, { once: true }) })
  const timer = setTimeout(() => abort.abort(), timeout), valid = () => alive && generation === g
  try {
   if (intent) {
    await Promise.race([transport.act(intent, abort.signal), canceled])
    if (!valid() || abort.signal.aborted) return
    emit({ retry: null })
    if (intent.action === 'end') { closed(); return }
   }
   const value = await Promise.race([transport.state(abort.signal), canceled])
   if (valid() && !abort.signal.aborted) emit({ value })
  } catch (error) {
   if (!valid()) return
   emit({ value: null, error: true })
   // Ending might have committed even when the acknowledgment was lost. Hide
   // messages and private media immediately; a reopen reauthorizes from scratch.
   if (intent?.action === 'end' || error instanceof ChatError && ['session','unavailable','expired'].includes(error.kind)) closed(error instanceof ChatError && error.kind === 'session' ? 'session' : 'unavailable')
  } finally { clearTimeout(timer); abort.signal.removeEventListener('abort', cancel); if (valid()) emit({ busy: false }) }
 }
 return {
  getSnapshot: () => state, subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } },
  refresh() { return run() },
  choose(action: RelationshipIntent['action']) {
   if (!state.value || state.retry || state.busy || (action === 'end') !== (state.value.kind === 'connection')) return Promise.resolve()
   return run({ action, revision: state.value.revision, id: nonce() })
  },
  retry() { return state.retry ? run(state.retry) : run() },
  reload() { if (state.busy) return Promise.resolve(); emit({ retry: null }); return run() },
  connect() { alive = true },
  dispose() { alive = false; generation++; request?.abort(); state = { value: null, busy: false, error: false, retry: null }; listeners.clear() },
 }
}
