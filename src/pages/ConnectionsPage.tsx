import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { supabase } from '../lib/supabase'
import { createRelationshipService } from '../chat/relationship-service'
import { Heart, ChevronRight } from 'lucide-react'
import { Surface } from '../components/ui/Surface'
import { Button } from '../components/ui/Button'
import { StatusMessage } from '../components/ui/StatusMessage'
import '../chat/connections.css'
function stop(epoch: { current: number }, request: { current: AbortController | null }) { epoch.current++; request.current?.abort() }
function ActiveConnections({ userId }: { userId: string }) {
 const service = useMemo(() => createRelationshipService(supabase, userId), [userId])
 const [rows, setRows] = useState<{ conversation_id: string }[]>([]), [cursor, setCursor] = useState<string | null>(null)
 const [busy, setBusy] = useState(true), [error, setError] = useState(false)
 const [online, setOnline] = useState(() => navigator.onLine !== false)
 const epoch = useRef(0), request = useRef<AbortController | null>(null)
 const load = useCallback(async (after: string | null = null) => {
  request.current?.abort(); const abort = new AbortController(); request.current = abort; const g = ++epoch.current
  setRows([]); setCursor(null); setBusy(true); setError(false)
  const timer = setTimeout(() => { abort.abort(); if (epoch.current === g) { epoch.current++; setRows([]); setBusy(false); setError(true) } }, 15000)
  try { const page = await service.list(after, abort.signal); if (!abort.signal.aborted && g === epoch.current) { setRows(page.conversations); setCursor(page.next_cursor) } }
  catch { if (g === epoch.current) { setRows([]); setError(true) } }
  finally { clearTimeout(timer); if (g === epoch.current) setBusy(false) }
 }, [service])
 useEffect(() => {
  let mounted = true
  queueMicrotask(() => { if (mounted) void load() })
  const focus = () => { if (document.visibilityState === 'visible') void load() }
  window.addEventListener('focus', focus)
  return () => { mounted = false; stop(epoch, request); window.removeEventListener('focus', focus) }
 }, [load])
 useEffect(() => {
  const offline = () => setOnline(false)
  const connected = () => { setOnline(navigator.onLine !== false); if (navigator.onLine !== false) void load() }
  window.addEventListener('offline', offline); window.addEventListener('online', connected)
  return () => { window.removeEventListener('offline', offline); window.removeEventListener('online', connected) }
 }, [load])
 return <section className="connections-page" aria-busy={busy}>
  <h1>Connections</h1><p className="auth-subtitle">Conversations you both chose to continue.</p>
  {!online ? <StatusMessage tone="danger"><h2>You’re offline</h2><p>Reconnect to confirm your current Connections. This is not an empty result.</p></StatusMessage>
   : busy ? <StatusMessage>Checking your Connections…</StatusMessage>
   : error ? <StatusMessage tone="danger">Connections are unavailable. Please retry.</StatusMessage>
   : rows.length ? <ul className="connection-tiles">{rows.map((c, i) => <li key={c.conversation_id}><Surface>
      <Link className="connection-open" to={`/app/chat/${c.conversation_id}`}><Heart size={22} aria-hidden="true"/><span>Connection {i + 1}<small>Open conversation</small></span><ChevronRight size={20} aria-hidden="true"/></Link>
      <div className="connection-safety"><Link to={`/app/safety?conversation=${encodeURIComponent(c.conversation_id)}`}>Report</Link><Link to={`/app/safety?conversation=${encodeURIComponent(c.conversation_id)}`}>Block</Link></div>
    </Surface></li>)}</ul>
   : <Surface className="connections-empty"><Heart size={28} aria-hidden="true"/><h2>No active Connections on this page yet</h2><p>Mutual final Keep choices can turn a daily conversation into a lasting Connection.</p></Surface>}
  <div className="connections-actions"><Button variant="secondary" disabled={busy || !online} onClick={() => void load()}>Refresh Connections</Button>
   {online && !error && cursor && <Button variant="secondary" disabled={busy} onClick={() => void load(cursor)}>Next page</Button>}
  </div><Link className="auth-back" to="/app/safety">Safety and support</Link>
 </section>
}
export function ConnectionsPage() {
 const auth = useAuth(), id = auth.user?.id, token = auth.session?.access_token
 if (!id || !token || auth.isLoading || auth.error || auth.recovery !== 'none') return <p role="status">Checking your session…</p>
 return <ActiveConnections key={id} userId={id} />
}
