// DEV import only. In-memory mocked transport: no Supabase or fixture credentials.
import { ChatError, PAGE_SIZE } from '../chat-contract'
import type { ChatTransport, Conversation, Message, Receipt } from '../chat-contract'
export type DemoMode = 'active' | 'empty' | 'scheduled' | 'expired' | 'unavailable' | 'permanent' | 'loading' | 'network'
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
export function createDemoTransport(mode: DemoMode = 'active', generation = 0) {
 if (!Number.isSafeInteger(generation) || generation < 0) throw new ChatError('invalid')
 const conversation: Conversation = { conversation_id: '00000000-0000-4000-8000-000000000001', kind: mode === 'permanent' ? 'connection' : 'temporary',
  expires_at: mode === 'permanent' ? null : demoExpiration(Date.now()) }
 const lines = ['What’s a small thing that made your day better?', 'A quiet walk. Sometimes the simplest things are the best.', 'I like that. Are you more of a morning person or a night owl?', 'A night owl trying to become a morning person. It’s a work in progress.', 'That sounds familiar. A good book makes the evening disappear.', 'Absolutely. What sort of stories do you keep coming back to?']
 let messages: Message[] = mode === 'empty' ? [] : Array.from({length: 66}, (_, i) => ({ id: `00000000-0000-4000-8000-${String(i + 10).padStart(12,'0')}`, body: lines[i % lines.length], sender: i % 2 ? 'self' : 'other', created_at: new Date(Date.now() - (66 - i) * 90000).toISOString() }))
 const receipts = new Map<string,{body: string; receipt: Receipt}>()
 let interrupt = false, failRead = mode === 'network'
 function authorize(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException('Aborted','AbortError')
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
 return { transport, interruptNextSend() { interrupt = true }, failNextRead() { failRead = true } }
}
