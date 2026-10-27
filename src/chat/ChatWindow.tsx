import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, ArrowUp, ChevronUp, Heart, RefreshCw, MessageCircle, MoreHorizontal, ChevronRight } from 'lucide-react'
import { startViewingLease } from '../notifications/view-lease'
import { startChatUpdates } from './chat-realtime'
import { createChatController } from './chat-controller'
import { countdown, MESSAGE_LIMIT, messageValidation, shouldSendOnEnter, WINDOW_LIMIT } from './chat-contract'
import type { ChatStatus, ChatTransport } from './chat-contract'
import { RevealProgressPanel } from './RevealProgressPanel'
import { PeerDisclosurePanel } from './PeerDisclosurePanel'
import { PeerPhotoPanel } from './PeerPhotoPanel'
import { RelationshipPanel } from './RelationshipPanel'
import { Sheet } from '../components/ui/Sheet'
import { LogoutButton } from '../components/LogoutButton'
import './chat.css'

const states: Record<Exclude<ChatStatus, 'active'>, [string, string]> = {
 loading: ['A moment to connect', 'Checking your conversation…'],
 none: ['A little patience. A real connection.', 'There is no authorized conversation available on this page yet. Return to Today to continue exploring your account.'],
 scheduled: ['Not quite time yet', 'This conversation is still being prepared. Come back when it’s available.'],
 expired: ['Time for a new chapter', 'This temporary conversation has ended.'],
 unavailable: ['This conversation is unavailable', 'It may have ended or become unavailable. You can return to Today.'],
 session: ['Let’s get you signed in', 'Your session changed or expired. Sign in again to continue.'],
 error: ['Let’s try that again', 'We couldn’t load the conversation. Check your connection and retry.'],
}
export function ChatWindow({ transport, demo = false, safetyConversationId }: { transport: ChatTransport | null; demo?: boolean; safetyConversationId?: string }) {
 const controller = useMemo(() => createChatController(transport), [transport])
 const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
 const [now, setNow] = useState(Date.now)
 const [discover, setDiscover] = useState(false), [decision, setDecision] = useState(false), [menu, setMenu] = useState(false)
 const frame = useRef<HTMLDivElement>(null)
 useEffect(() => {
  const viewport = window.visualViewport
  if (!viewport) return
  const resize = () => frame.current?.style.setProperty('--chat-visible-height', `${viewport.height}px`)
  resize(); viewport.addEventListener('resize', resize)
  return () => viewport.removeEventListener('resize', resize)
 }, [])
 const list = useRef<HTMLDivElement>(null), scroll = useRef<{ top: number; height: number } | null>(null)
 const nearBottom = useRef(true), first = useRef(true), checkedDeadline = useRef<string | null>(null)
 useEffect(() => { controller.connect(); first.current = true; checkedDeadline.current = null; void controller.refresh(); return () => controller.dispose() }, [controller])
 useEffect(() => {
  if (!transport?.view || demo) return
  let successfulAt=0, revision=controller.getSynchronization()
  const changed=()=>{const next=controller.getSynchronization();if(next!==revision){revision=next;successfulAt=Date.now()}}
  const unsubscribe=controller.subscribe(changed)
  const stop=startViewingLease(transport.view,()=>controller.getSnapshot().status==='active' && successfulAt>0 && Date.now()-successfulAt<45000)
  return()=>{unsubscribe();stop()}
 },[controller,transport,demo])
 useEffect(() => {
  if (transport?.watch) return startChatUpdates(controller, transport.watch)
  // Mock/demo transports retain their explicit focus refresh behavior.
  const focus = () => { if (document.visibilityState === 'visible') void controller.refresh() }
  window.addEventListener('focus', focus); document.addEventListener('visibilitychange', focus)
  return () => { window.removeEventListener('focus', focus); document.removeEventListener('visibilitychange', focus) }
 }, [controller, transport])
 useEffect(() => {
  if (state.status !== 'active' || !state.conversation?.expires_at) return
  const timer = window.setInterval(() => { if (document.visibilityState === 'visible') setNow(Date.now()) }, 1000)
  return () => window.clearInterval(timer)
 }, [state.status, state.conversation?.expires_at])
 useEffect(() => {
  const e = state.conversation?.expires_at
  if (state.status === 'active' && e && now >= Date.parse(e) && checkedDeadline.current !== e) {
   checkedDeadline.current = e; void controller.refresh(true)
  }
 }, [now, controller, state.status, state.conversation?.expires_at])
 useLayoutEffect(() => {
  const el = list.current
  if (!el) return
  if (state.change === 'prepend' && scroll.current) el.scrollTop = scroll.current.top + el.scrollHeight - scroll.current.height
  else if (first.current || state.change === 'sent' || (state.change === 'append' && nearBottom.current)) {
   el.scrollTo({ top: el.scrollHeight, behavior: first.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
   first.current = false
  }
  scroll.current = null
 }, [state.revision, state.change])
 const active = state.status === 'active', permanent = state.conversation?.kind === 'connection'
 const inactive = state.status === 'active' ? states.none : states[state.status]
 const disabled = !active || !!state.busy || state.deadlinePending || state.retryBlocked
 const draftDisabled = !active || (!!state.busy && state.busy !== 'sync') || state.deadlinePending || state.retryBlocked || !!state.retry
 const chars = Array.from(state.draft).length
 const expiry = state.conversation?.expires_at
 const deadlineLabel = expiry ? new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Bucharest' }).format(new Date(expiry)) : null
 const available = active && !state.deadlinePending
 const cid = state.conversation?.conversation_id ?? safetyConversationId
 const safety = cid ? `/app/safety?conversation=${encodeURIComponent(cid)}` : '/app/safety'
 const progressReady = available && state.progressStatus === 'ready' && state.progress !== null
 return <div className="chat-shell" ref={frame}>
   <section className="chat-panel" aria-label={demo ? 'Demo conversation' : 'Your conversation'}>
    <header className="chat-header">
     <Link className="chat-icon-button" to={permanent ? '/app/connections' : '/app/today'} aria-label={permanent ? 'Back to Connections' : 'Back to Today'}><ArrowLeft size={20} aria-hidden="true" /></Link>
     <div className="chat-avatar" aria-hidden="true"><Heart size={24} strokeWidth={1.4} /></div>
     <div className="chat-heading"><h1>{permanent ? 'Your connection' : 'Today’s connection'}</h1>
      <p>{active ? permanent ? 'Permanent connection' : countdown(expiry ?? null, now) : state.status === 'loading' ? 'Checking availability' : 'No active conversation'}</p>
      {active && !permanent && deadlineLabel && <p>Ends {deadlineLabel} · Bucharest time</p>}
     </div>
     <button className="chat-icon-button" type="button" aria-label="Conversation menu" aria-haspopup="dialog" aria-expanded={menu} onClick={() => setMenu(true)}><MoreHorizontal size={22} aria-hidden="true" /></button>
    </header>
    {available && <button className="chat-compact chat-discover" type="button" aria-label="Discover" aria-haspopup="dialog" aria-expanded={discover} onClick={() => setDiscover(true)}>
     <span><strong>Discover</strong><small>{progressReady ? `Level ${state.progress!.unlocked_level} of 4` : state.progressStatus === 'unavailable' ? 'Progress unavailable' : 'Checking progress…'}</small></span>
     {progressReady && <progress aria-label="Discover milestones" max={4} value={state.progress!.unlocked_level} />}
     <ChevronRight size={18} aria-hidden="true" />
    </button>}
    <Sheet open={available && discover} onOpenChange={setDiscover} title="Discover" description="Only currently authorized details appear here. Milestones do not automatically share photographs.">
     <div className="chat-sheet-content">
      {active && !state.deadlinePending && <RevealProgressPanel status={state.progressStatus} progress={state.progress} onRetry={() => void controller.refreshProgress()} />}
      {active && !state.deadlinePending && <PeerDisclosurePanel status={state.disclosureStatus} disclosure={state.disclosure} photoSharingAvailable={!!transport?.photos} onRetry={() => void controller.refreshDisclosure()} />}
      {/* Keep operation ownership stable during sync; the previous visibility
          gate still controls all photo presentation, reads and new choices. */}
      {active && !state.deadlinePending && transport?.photos && <PeerPhotoPanel key={state.conversation?.conversation_id} visible={discover} authorized={!state.busy && state.progressStatus === 'ready' && state.progress?.unlocked_level === 4} transport={transport.photos} />}
     </div>
    </Sheet>
    <Sheet open={available && !permanent && decision} onOpenChange={setDecision} title="Your decision" description="Only your own choice is shown. Nothing anticipates the other person’s decision.">
     {active && !state.deadlinePending && !permanent && transport?.relationship && <RelationshipPanel key={`${state.conversation?.conversation_id}:${state.conversation?.kind}`} transport={transport.relationship} onClosed={controller.close} />}
    </Sheet>
    <Sheet open={menu} onOpenChange={setMenu} title="Conversation menu">
     <div className="chat-menu-links">
      <p>Report asks for a review. Block ends interaction. Each action has its own confirmation in Safety & Support.</p>
      {cid && <><Link to={safety}>Report this person</Link><Link to={safety}>Block this person</Link></>}
      <Link to="/app/safety">Safety and support</Link>
      {active && !state.deadlinePending && permanent && transport?.relationship && <RelationshipPanel key={`${state.conversation?.conversation_id}:${state.conversation?.kind}`} transport={transport.relationship} onClosed={controller.close} />}
      {!demo && <LogoutButton />}
     </div>
    </Sheet>
    <div className="chat-messages" ref={list} tabIndex={0} role="region" aria-label="Conversation messages" aria-busy={state.busy === 'load' || state.busy === 'older'} onScroll={() => { const el = list.current; if (el) nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80 }}>
     {active ? <>
      {state.older && state.messages.length < WINDOW_LIMIT && <button className="chat-history" type="button" disabled={disabled} onClick={() => { const el = list.current; if (el) scroll.current = { top: el.scrollTop, height: el.scrollHeight }; void controller.loadOlder() }}><ChevronUp size={16} aria-hidden="true" />{state.busy === 'older' ? 'Loading earlier messages…' : 'Load earlier messages'}</button>}
      {state.messages.length >= WINDOW_LIMIT && <p className="chat-history-hint">Showing up to 300 messages. Refresh to return to the latest.</p>}
      {state.busy === 'load' && !state.messages.length ? <p role="status">Checking messages…</p> : state.messages.length ? <ol className="chat-message-list" aria-label="Messages">{state.messages.map(message => <li className={`chat-message ${message.sender === 'self' ? 'chat-self' : 'chat-other'}`} key={message.id}><span className="sr-only">{message.sender === 'self' ? 'You' : 'Your connection'}: </span><div className="chat-bubble">{message.body}</div><time dateTime={message.created_at}>{new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(new Date(message.created_at))}</time></li>)}</ol>
      : <div className="chat-empty"><MessageCircle size={32} strokeWidth={1.2} aria-hidden="true" /><h2>A hello can go a long way.</h2><p>No perfect opening line needed. Start with something small.</p><div className="chat-starter">What’s one small thing that made your day better?</div></div>}
     </> : <div className="chat-empty" role="status"><MessageCircle size={32} strokeWidth={1.2} aria-hidden="true" /><h2>{inactive[0]}</h2><p>{inactive[1]}</p>{state.status === 'error' && <button type="button" className="chat-text-button" onClick={() => void controller.refresh()}>Try again</button>}{state.status === 'session' && <Link to="/login">Back to Login</Link>}{state.status !== 'loading' && state.status !== 'error' && state.status !== 'session' && <Link to="/app/today">Back to Today</Link>}</div>}
    </div>
    {available && !permanent && transport?.relationship && <button className="chat-compact chat-decision" type="button" aria-label="Your decision" aria-haspopup="dialog" aria-expanded={decision} onClick={() => setDecision(true)}>
     <span><strong>Your decision</strong><small>Keep or Let go · your choice stays private</small></span><ChevronRight size={18} aria-hidden="true" />
    </button>}
    {active && <footer className="chat-composer">
     {state.notice && <p className="chat-notice" role={state.notice === 'Message sent.' ? 'status' : 'alert'}>{state.notice}</p>}
     {state.deadlinePending && <p className="chat-notice" role="status">The deadline shown on this device has passed. Refresh to check availability.</p>}
     <form onSubmit={event => { event.preventDefault(); void controller.send() }}>
      <label className="sr-only" htmlFor="chat-message">Your message</label>
      <textarea id="chat-message" rows={2} maxLength={MESSAGE_LIMIT * 2} disabled={draftDisabled} value={state.draft} placeholder={active ? 'A little hello…' : 'Your conversation will appear here'} aria-describedby="chat-composer-hint" aria-invalid={chars > MESSAGE_LIMIT} onChange={event => controller.setDraft(event.target.value)} onKeyDown={event => { if (shouldSendOnEnter({ ...event, isComposing: event.nativeEvent.isComposing, keyCode: event.nativeEvent.keyCode })) { event.preventDefault(); void controller.send() } }} />
      <button className="chat-send" type="submit" disabled={disabled || (!state.retry && !!messageValidation(state.draft))} aria-label={state.busy === 'send' ? 'Sending message' : state.retry ? 'Retry same message' : 'Send message'}>{state.busy === 'send' ? <span className="chat-send-dots" aria-hidden="true">···</span> : <ArrowUp size={22} aria-hidden="true" />}</button>
     </form>
     <div className="chat-composer-foot"><p id="chat-composer-hint">{state.retry ? 'Retry uses the same message. Delivery has not been confirmed.' : 'Enter to send · Shift + Enter for a new line'}{chars >= 3500 && <span className={chars > MESSAGE_LIMIT ? 'chat-limit-error' : ''}> · {chars.toLocaleString()} / 4,000</span>}</p>{active && <button className="chat-refresh" type="button" disabled={!!state.busy} onClick={() => void controller.refresh()}><RefreshCw size={13} aria-hidden="true" />Refresh</button>}</div>
    </footer>}
   </section>
 </div>
}
