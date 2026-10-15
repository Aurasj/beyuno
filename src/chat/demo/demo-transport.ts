// DEV import only. In-memory mocked transport: no Supabase or fixture credentials.
import { ChatError, PAGE_SIZE, readRevealProgress, readPeerDisclosure } from '../chat-contract'
import type { ChatTransport, Conversation, Message, Receipt } from '../chat-contract'
export type DemoMode = 'active' | 'empty' | 'scheduled' | 'expired' | 'unavailable' | 'permanent' | 'ended' | 'loading' | 'network'
export type DemoChoice = 'none' | 'keep' | 'let_go'
export type DemoPhotos = 'none' | 'self' | 'both'
export const progressExamples = {
 'level-0': { label: 'Level 0 · 1 + 1', counts: [1, 1] },
 'level-1': { label: 'Level 1 · 3 + 2', counts: [3, 2] },
 'level-2': { label: 'Level 2 · 6 + 4', counts: [6, 4] },
 'level-3': { label: 'Level 3 · 9 + 6', counts: [9, 6] },
 'level-4': { label: 'Level 4 · 12 + 8', counts: [12, 8] },
 unequal: { label: 'Unequal · 9 + 1 (level 0)', counts: [9, 1] },
 history: { label: 'Long history · level 4', counts: [33, 33] },
} as const
export type ProgressExample = keyof typeof progressExamples
export type DemoEnrollment = 'enrolled' | 'missing' | 'revoked'
// Fake server implementation confined to the DEV-only lazy module.
export function demoRevealProgress(self: number, other: number) {
 const total = self + other
 const milestones = Array.from({ length: 4 }, (_, index) => {
  const level = index + 1
  return { level, total_required: level * 5, each_required: level * 2, unlocked: total >= level * 5 && self >= level * 2 && other >= level * 2 }
 })
 const unlocked = milestones.filter(m => m.unlocked).length, next = unlocked + 1
 return readRevealProgress({ policy_version: 'persisted-valid-message-v1', authorized: true, qualifying_messages: { total, self, other }, unlocked_level: unlocked,
  milestones, next_level: unlocked === 4 ? null : { level: next, total_remaining: Math.max(0, next * 5 - total), self_remaining: Math.max(0, next * 2 - self), other_remaining: Math.max(0, next * 2 - other) } })
}
export function demoEnabled(dev: boolean, hostname: string, activation: string | null) {
 return dev && ['localhost','127.0.0.1','[::1]','::1'].includes(hostname) && activation === '1'
}
// Mock server metadata only. The REAL page never calculates a deadline.
export function demoExpiration(now: number): string {
 const formatter = new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Bucharest',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})
 const parts = (instant: number) => Object.fromEntries(formatter.formatToParts(instant).filter(p=>p.type!=='literal').map(p=>[p.type,Number(p.value)]))
 const local = parts(now)
 const wanted = Date.UTC(local.year,local.month-1,local.day+1,20)
 let guess = wanted
 for (let i=0;i<3;i++) { const p=parts(guess);guess+=wanted-Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second) }
 return new Date(guess).toISOString()
}
export function createDemoTransport(mode: DemoMode = 'active', generation = 0, example: ProgressExample = 'history', enrollment: DemoEnrollment = 'enrolled', emptyInterests = false, choice: DemoChoice = 'none', photos: DemoPhotos = 'none') {
 if (!Number.isSafeInteger(generation) || generation < 0) throw new ChatError('invalid')
 const conversation: Conversation = { conversation_id: '00000000-0000-4000-8000-000000000001', kind: mode === 'permanent' ? 'connection' : 'temporary',
  expires_at: mode === 'permanent' ? null : demoExpiration(Date.now()) }
 const lines = ['What’s a small thing that made your day better?', 'A quiet walk. Sometimes the simplest things are the best.', 'I like that. Are you more of a morning person or a night owl?', 'A night owl trying to become a morning person. It’s a work in progress.', 'That sounds familiar. A good book makes the evening disappear.', 'Absolutely. What sort of stories do you keep coming back to?']
 const [self, other] = progressExamples[example].counts
 let selfRemaining: number = self, otherRemaining: number = other
 let messages: Message[] = mode === 'empty' ? [] : Array.from({length: self + other}, (_, i) => {
  const sender = selfRemaining > 0 && (i % 2 === 0 || otherRemaining === 0) ? 'self' : 'other'
  if (sender === 'self') selfRemaining--; else otherRemaining--
  return { id: `00000000-0000-4000-8000-${String(i + 10).padStart(12,'0')}`, body: lines[i % lines.length], sender, created_at: new Date(Date.now() - (self + other - i) * 90000).toISOString() }
 })
 const receipts = new Map<string,{body: string; receipt: Receipt}>()
 let interrupt = false, failRead = mode === 'network', failProgress = false, failDisclosure = false, accessLost = false
 let decision: 'keep' | 'let_go' | null = choice === 'none' ? null : choice, decisionRevision = decision ? 1 : 0
 let approval = photos !== 'none', approvalRevision = approval ? 1 : 0
 const choices = new Set<string>(), photoChoices = new Set<string>()
 function authorize(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException('Aborted','AbortError')
  if (accessLost || mode === 'ended') throw new ChatError('unavailable')
  if (mode === 'scheduled' || mode === 'expired' || mode === 'unavailable') throw new ChatError(mode)
  if (conversation.expires_at && Date.now() >= Date.parse(conversation.expires_at)) throw new ChatError('expired')
 }
 async function pause(signal: AbortSignal) {
  await new Promise<void>((resolve,reject) => {
   const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve() },mode === 'loading' ? 3000 : 240)
   function abort() { clearTimeout(timer); reject(new DOMException('Aborted','AbortError')) }
   signal.addEventListener('abort',abort,{once:true})
  })
  authorize(signal)
 }
 const transport: ChatTransport = {
  relationship: {
   async state(signal) { await pause(signal); return { kind: conversation.kind, choice: conversation.kind === 'connection' ? null : decision, revision: conversation.kind === 'connection' ? 0 : decisionRevision } },
   async act(intent, signal) {
    await pause(signal); if (choices.has(intent.id)) return
    if (intent.action === 'end') { accessLost = true; choices.add(intent.id); return }
    if (intent.revision !== decisionRevision) throw new ChatError('network')
    decision = intent.action; decisionRevision++; choices.add(intent.id)
    // Mock votes do not convert before expiration. Use the explicitly finalized
    // permanent state to preview that separate server-authoritative outcome.
   },
  },
  photos: {
   async state(signal) { await pause(signal); const eligible = enrollment === 'enrolled' && demoRevealProgress(messages.filter(m => m.sender === 'self').length, messages.filter(m => m.sender === 'other').length).unlocked_level === 4; return { eligible, approved: eligible && approval, access: eligible && approval && photos === 'both', revision: approvalRevision, version: '0'.repeat(64) } },
   async choose(intent, signal) { await pause(signal); if (photoChoices.has(intent.id)) return; if (intent.revision !== approvalRevision) throw new ChatError('network'); approval = intent.approve; approvalRevision++; photoChoices.add(intent.id) },
   async gallery(signal) { await pause(signal); return [] }, // No mock photographs.
  },
  async disclosure(signal) {
   await pause(signal)
   if (failDisclosure) { failDisclosure = false; throw new ChatError('network') }
   if (enrollment !== 'enrolled') throw new ChatError('unavailable')
   const level = demoRevealProgress(messages.filter(m => m.sender === 'self').length, messages.filter(m => m.sender === 'other').length).unlocked_level
   return readPeerDisclosure({ policy_version: 'automatic-profile-disclosure-v1', authorized: true, disclosure_enabled: true, unlocked_level: level, photo_access: false,
    fields: { ...(level >= 1 ? { interests: emptyInterests ? [] : ['hiking','reading'] } : {}), ...(level >= 2 ? { first_name: 'Demo Alex', age: 30 } : {}), ...(level >= 3 ? { bio: 'A fictional profile for this local preview. Enjoys quiet walks, stories and discovering new music.' } : {}) } })
  },
  async progress(signal) {
   await pause(signal)
   if (failProgress) { failProgress = false; throw new ChatError('network') }
   return demoRevealProgress(messages.filter(m => m.sender === 'self').length, messages.filter(m => m.sender === 'other').length)
  },
  async summary(signal) { await pause(signal); if (failRead) { failRead = false; throw new ChatError('network') } return {...conversation} },
  async list(cursor,limit = PAGE_SIZE,signal) {
   await pause(signal)
   const end = cursor === null ? messages.length : messages.findIndex(m => m.id === cursor)
   if (end < 0) throw new ChatError('invalid')
   const start = Math.max(0,end - limit), page = messages.slice(start,end)
   return { messages: page, next_cursor: start > 0 ? page[0].id : null }
  },
  async send(body,nonce,signal) {
   await pause(signal)
   const old = receipts.get(nonce)
   if (old) { if (old.body !== body) throw new ChatError('invalid'); return old.receipt }
   const receipt: Receipt = {id:crypto.randomUUID(),created_at:new Date().toISOString(),sender:'self'}
   receipts.set(nonce,{body,receipt}); messages = [...messages,{...receipt,body}]
   if (interrupt) { interrupt = false; throw new ChatError('network') }
   return receipt
  },
 }
 return { transport, interruptNextSend() { interrupt = true }, failNextRead() { failRead = true }, failNextProgress() { failProgress = true }, failNextDisclosure() { failDisclosure = true }, loseAccess() { accessLost = true } }
}
