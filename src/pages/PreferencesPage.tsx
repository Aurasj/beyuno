import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { supabase } from '../lib/supabase'
import { GENDERS } from '../onboarding/profile'
import { INTENTIONS, MIN_AGE, MAX_AGE, validatePreferences } from '../preferences/preferences'
import type { Preferences, PreferenceErrors } from '../preferences/preferences'
import { createPreferencesService } from '../preferences/preferences-service'
import { PreferenceConsentPanel } from '../privacy/PreferenceConsentPanel'
import '../preferences/preferences.css'

export function PreferencesPage({ summary = false }: { summary?: boolean }) {
  const { user, isLoading, error, recovery } = useAuth()
  if (!user || isLoading || error || recovery === 'active' || recovery === 'blocked') return <p role="status">Checking your session…</p>
  return <PreferenceConsentPanel key={user.id} userId={user.id}><PreferencesContent userId={user.id} summary={summary} /></PreferenceConsentPanel>
}

function PreferencesContent({ userId, summary }: { userId: string; summary: boolean }) {
  const service = useMemo(() => createPreferencesService(supabase, userId), [userId])
  const [draft, setDraft] = useState<Preferences | null>(null)
  const [configured, setConfigured] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [errors, setErrors] = useState<PreferenceErrors>({})
  const [saveError, setSaveError] = useState(false)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const pending = useRef(false)
  const mounted = useRef(true)
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => {
    let active = true
    void service.load().then(value => {
      if (!active) return
      setConfigured(value !== null)
      setDraft(value ?? { preferred_genders: [], min_age: MIN_AGE, max_age: 99, relationship_intention: 'figuring_out' })
    }).catch(() => { if (active) setLoadError(true) })
    return () => { active = false }
  }, [service, attempt])
  useEffect(() => {
    const field = Object.keys(errors)[0]
    if (field) form.current?.querySelector<HTMLElement>(`[name="${field}"]`)?.focus()
  }, [errors])
  function change<K extends keyof Preferences>(field: K, value: Preferences[K]) {
    setDraft(previous => previous ? { ...previous, [field]: value } : previous)
    setErrors({}); setSaved(false); setSaveError(false)
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft || pending.current) return
    const validation = validatePreferences(draft)
    setErrors(validation); setSaveError(false); setSaved(false)
    if (Object.keys(validation).length) return
    pending.current = true; setBusy(true)
    try {
      const result = await service.save(draft)
      if (mounted.current) { setDraft(result); setConfigured(true); setSaved(true) }
    } catch { if (mounted.current) setSaveError(true) }
    finally { pending.current = false; if (mounted.current) setBusy(false) }
  }
  const heading = <h1>{summary ? 'Today' : 'Dating Preferences'}</h1>
  if (!draft) return <>{heading}{loadError ? <><p className="auth-error" role="alert">We couldn’t load your preferences. Check your connection and try again.</p><button className="auth-submit mt-6" type="button" onClick={() => { setLoadError(false); setAttempt(value => value + 1) }}>Try again</button></> : <p className="auth-copy" role="status">Loading your preferences…</p>}</>
  if (summary) return <>{heading}<p className="auth-subtitle">One person. One day. No swiping.</p>
    <div className="auth-notice"><h2>{configured ? 'Your preferences are saved' : 'Who would you like to meet?'}</h2><p className="auth-copy">{configured ? 'You can update them any time. Matching isn’t available yet; there is no match to show today.' : 'Set your dating preferences before your first match. Your profile is complete, and you can keep exploring your account.'}</p></div>
    <Link className="auth-back" to="/app/preferences">{configured ? 'Edit dating preferences' : 'Set dating preferences'}</Link>
    <nav className="preferences-links" aria-label="Your account"><Link to="/app/chat">Conversation</Link><Link to="/app/profile">My Profile</Link><Link to="/app/settings">Settings</Link></nav>
  </>
  return <div className="preferences profile-design">{heading}<p className="auth-subtitle">What feels right for you? These preferences are separate from your profile. There are no location limits.</p>
    <form ref={form} className="auth-form" noValidate onSubmit={submit} aria-busy={busy}>
      <fieldset className="auth-fields" disabled={busy}><legend className="sr-only">Dating preferences</legend>
        <PreferenceFields draft={draft} errors={errors} change={change} />
        {saveError && <p className="auth-error" role="alert">We couldn’t save your preferences. Your edits are still here. Check your connection and try saving again. If your session expired, log in again.</p>}
        <p lang="en" className="auth-hint">Preferences apply to future rounds, not existing conversations. Manage participation on Today. Sensitive-preference consent, disclosure enrollment and photo approval are separate choices.</p>
        <button className="auth-submit" type="submit">{busy ? 'Saving…' : 'Save preferences'}</button>
      </fieldset>
      <p className="auth-hint" role="status">{busy ? 'Saving your preferences…' : saved ? 'Your preferences have been saved.' : ''}</p>
    </form>
  </div>
}

// Shared presentation only; callers retain their existing validators and services.
export function PreferenceFields({ draft, errors, change }: {
  draft: Preferences; errors: PreferenceErrors;
  change: <K extends keyof Preferences>(field: K, value: Preferences[K]) => void
}) {
  function error(field: keyof Preferences) {
    return errors[field] ? <p id={`${field}-error`} className="auth-error" role="alert">{errors[field]}</p> : null
  }
  return <>
        <fieldset className="preferences-group" aria-describedby={errors.preferred_genders ? 'preferred_genders-error' : undefined}>
          <legend className="auth-label">Who would you like to meet?</legend><p className="auth-hint">Choose one or more gender categories.</p>
          {GENDERS.map(item => <label className={`preference-option${draft.preferred_genders.includes(item.value) ? ' is-selected' : ''}`} key={item.value}>
            <input type="checkbox" name="preferred_genders" value={item.value} checked={draft.preferred_genders.includes(item.value)} aria-invalid={!!errors.preferred_genders} onChange={event => change('preferred_genders', event.target.checked ? [...draft.preferred_genders, item.value] : draft.preferred_genders.filter(value => value !== item.value))} />
            <span>{item.value === 'self_describe' ? 'Self-described gender' : item.value === 'prefer_not_to_say' ? 'Gender not disclosed' : item.label}</span>
          </label>)}{error('preferred_genders')}
          <p className="auth-hint">Matching requires both people to explicitly select each other’s gender category.</p>
        </fieldset>
        <fieldset className="preferences-group"><legend className="auth-label">Preferred age range</legend><div className="preferences-ages">
          {(['min_age', 'max_age'] as const).map(field => <div key={field}><label className="auth-label" htmlFor={field}>{field === 'min_age' ? 'Minimum age' : 'Maximum age'}</label><input className="auth-input" id={field} name={field} type="number" inputMode="numeric" min={MIN_AGE} max={MAX_AGE} step={1} required value={Number.isNaN(draft[field]) ? '' : draft[field]} onChange={event => change(field, event.target.value === '' ? NaN : Number(event.target.value))} aria-invalid={!!errors[field]} aria-describedby={errors[field] ? `${field}-error` : 'age-hint'} />{error(field)}</div>)}
        </div><p className="auth-hint" id="age-hint">Ages 18–120, including both ends of your range.</p></fieldset>
        <fieldset className="preferences-group" aria-describedby={errors.relationship_intention ? 'relationship_intention-error' : undefined}><legend className="auth-label">What are you looking for?</legend>
          {INTENTIONS.map(item => <label className={`preference-option${draft.relationship_intention === item.value ? ' is-selected' : ''}`} key={item.value}><input type="radio" name="relationship_intention" value={item.value} checked={draft.relationship_intention === item.value} required onChange={() => change('relationship_intention', item.value)} /><span>{item.label}<small>{item.description}</small></span></label>)}{error('relationship_intention')}
        </fieldset>
  </>
}
