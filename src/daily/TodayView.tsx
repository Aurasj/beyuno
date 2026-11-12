import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { CalendarDays, Clock3, MessageCircle, Pause, ShieldCheck } from 'lucide-react'
import type { DailyState, DailyStatus } from './daily-service'
import { Surface } from '../components/ui/Surface'
import { Button } from '../components/ui/Button'
import { StatusMessage } from '../components/ui/StatusMessage'
import { Sheet } from '../components/ui/Sheet'
import './today.css'

const states: Record<DailyState, { title: string; copy: string; action: 'profile' | 'setup' | 'manage' | 'refresh' | 'chat' }> = {
  disabled: { title: 'Daily matching is not enabled yet', copy: 'You can explore your profile and settings. Existing conversations are unaffected.', action: 'profile' },
  setup: { title: 'A little setup first', copy: 'Complete your preferences and review automatic profile disclosure to be ready.', action: 'setup' },
  paused: { title: 'Take your time', copy: 'Matching is paused. Your existing conversations stay open.', action: 'manage' },
  scheduled: { title: 'Waiting for your round', copy: 'You’re in for your next eligible daily round.', action: 'manage' },
  preparing: { title: 'Getting things ready', copy: 'Today’s round is being prepared. We’ll show your confirmed result here.', action: 'refresh' },
  delayed: { title: 'Taking a little longer', copy: 'Your connection is taking a little longer.', action: 'refresh' },
  unmatched: { title: 'Not today. Maybe tomorrow.', copy: 'This round ended without a match for you. Your participation setting is unchanged.', action: 'manage' },
  failed: { title: 'This round couldn’t be completed', copy: 'We couldn’t complete today’s matching. You don’t need to retry matching.', action: 'refresh' },
  matched: { title: 'Your conversation is ready', copy: 'One conversation. A little space to get to know each other.', action: 'chat' },
}

export function TodayView({ status, error, busy, refresh, change }: {
  status: DailyStatus | null; error: boolean; busy: boolean; refresh: () => void; change: () => void
}) {
  const [open, setOpen] = useState(false)
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine !== false)
  useEffect(() => {
    const offline = () => setOnline(false)
    const connected = () => { setOnline(navigator.onLine !== false); if (navigator.onLine !== false && !busy) refresh() }
    window.addEventListener('online', connected); window.addEventListener('offline', offline)
    return () => { window.removeEventListener('online', connected); window.removeEventListener('offline', offline) }
  }, [refresh, busy])
  const info = status ? states[status.state] : null
  const participation = status?.enabled ? 'active' : status?.state === 'disabled' || status?.state === 'setup' ? 'not active' : 'paused'
  const canResume = status && (status.enabled || status.state !== 'disabled' && status.state !== 'setup')
  const Icon = status?.state === 'matched' ? MessageCircle : status?.state === 'paused' ? Pause : status?.state === 'setup' || status?.state === 'disabled' ? ShieldCheck : Clock3
  const eligibility = status?.publication_enabled && status.state !== 'disabled' && status.next_round ? <p className="today-eligibility">Next eligible round: <time dateTime={status.next_round}>{status.next_round}</time> · Europe/Bucharest</p> : null
  const refreshButton = <Button variant={info?.action === 'refresh' ? 'primary' : 'secondary'} disabled={busy || !online} onClick={refresh}>Refresh</Button>
  const manageButton = <Button variant={info?.action === 'manage' ? 'primary' : 'secondary'} onClick={() => setOpen(true)}>Manage participation</Button>
  const confirmed = status && info && online && !error
  const primaryAction = !confirmed ? refreshButton
    : info.action === 'chat' && status.conversation_id ? <Link className="beyuno-button" to={`/app/chat/${status.conversation_id}`}>Open conversation</Link>
    : info.action === 'profile' ? <Link className="beyuno-button" to="/app/profile">View your profile</Link>
    : info.action === 'setup' ? <Link className="beyuno-button" to="/app/disclosure" lang="en">Review disclosure choices</Link>
    : info.action === 'refresh' ? refreshButton : null
  const unavailable = !online ? <StatusMessage tone="danger"><h2>You’re offline</h2><p>We can’t confirm your current matching status. Reconnect, then refresh. This is not a no-match result.</p></StatusMessage>
    : error ? <StatusMessage tone="danger"><h2>Status unavailable</h2><p>We couldn’t confirm your matching status. Check your connection and session, then refresh. No matching outcome has been confirmed.</p></StatusMessage>
    : <StatusMessage><h2>{busy ? 'Updating participation…' : 'Checking today’s matching…'}</h2><p>Please wait while your current status is confirmed.</p></StatusMessage>
  return <section className="today-screen" aria-busy={busy}>
    <header className="today-heading"><h1>Today</h1><p className="auth-subtitle">One person. One day. No swiping.</p></header>
    {confirmed ? <Surface as="section" className="today-state" aria-label="Your daily status">
      <span className="today-state-icon" aria-hidden="true"><Icon size={28} strokeWidth={1.5} /></span>
      <div aria-live="polite" aria-atomic="true"><h2>{info.title}</h2><p className="today-copy">{info.copy}</p></div>
      {status.state !== 'disabled' && <p className="today-participation">Future matching: <strong>{participation}</strong></p>}
      {status.state === 'matched' && !status.enabled && <p className="today-copy">Your current conversation is still available. Pausing only affects future matching.</p>}
      {eligibility}
      {status.state === 'setup' && <p className="today-copy">Account restrictions can also prevent eligibility. Review any Safety & Support notices.</p>}
      {!status.publication_enabled && status.state !== 'disabled' && <p className="today-boundary">Public daily matching is not enabled. Existing conversations are unaffected.</p>}
    </Surface> : <div className="today-unavailable">{unavailable}</div>}
    {/* Keep the opener mounted when the existing controller clears status for a
        refresh, so the native Sheet can restore focus after a save or failure. */}
    <div className="today-actions">{primaryAction}{manageButton}</div>
    {confirmed && status.publication_enabled && status.state !== 'disabled' && <p className="today-schedule"><CalendarDays size={18} aria-hidden="true" /><span>Daily rounds aim for 20:00 · Europe/Bucharest. A compatible match isn’t guaranteed.</span></p>}
    <nav className="today-links" aria-label="Matching setup and support"><Link to="/app/preferences">Dating preferences</Link><Link to="/app/disclosure" lang="en">Disclosure choices</Link><Link to="/app/safety">Safety & Support</Link></nav>
    <Sheet open={open} onOpenChange={setOpen} title="Manage participation" description="Pause or resume future daily matching. This does not end an existing conversation or change disclosure and photo permissions.">
      <div className="today-sheet">
        {!online || !status || error ? unavailable : <>
          {status.state === 'disabled' ? <p>Daily matching is not enabled yet.</p> : <p>Future matching is <strong>{participation}</strong>.</p>}
          {status.conversation_id && <p>Your current conversation stays available.</p>}
          {eligibility}
          {status.publication_enabled && status.state !== 'disabled' && <p className="today-copy">After 19:55, resuming normally applies from tomorrow. Your confirmed next eligible date accounts for your eligibility.</p>}
          {!canResume && <p className="today-copy">Resume is unavailable until matching access and required setup are confirmed.</p>}
          <Button loading={busy} disabled={!canResume || !online} onClick={change}>{busy ? 'Saving…' : status.enabled ? 'Pause matching' : 'Resume matching'}</Button>
        </>}
        {busy && <p role="status">Your change is being saved. Closing this sheet does not cancel it.</p>}
        {!busy && refreshButton}
      </div>
    </Sheet>
  </section>
}
