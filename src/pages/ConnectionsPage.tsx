import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { supabase } from '../lib/supabase'
import { createRelationshipService } from '../chat/relationship-service'
import '../chat/relationship.css'
function stop(epoch: { current: number }, request: { current: AbortController | null }) { epoch.current++; request.current?.abort() }
function ActiveConnections({ userId }: { userId: string }) {
 const service = useMemo(() => createRelationshipService(supabase, userId), [userId])
 const [rows, setRows] = useState<{ conversation_id: string }[]>([]), [cursor, setCursor] = useState<string | null>(null)
 const [busy, setBusy] = useState(true), [error, setError] = useState(false)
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
 return <main className="relationship-panel connections-list"><h1>Your Connections</h1><p>A conversation you both chose to continue.</p>
  {busy ? <p role="status">Checking your Connections…</p> : error ? <p role="alert">Connections are unavailable. Please retry.</p> : rows.length ? <ul>{rows.map((c, i) => <li key={c.conversation_id}><Link to={`/app/chat/${c.conversation_id}`}>Open conversation {i + 1}</Link> · <Link to={`/app/safety?conversation=${encodeURIComponent(c.conversation_id)}`}>Report or Block</Link></li>)}</ul> : <p>No active Connections on this page yet.</p>}
  <p><Link to="/app/safety">Safety and support</Link></p>
  <button type="button" disabled={busy} onClick={() => void load()}>Refresh Connections</button>
  {cursor && <button type="button" disabled={busy} onClick={() => void load(cursor)}>Next page</button>}
 </main>
}
export function ConnectionsPage() {
 const auth = useAuth(), id = auth.user?.id, token = auth.session?.access_token
 if (!id || !token || auth.isLoading || auth.error || auth.recovery !== 'none') return <p role="status">Checking your session…</p>
 return <ActiveConnections key={id} userId={id} />
}
