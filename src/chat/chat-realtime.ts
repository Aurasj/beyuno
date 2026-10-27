import type { SupabaseClient } from '@supabase/supabase-js'
import { isUuid } from './chat-contract'

// The SDK reuses channels by topic. Serialize teardown across transport/token
// replacements on the same client; this holds no message or credential state.
const removals = new WeakMap<SupabaseClient, Map<string, Promise<unknown>>>()

// Payloads are deliberately ignored. Only existing RPCs can supply message data.
export function watchChat(client: SupabaseClient, userId: string, cid: string, changed: (reconnected?: boolean) => void): () => void {
 const request = new AbortController()
 let channel: ReturnType<SupabaseClient['channel']> | null = null
 let starting = false, topic = ''
 function leave() {
  if (!channel) return
  const old = channel, key = topic; channel = null
  let pending = removals.get(client)
  if (!pending) { pending = new Map(); removals.set(client, pending) }
  const removal = Promise.resolve().then(() => client.removeChannel(old)).catch(() => {})
  pending.set(key, removal)
  void removal.then(() => {
   if (pending.get(key) === removal) pending.delete(key)
   if (!pending.size) removals.delete(client)
  })
 }
 const relevant = () => !request.signal.aborted
 async function join() {
  if (!relevant() || channel || starting) return
  starting = true
  try {
   if (!isUuid(cid) || !isUuid(userId)) return
   const first = await client.auth.getUser()
   if (!relevant() || first.error || first.data.user?.id !== userId) return
   const { data, error } = await client.auth.getSession()
   if (!relevant() || error || !data.session || data.session.user.id !== userId) return
   // The local JWT is used ONLY to select our session topic. Realtime validates
   // its signature/expiry and the SQL policy independently verifies its claims.
   const claims = JSON.parse(atob(data.session.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { session_id?: unknown; sub?: unknown }
   if (claims.sub !== userId || !isUuid(claims.session_id)) return
   const last = await client.auth.getUser()
   if (!relevant() || last.error || last.data.user?.id !== userId) return
   topic = `beyuno:chat:${cid}:${userId}:${claims.session_id}`
   await removals.get(client)?.get(topic)
   if (!relevant()) return
   channel = client.channel(topic, { config: { private: true, presence: { enabled: false } } })
   channel.on('broadcast', { event: 'changed' }, () => { if (relevant()) changed() })
    .subscribe(status => {
     // Covers fetch/join race and every successful rejoin. Error recovery remains
     // SDK-managed; controller reconciliation works even if Broadcast is absent.
     if (relevant() && status === 'SUBSCRIBED') changed(true)
    })
  } catch { leave() /* No raw errors/tokens; authorized reconciliation is fallback. */ }
  finally { starting = false }
 }
 const wake = () => {
  if (typeof document === 'undefined' || document.visibilityState === 'visible') void join()
 }
 if (typeof window !== 'undefined') { window.addEventListener('online', wake); window.addEventListener('focus', wake) }
 if (typeof document !== 'undefined') document.addEventListener('visibilitychange', wake)
 void join()
 return () => {
  request.abort()
  if (typeof window !== 'undefined') { window.removeEventListener('online', wake); window.removeEventListener('focus', wake) }
  if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', wake)
  leave()
 }
}

// One scheduler, one controller/store. Injectable browser/clock boundary keeps
// focused tests offline. Presence/typing, replay and client broadcasts are unused.
type UpdatesController = Pick<ReturnType<typeof import('./chat-controller').createChatController>, 'subscribe' | 'getSnapshot' | 'getSynchronization' | 'reconcile'>
export interface ChatUpdatesEnvironment {
 now: () => number
 available: () => boolean
 later: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
 cancel: (timer: ReturnType<typeof setTimeout>) => void
 wake: (fn: () => void) => () => void
}
const browserEnvironment: ChatUpdatesEnvironment = {
 now: () => performance.now(),
 available: () => document.visibilityState === 'visible' && navigator.onLine,
 later: (fn, ms) => setTimeout(fn, ms), cancel: timer => clearTimeout(timer),
 wake(fn) {
  window.addEventListener('focus', fn); window.addEventListener('online', fn)
  window.addEventListener('offline', fn); document.addEventListener('visibilitychange', fn)
  return () => {
   window.removeEventListener('focus', fn); window.removeEventListener('online', fn)
   window.removeEventListener('offline', fn); document.removeEventListener('visibilitychange', fn)
  }
 },
}
export function startChatUpdates(controller: UpdatesController, watch: (changed: (reconnected?: boolean) => void) => () => void, env = browserEnvironment): () => void {
 let stopped = false, running = false, pending = false, failures = 0, retryAfter = 0, watching = false
 let due = env.now() + 30000, revision = controller.getSynchronization()
 let timer: ReturnType<typeof setTimeout> | undefined, unwatch: (() => void) | undefined
 const closed = () => ['none','session','unavailable','expired','scheduled'].includes(controller.getSnapshot().status)
 function arm() {
  if (timer !== undefined) env.cancel(timer)
  timer = undefined
  if (!stopped && !closed() && env.available() && !running) timer = env.later(() => { timer = undefined; void kick() }, Math.max(0, Math.max(due, retryAfter) - env.now()))
 }
 async function kick(recovery = false) {
  if (stopped || closed() || !env.available()) return
  if (running) { pending = true; return }
  if (!recovery && env.now() < retryAfter) { arm(); return }
  running = true
  if (timer !== undefined) env.cancel(timer)
  timer = undefined
  const ok = await controller.reconcile()
  if (stopped) return
  running = false
  due = env.now() + (ok ? 30000 : [30000,60000,120000][Math.min(failures++,2)])
  if (ok) { failures = 0; retryAfter = 0 } else retryAfter = due
  const again = pending && ok; pending = false
  if (again) void kick(); else arm()
 }
 function observe() {
  if (stopped) return
  if (closed()) { unwatch?.(); unwatch = undefined; arm(); return }
  if (!unwatch && !watching && controller.getSnapshot().status === 'active') {
   watching = true
   unwatch = watch(recovery => { void kick(recovery) })
   watching = false
  }
  const current = controller.getSynchronization()
  if (current !== revision) { revision = current; failures = 0; retryAfter = 0; due = env.now() + 30000 }
  arm()
 }
 const unsubscribe = controller.subscribe(observe)
 const unwake = env.wake(() => { arm(); if (env.available()) void kick(true) })
 observe()
 return () => {
  stopped = true
  if (timer !== undefined) env.cancel(timer)
  unwatch?.(); unsubscribe(); unwake()
 }
}
