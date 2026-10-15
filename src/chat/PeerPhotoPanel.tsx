import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { PeerPhotoTransport, PhotoApproval, PhotoChoice } from './peer-photo-service'
import './relationship.css'
function release(urls: { current: string[] }) { urls.current.forEach(URL.revokeObjectURL); urls.current = [] }
function stop(epoch: { current: number }, request: { current: AbortController | null }) { epoch.current++; request.current?.abort() }
export function PeerPhotoPanel({ transport }: { transport: PeerPhotoTransport }) {
 const [state, setState] = useState<PhotoApproval | null>(null), [busy, setBusy] = useState(false)
 const [error, setError] = useState(false), [pictures, setPictures] = useState<{ url: string; primary: boolean }[]>([])
 const request = useRef<AbortController | null>(null), epoch = useRef(0), urls = useRef<string[]>([])
 const [retry, setRetry] = useState<PhotoChoice | null>(null), alive = useRef(false), pending = useRef(false)
 const clear = useCallback(() => { release(urls); setPictures([]); setState(null) }, [])
 const load = useCallback(async (choice?: PhotoChoice) => {
  if (pending.current) return
  pending.current = !!choice
  request.current?.abort(); const current = ++epoch.current, abort = new AbortController(); request.current = abort
  clear(); setBusy(true); setError(false)
  const timer = window.setTimeout(() => { abort.abort(); if (alive.current && current === epoch.current) { epoch.current++; pending.current = false; clear(); setBusy(false); setError(true) } }, 20000)
  const valid = () => alive.current && current === epoch.current && !abort.signal.aborted
  try {
   if (choice) { setRetry(choice); await transport.choose(choice, abort.signal); if (!valid()) return; setRetry(null) }
   const status = await transport.state(abort.signal)
   const images = status.access ? await transport.gallery(abort.signal) : []
   if (!valid()) return
   const next = images.map(p => ({ url: URL.createObjectURL(p.blob), primary: p.primary }))
   urls.current = next.map(p => p.url); setPictures(next); setState(status)
  } catch { if (valid()) { clear(); setError(true) } }
  finally { window.clearTimeout(timer); if (current === epoch.current) pending.current = false; if (valid()) setBusy(false) }
 }, [transport, clear])
 useEffect(() => {
  alive.current = true; queueMicrotask(() => { if (alive.current) void load() })
  const focus = () => { if (document.visibilityState === 'visible') void load() }
  const visibility = () => { if (document.visibilityState === 'hidden') { epoch.current++; request.current?.abort(); clear(); setBusy(false) } else focus() }
  window.addEventListener('focus', focus); document.addEventListener('visibilitychange', visibility)
  return () => { alive.current = false; stop(epoch, request); release(urls); window.removeEventListener('focus', focus); document.removeEventListener('visibilitychange', visibility) }
  // A transport identifies exactly one verified user and conversation.
 }, [load, clear])
 return <section className="relationship-panel peer-photos" aria-label="Photo sharing" aria-busy={busy}>
  <h2>Photos, when you both choose</h2>
  <p>Separate approval from each of you is needed for this conversation. Photo changes require fresh approval. Choosing Keep does not share photos. Already viewed images cannot be taken back.</p>
  <p><Link to="/app/profile">Review your current gallery</Link> before approving.</p>
  {busy ? <p role="status">Checking photo sharing…</p> : error ? <p role="status">Photos are unavailable. Nothing is shared here until access can be checked.</p> : state && !state.eligible ? <p>Photo sharing is not available. Conversation milestones and current disclosure enrollment are required for both of you.</p> : state && <>
   <p>{state.access ? 'You have both approved photo sharing.' : state.approved ? 'Your approval is saved. Photos remain hidden until sharing is authorized for both of you.' : 'Your photos are not approved for this conversation.'}</p>
   <button type="button" disabled={busy || !!retry} onClick={() => void load({ approve: !state.approved, revision: state.revision, version: state.version, id: crypto.randomUUID() })}>{state.approved ? 'Withdraw photo approval' : 'Approve sharing my current photos'}</button>
   {state.access && !pictures.length && <p>No photos are available to share yet.</p>}
  </>}
  {!busy && (error || retry) && <button type="button" onClick={() => void load(retry ?? undefined)}>{retry ? 'Retry same photo choice' : 'Check photo sharing'}</button>}
  {!busy && retry && <button type="button" onClick={() => { setRetry(null); void load() }}>Reload photo sharing</button>}
  {pictures.length > 0 && <div className="peer-photo-grid">{pictures.map((p, i) => <figure key={p.url}><img src={p.url} alt={`Shared photo ${i + 1}`} />{p.primary && <figcaption>Primary photo</figcaption>}</figure>)}</div>}
 </section>
}
