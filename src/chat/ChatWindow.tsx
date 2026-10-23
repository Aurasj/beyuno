import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, ArrowUp, ChevronUp, Heart, LockKeyhole, RefreshCw, MessageCircle, MoreHorizontal } from 'lucide-react'
import { startViewingLease } from '../notifications/view-lease'
import { startChatUpdates } from './chat-realtime'
import { createChatController } from './chat-controller'
import { countdown, MESSAGE_LIMIT, messageValidation, shouldSendOnEnter, WINDOW_LIMIT } from './chat-contract'
import type { ChatStatus, ChatTransport } from './chat-contract'
import { RevealProgressPanel } from './RevealProgressPanel'
import { PeerDisclosurePanel } from './PeerDisclosurePanel'
import { PeerPhotoPanel } from './PeerPhotoPanel'
import { RelationshipPanel } from './RelationshipPanel'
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
export function ChatWindow({ transport, demo = false }: { transport: ChatTransport | null; demo?: boolean }) {
 const controller = useMemo(() => createChatController(transport), [transport])
 const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
 const [now, setNow] = useState(Date.now)
 const [details, setDetails] = useState(false)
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
 return <div className="chat-shell">
  <div className="chat-intro"><span><Heart size={16} aria-hidden="true" /> ONE PERSON. ONE DAY.</span><p>A little less searching. A little more connection.</p></div>
  <div className="chat-grid">
   <section className="chat-panel" aria-label={demo ? 'Demo conversation' : 'Your conversation'}>
    <header className="chat-header">
     <Link className="chat-icon-button" to="/app/today" aria-label="Back to Today"><ArrowLeft size={20} aria-hidden="true" /></Link>
     <div className="chat-avatar" aria-hidden="true"><Heart size={24} strokeWidth={1.4} /></div>
     <div className="chat-heading"><h1>{permanent ? 'Your connection' : "Today’s connection"}</h1><p><span className={active ? 'chat-active-dot' : 'chat-neutral-dot'} aria-hidden="true" />{active ? permanent ? 'Permanent connection' : 'Conversation open' : state.status === 'loading' ? 'Checking availability' : 'No active conversation'}</p></div>
     <button className="chat-icon-button" type="button" aria-label="Conversation information" aria-expanded={details} onClick={() => setDetails(value => !value)}><MoreHorizontal size={22} aria-hidden="true" /></button>
    </header>
    {details && <div className="chat-information"><LockKeyhole size={16} aria-hidden="true" /><p>Profile details require disclosure enrollment and conversation milestones. Photos need separate approval from both of you. {transport?.watch ? 'Messages update automatically while this conversation is open. Reconnecting or returning to the page checks for missed messages. You can also choose Refresh.' : 'Messages refresh when you return to this page or choose Refresh.'}</p></div>}
    <div className="chat-timebar"><span>{active ? countdown(expiry ?? null, now) : 'One conversation at a time'}</span>{deadlineLabel && <span>Ends {deadlineLabel} · Bucharest time</span>}</div>
    <div className="chat-revelations" tabIndex={0} aria-label="Conversation details and choices">
    {active && !state.deadlinePending && <RevealProgressPanel status={state.progressStatus} progress={state.progress} onRetry={() => void controller.refreshProgress()} />}
    {active && !state.deadlinePending && <PeerDisclosurePanel status={state.disclosureStatus} disclosure={state.disclosure} photoSharingAvailable={!!transport?.photos} onRetry={() => void controller.refreshDisclosure()} />}
    {active && !state.busy && !state.deadlinePending && state.progressStatus === 'ready' && state.progress?.unlocked_level === 4 && transport?.photos && <PeerPhotoPanel key={state.conversation?.conversation_id} transport={transport.photos} />}
    {active && !state.deadlinePending && transport?.relationship && <RelationshipPanel key={`${state.conversation?.conversation_id}:${state.conversation?.kind}`} transport={transport.relationship} onClosed={controller.close} />}
    </div>
    <div className="chat-messages" ref={list} tabIndex={0} role="region" aria-label="Conversation messages" aria-busy={state.busy === 'load' || state.busy === 'older'} onScroll={() => { const el = list.current; if (el) nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80 }}>
     {active ? <>
      {state.older && state.messages.length < WINDOW_LIMIT && <button className="chat-history" type="button" disabled={disabled} onClick={() => { const el = list.current; if (el) scroll.current = { top: el.scrollTop, height: el.scrollHeight }; void controller.loadOlder() }}><ChevronUp size={16} aria-hidden="true" />{state.busy === 'older' ? 'Loading earlier messages…' : 'Load earlier messages'}</button>}
      {state.messages.length >= WINDOW_LIMIT && <p className="chat-history-hint">Showing up to 300 messages. Refresh to return to the latest.</p>}
      {state.messages.length ? <ol className="chat-message-list" aria-label="Messages">{state.messages.map(message => <li className={`chat-message ${message.sender === 'self' ? 'chat-self' : 'chat-other'}`} key={message.id}><span className="sr-only">{message.sender === 'self' ? 'You' : 'Your connection'}: </span><div className="chat-bubble">{message.body}</div><time dateTime={message.created_at}>{new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(new Date(message.created_at))}</time></li>)}</ol>
      : <div className="chat-empty"><MessageCircle size={32} strokeWidth={1.2} aria-hidden="true" /><h2>A hello can go a long way.</h2><p>No perfect opening line needed. Start with something small.</p><div className="chat-starter">What’s one small thing that made your day better?</div></div>}
     </> : <div className="chat-empty" role="status"><MessageCircle size={32} strokeWidth={1.2} aria-hidden="true" /><h2>{inactive[0]}</h2><p>{inactive[1]}</p>{state.status === 'error' && <button type="button" className="chat-text-button" onClick={() => void controller.refresh()}>Try again</button>}{state.status === 'session' && <Link to="/login">Back to Login</Link>}{state.status !== 'loading' && state.status !== 'error' && state.status !== 'session' && <Link to="/app/today">Back to Today</Link>}</div>}
    </div>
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
   <aside className="chat-aside"><div className="chat-aside-mark" aria-hidden="true"><Heart size={32} strokeWidth={1} /></div><p className="chat-aside-eyebrow">LET THE CONVERSATION LEAD</p><h2>No swiping.<br />Just a little curiosity.</h2><p>You don’t need to know everything about someone to find a little common ground.</p><div className="chat-aside-note"><LockKeyhole size={16} aria-hidden="true" /><span>Anonymous to begin with.<br />Meaningful at your own pace.</span></div></aside>
  </div>
 </div>
}
