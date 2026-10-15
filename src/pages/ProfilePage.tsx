import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { supabase } from '../lib/supabase'
import { GENDERS, characterCount, stepPatch, toDraft, validateStep } from '../onboarding/profile'
import type { ProfileDraft, ProfileErrors, SavedProfile } from '../onboarding/profile'
import { createAccountProfileService } from '../profile/profile-service'
import { createInterestsService } from '../profile/interests-service'
import { InterestsEditor } from '../profile/InterestsEditor'
import { createPhotoService } from '../profile/photo-service'
import { PhotoManager } from '../profile/PhotoManager'
import '../profile/profile.css'

export function ProfilePage() {
  const { user, isLoading, error, recovery } = useAuth()
  return user && !isLoading && !error && recovery !== 'active' && recovery !== 'blocked'
    ? <AccountProfile key={user.id} userId={user.id} />
    : <p role="status">Checking your session…</p>
}

function AccountProfile({ userId }: { userId: string }) {
  const service = useMemo(() => createAccountProfileService(supabase, userId), [userId])
  const interests = useMemo(() => createInterestsService(supabase, userId), [userId])
  const photos = useMemo(() => createPhotoService(supabase, userId), [userId])
  const [profile, setProfile] = useState<SavedProfile | null>(null)
  const [draft, setDraft] = useState<ProfileDraft | null>(null)
  const [editing, setEditing] = useState(false)
  const [errors, setErrors] = useState<ProfileErrors>({})
  const [loadError, setLoadError] = useState(false)
  const [saveError, setSaveError] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [attempt, setAttempt] = useState(0)
  const pending = useRef(false)
  const mounted = useRef(true)
  const heading = useRef<HTMLHeadingElement>(null)
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => {
    let active = true
    void service.load().then(saved => {
      if (active) { setProfile(saved); setDraft(toDraft(saved)) }
    }).catch(() => { if (active) setLoadError(true) })
    return () => { active = false }
  }, [service, attempt])
  useEffect(() => { heading.current?.focus() }, [editing, profile])
  useEffect(() => {
    const first = Object.keys(errors)[0]
    if (first) (form.current?.elements.namedItem(first) as HTMLElement | null)?.focus?.()
  }, [errors])

  function change(field: keyof ProfileDraft, value: string) {
    setDraft(previous => previous ? { ...previous, [field]: value } : previous)
    setErrors({}); setSaveError(false); setStatus('')
  }
  function cancel() {
    if (pending.current || !profile) return
    setDraft(toDraft(profile)); setEditing(false); setErrors({}); setSaveError(false); setStatus('Changes discarded.')
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current || !draft || !profile) return
    const validation = validateStep(draft, 4)
    setErrors(validation); setSaveError(false); setStatus('')
    if (Object.keys(validation).length) return
    if (JSON.stringify(stepPatch(draft, 4)) === JSON.stringify(stepPatch(toDraft(profile), 4))) {
      setDraft(toDraft(profile)); setEditing(false); setStatus('No changes to save.'); return
    }
    pending.current = true; setBusy(true)
    try {
      const saved = await service.save(draft)
      if (!mounted.current) return
      setProfile(saved); setDraft(toDraft(saved)); setEditing(false); setStatus('Your profile has been updated.')
    } catch {
      if (mounted.current) setSaveError(true)
    } finally {
      pending.current = false
      if (mounted.current) setBusy(false)
    }
  }
  function inlineError(field: keyof ProfileDraft) {
    return errors[field] ? <p className="auth-error" role="alert" id={`${field}-error`}>{errors[field]}</p> : null
  }
  function textField(field: 'first_name' | 'gender_custom' | 'city', label: string, hint: string) {
    return <div><label className="auth-label" htmlFor={field}>{label}</label>
      <input className="auth-input" id={field} name={field} autoComplete={field === 'first_name' ? 'given-name' : field === 'city' ? 'address-level2' : 'off'} required value={draft?.[field] ?? ''} onChange={e => change(field, e.target.value)} aria-invalid={!!errors[field]} aria-describedby={`${field}-hint${errors[field] ? ` ${field}-error` : ''}`} />
      <p className="auth-hint" id={`${field}-hint`}>{hint}</p>{inlineError(field)}</div>
  }
  const back = <Link className="auth-back" to="/app/today">Back to Today</Link>
  if (!profile || !draft) return <div className="my-profile">
    <h1>My Profile</h1>
    {loadError ? <><p className="auth-error" role="alert">We couldn’t load your profile. Check your connection and try again. If your profile is missing, contact the app developer.</p><button className="auth-submit mt-6" type="button" onClick={() => { setLoadError(false); setAttempt(value => value + 1) }}>Try again</button></> : <p className="auth-copy" role="status">Loading your profile…</p>}
    {back}
  </div>
  const gender = profile.gender === 'self_describe' ? profile.gender_custom : GENDERS.find(item => item.value === profile.gender)?.label
  return <div className="my-profile">
    <h1 ref={heading} tabIndex={-1}>{editing ? 'Edit Profile' : 'My Profile'}</h1>
    <p className="auth-subtitle">Your private account overview. A little introduction, in your own words.</p>
    {editing ? <form ref={form} className="auth-form" noValidate onSubmit={save} aria-busy={busy}>
      <fieldset className="auth-fields" disabled={busy}>
        <legend className="sr-only">Edit your profile</legend>
        {textField('first_name', 'First name', '1–50 characters.')}
        <div><label className="auth-label" htmlFor="gender">Gender identity</label>
          <select className="auth-input" id="gender" name="gender" required value={draft.gender} onChange={e => change('gender', e.target.value)} aria-invalid={!!errors.gender} aria-describedby={errors.gender ? 'gender-error' : undefined}>
            <option value="" disabled>Choose how you identify</option>{GENDERS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>{inlineError('gender')}</div>
        {draft.gender === 'self_describe' && textField('gender_custom', 'In your own words', '1–100 characters.')}
        {textField('city', 'City', '1–100 characters. Just your city, not your address.')}
        <div><label className="auth-label" htmlFor="bio">About Me (optional)</label>
          <textarea className="auth-input" id="bio" name="bio" rows={5} value={draft.bio} onChange={e => change('bio', e.target.value)} aria-invalid={!!errors.bio} aria-describedby={`bio-count${errors.bio ? ' bio-error' : ''}`} />
          <p className="auth-hint" id="bio-count">{characterCount(draft.bio)} / 500 characters</p>{inlineError('bio')}</div>
        {saveError && <p className="auth-error" role="alert">We couldn’t save your profile. Your edits are still here. Check your connection and try Save Changes again. If your session expired, log in again.</p>}
        <div className="profile-actions"><button className="auth-submit" type="submit">{busy ? 'Saving…' : 'Save Changes'}</button><button className="profile-secondary" type="button" onClick={cancel}>Cancel</button></div>
      </fieldset>
    </form> : <>
      <div className="profile-summary"><span className="profile-avatar" aria-hidden="true">{Array.from(profile.first_name?.trim() || '?')[0].toLocaleUpperCase()}</span><div><p className="profile-name">{profile.first_name}</p><p className="auth-hint">{profile.city}</p></div></div>
      <section className="profile-section" aria-labelledby="personal-details"><h2 id="personal-details">Personal details</h2><dl><div><dt>First name</dt><dd>{profile.first_name}</dd></div><div><dt>Gender identity</dt><dd>{gender || 'Not provided'}</dd></div><div><dt>City</dt><dd>{profile.city}</dd></div></dl></section>
      <section className="profile-section" aria-labelledby="about-me"><h2 id="about-me">About Me</h2><p className="profile-bio">{profile.bio || 'No bio added yet. A few words can say a lot.'}</p></section>
      <button className="auth-submit mt-6" type="button" onClick={() => { setEditing(true); setStatus('') }}>Edit Profile</button>
    </>}
    <p className="auth-hint" role="status">{busy ? 'Saving your changes…' : status}</p>
    <InterestsEditor service={interests} />
    <PhotoManager service={photos} />
    {back}
  </div>
}
