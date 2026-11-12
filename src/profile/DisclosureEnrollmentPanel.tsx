import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { interestLabel } from './interests'
import { romanianDisclosureNotice } from './disclosure-notice-ro'
import type { DisclosureEnrollmentService, DisclosureNoticeBundle } from './disclosure-enrollment-service'
import '../profile/profile.css'
import './interests.css'
export function DisclosureEnrollmentPanel({ service }: { service: DisclosureEnrollmentService }) {
 const [bundle,setBundle]=useState<DisclosureNoticeBundle | null>(null),[checked,setChecked]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[attempt,setAttempt]=useState(0)
 const epoch=useRef(0),pending=useRef(false),alive=useRef(true)
 useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
 useEffect(()=>{
  const current=++epoch.current
  let relevant=true
  void service.load().then(value=>{romanianDisclosureNotice(value);if(relevant&&current===epoch.current&&alive.current)setBundle(value)}).catch(()=>{if(relevant&&current===epoch.current&&alive.current)setError('Disclosure settings are unavailable. Reload to check your current choice.')})
  return()=>{relevant=false}
 },[service,attempt])
 useEffect(()=>{
  const focus=()=>{if(document.visibilityState==='visible'&&!pending.current){setBundle(null);setChecked(false);setError('');setAttempt(n=>n+1)}}
  window.addEventListener('focus',focus);return()=>window.removeEventListener('focus',focus)
 },[])
 async function act(withdraw: boolean) {
  if (pending.current || !bundle || !withdraw && !checked) return
  pending.current=true;setBusy(true);setError('');setChecked(false)
  const current=epoch.current
  try {
   if(withdraw)await service.withdraw();else await service.enroll(bundle,crypto.randomUUID())
   // A durable old receipt is not proof of CURRENT enrollment. Always reload.
   if(alive.current&&current===epoch.current){setBundle(null);setAttempt(n=>n+1)}
  } catch {
   if(alive.current&&current===epoch.current){setBundle(null);setError('Couldn’t confirm your choice. Reload to check before trying again.')}
  } finally {pending.current=false;if(alive.current)setBusy(false)}
 }
 return <section className="my-profile disclosure-enrollment" aria-label="Automatic profile disclosure" aria-busy={busy || !bundle && !error}>
  <h1>Getting to know each other</h1>
  {!bundle ? <><p className={error?'auth-error':'auth-copy'} role={error?'alert':'status'}>{error||'Loading your disclosure notice and profile preview…'}</p>{error&&<button className="profile-secondary" type="button" disabled={busy} onClick={()=>{setError('');setAttempt(n=>n+1)}}>Reload disclosure settings</button>}</> : <>
   <p className="auth-subtitle">{bundle.enrollment.active?'Automatic disclosure is on.':'Automatic disclosure is off. Your choice is optional.'}</p>
   <section className="profile-section" aria-label="Disclosure notice"><h2>{bundle.notice.title}</h2>
    <div className="disclosure-notice-copy">{bundle.notice.paragraphs.map(text=><p className="auth-copy" key={text}>{text}</p>)}</div>
    <details lang="ro"><summary>Română — notificarea și alegerea</summary><h3>{romanianDisclosureNotice(bundle).title}</h3>{romanianDisclosureNotice(bundle).paragraphs.map(text=><p key={text}>{text}</p>)}<p>{romanianDisclosureNotice(bundle).choice}</p><p>{romanianDisclosureNotice(bundle).pause}</p></details><h3>Conversation milestones</h3>
    <ol className="disclosure-milestones">{bundle.notice.milestones.map(m=><li key={m.level}><strong>Level {m.level} · {m.total} qualifying messages, at least {m.each} each</strong><p>{m.fields}</p></li>)}</ol>
    <div className="disclosure-pause"><h3>Pausing and withdrawing are different</h3><p className="auth-hint">{bundle.notice.pause}</p></div><p className="auth-hint">This choice is separate from accepting the Terms and reading the Privacy Policy. Sensitive dating-preference consent is also a distinct, purpose-specific choice.</p>
   </section>
   <section className="profile-section" aria-label="Your disclosure preview"><h2>Review what may be shared</h2>
    <p className="auth-hint">You can edit your profile before making this choice.</p>
    <dl><div><dt>Level 1 · Interests</dt><dd>{bundle.preview.interests?.length?bundle.preview.interests.map(interestLabel).join(', '):'No interests selected'}</dd></div>
     <div><dt>Level 2 · First name and age</dt><dd>{bundle.preview.first_name??'First name not provided'}{bundle.preview.age!==undefined?` · ${bundle.preview.age}`:''}</dd></div>
     <div><dt>Level 3 · Biography</dt><dd className="profile-bio">{bundle.preview.bio??'No biography provided'}</dd></div>
     <div><dt>Level 4 · Photographs</dt><dd>Locked. Separate mutual approval will be required.</dd></div></dl>
    <Link className="auth-back" to="/app/profile">Edit your profile and interests</Link>
    <button className="profile-secondary" type="button" disabled={busy} onClick={()=>{setBundle(null);setChecked(false);setError('');setAttempt(n=>n+1)}}>Refresh notice and preview</button>
   </section>
   {bundle.enrollment.active?<section className="profile-section disclosure-withdrawal" aria-label="Withdraw disclosure"><h2>Withdraw automatic disclosure</h2><p className="auth-copy">Withdraw to stop future authorized disclosure. This does not erase messages or information already seen.</p><button className="profile-secondary" type="button" disabled={busy} onClick={()=>void act(true)}>{busy?'Withdrawing…':'Withdraw disclosure enrollment'}</button></section>:<>
    {!bundle.eligible&&<p className="auth-notice">Complete your adult profile before enrolling. If your account is restricted, enrollment is unavailable.</p>}
    <form onSubmit={event=>{event.preventDefault();void act(false)}}><fieldset className="auth-fields" disabled={busy||!bundle.eligible}>
     <label className="disclosure-choice"><input type="checkbox" checked={checked} onChange={event=>setChecked(event.target.checked)} /><span>{bundle.notice.choice}</span></label>
     <button className="auth-submit" type="submit" disabled={!checked||busy||!bundle.token}>{busy?'Confirming…':bundle.enrollment.revoked_at?'Enroll again with this notice':'Choose automatic profile disclosure'}</button>
    </fieldset></form>
   </>}
  </>}
  {bundle&&!bundle.enrollment.active&&<p className="auth-hint">You can explore Beyuno without enrolling in automatic profile disclosure. You’ll need to complete enrollment before you can take part in daily matching.</p>}
  {bundle&&!bundle.enrollment.active&&<Link className="auth-back" to="/app/today">Skip disclosure for now</Link>}
 </section>
}
