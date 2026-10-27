import { useEffect, useRef, useState } from 'react'
import { INTERESTS, INTERESTS_LIMIT } from './interests'
import type { InterestId, InterestSelection } from './interests'
import type { InterestsService } from './interests-service'
import './interests.css'
export function InterestsEditor({ service }: { service: InterestsService }) {
 const [saved, setSaved] = useState<InterestSelection | null>(null), [ids, setIds] = useState<InterestId[]>([])
 const [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState(''), [attempt, setAttempt] = useState(0)
 const alive = useRef(true), pending = useRef(false)
 useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
 useEffect(() => {
  let current = true
  void service.load().then(value => { if (current) { setSaved(value);setIds(value.ids) } }).catch(() => { if (current) setError('Interests are unavailable. Reload before editing.') })
  return () => { current = false }
 }, [service, attempt])
 return <section className="profile-section interests-editor" aria-label="Your interests">
  <h2>Interests & hobbies</h2><p className="auth-hint">Choose up to 8 things you enjoy. These can be shared at Level 1 only with disclosure enrollment.</p>
  {saved ? <form onSubmit={async event => {
   event.preventDefault();if (pending.current) return;pending.current = true;setBusy(true);setError('');setMessage('')
   try { const result = await service.save(ids, saved.revision);if (alive.current) { setSaved(result);setIds(result.ids);setMessage('Interests saved.') } }
   catch { if (alive.current) setError('Couldn’t confirm your save. Reload your saved interests before trying again.') }
   finally { pending.current = false;if (alive.current) setBusy(false) }
  }} aria-busy={busy}>
   <fieldset disabled={busy || !!error}><legend className="sr-only">Select interests</legend>
    <InterestFields ids={ids} change={update => { setIds(update); setMessage('') }} />
    <div className="profile-actions"><button className="auth-submit" type="submit">{busy ? 'Saving…' : 'Save interests'}</button><button className="profile-secondary" type="button" onClick={() => {setIds([]);setMessage('Choose Save interests to confirm removal.')}}>Clear selections</button></div>
    <p className="auth-hint">Clear selections edits this form only. Choose Save interests to remove your saved selections.</p>
   </fieldset>
  </form> : !error && <p className="auth-hint" role="status">Loading interests…</p>}
  {error && <><p className="auth-error" role="alert">{error}</p><button className="profile-secondary" type="button" disabled={busy} onClick={() => {setSaved(null);setIds([]);setError('');setMessage('');setAttempt(n => n + 1)}}>Reload interests</button></>}
  {message && <p className="auth-hint" role="status">{message}</p>}
 </section>
}

// Presentation shared by onboarding; enrollment is intentionally absent.
export function InterestFields({ ids, change }: { ids: InterestId[]; change: (update: (old: InterestId[]) => InterestId[]) => void }) {
 return <>
    <p className="auth-hint" role="status">{ids.length} / {INTERESTS_LIMIT} selected</p>
    {[...new Set(INTERESTS.map(item => item[2]))].map(group => <fieldset className="interest-group" key={group}><legend>{group}</legend><div className="interest-options">
     {INTERESTS.filter(item => item[2] === group).map(([id,label]) => <label key={id}><input type="checkbox" checked={ids.includes(id)} disabled={!ids.includes(id) && ids.length >= INTERESTS_LIMIT} onChange={() => { change(old => old.includes(id) ? old.filter(x => x !== id) : [...old,id]) }} /><span>{label}</span></label>)}
    </div></fieldset>)}
 </>
}
