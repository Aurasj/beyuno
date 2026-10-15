import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { supabase } from '../lib/supabase'
import { createProfileService } from '../onboarding/profile-service'
import { GENDERS, OnboardingError, characterCount, resumeStep, toDraft, validateStep } from '../onboarding/profile'
import type { ProfileDraft, ProfileErrors } from '../onboarding/profile'
import '../onboarding/onboarding.css'

const HEADINGS = ['What should we call you?', 'How do you identify?', 'Where are you based?', 'Tell us a little about yourself', 'A little introduction to you']
const SUPPORT = ['Just your first name. Let’s make this feel a little more personal.', 'Your identity, in your own terms. This is separate from who you’d like to meet.', 'Your city is enough. We don’t collect your exact address or GPS location.', 'A favorite ritual, a small joy, or what makes you, you. A few words are plenty.', 'Take a moment to check your answers before you begin.']
const errorMessage = (error: unknown) => error instanceof OnboardingError ? error.message : 'We couldn’t connect. Your current answers are still here. Check your connection and try again.'

export function OnboardingPage() {
  const { user } = useAuth()
  // A different account gets a fresh wizard, never another user's in-memory draft.
  return user ? <OnboardingWizard key={user.id} userId={user.id} /> : <p role="status">Checking your session…</p>
}

function OnboardingWizard({ userId }: { userId: string }) {
  const navigate = useNavigate()
  const service = useMemo(() => createProfileService(supabase, userId), [userId])
  const [draft, setDraft] = useState<ProfileDraft | null>(null)
  const [step, setStep] = useState(0)
  const [editing, setEditing] = useState(false)
  const [errors, setErrors] = useState<ProfileErrors>({})
  const [loadError, setLoadError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const pending = useRef(false)
  const mounted = useRef(true)
  const heading = useRef<HTMLHeadingElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const hasDraft = draft !== null

  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => {
    let active = true
    void service.load().then(profile => {
      if (!active) return
      if (profile.onboarding_completed_at !== null) { navigate('/app/today', { replace: true }); return }
      setDraft(toDraft(profile))
      setStep(resumeStep(profile))
      setEditing(false)
      setErrors({})
      setSaveError('')
      setSaved(true)
    }).catch(error => { if (active) setLoadError(errorMessage(error)) })
    return () => { active = false }
  }, [service, loadAttempt, navigate])
  useEffect(() => { heading.current?.focus() }, [step, hasDraft])
  useEffect(() => {
    const first = Object.keys(errors)[0]
    if (first === 'gender') form.current?.querySelector<HTMLInputElement>('input[name="gender"]')?.focus()
    else if (first) (form.current?.elements.namedItem(first) as HTMLInputElement | null)?.focus?.()
  }, [errors])

  function change<K extends keyof ProfileDraft>(field: K, value: ProfileDraft[K]) {
    setDraft(previous => previous ? { ...previous, [field]: value } : previous)
    setErrors({})
    setSaveError('')
    setSaved(false)
  }
  function goBack() {
    if (pending.current) return
    setErrors({}); setSaveError('')
    if (editing) { setStep(4); setEditing(false) }
    else setStep(value => Math.max(0, value - 1))
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft || pending.current) return
    const validation = validateStep(draft, step)
    setErrors(validation)
    setSaveError('')
    if (Object.keys(validation).length) {
      if (step === 4) {
        const invalidStep = [0, 1, 2, 3].find(index => Object.keys(validateStep(draft, index)).length) ?? 0
        setStep(invalidStep); setEditing(true)
      }
      return
    }
    pending.current = true
    setBusy(true)
    try {
      if (step === 4) {
        await service.complete(draft)
        if (mounted.current) navigate('/app/disclosure', { replace: true })
      } else {
        const profile = await service.save(draft, step)
        if (!mounted.current) return
        // Normalize only the saved field; preserve unsaved edits on other steps.
        const persisted = toDraft(profile)
        setDraft(previous => previous ? { ...previous,
          ...(step === 0 ? { first_name: persisted.first_name } :
            step === 1 ? { gender: persisted.gender, gender_custom: persisted.gender_custom } :
            step === 2 ? { city: persisted.city } : { bio: persisted.bio }),
        } : previous)
        setSaved(true)
        setStep(editing ? 4 : step + 1)
        setEditing(false)
      }
    } catch (error) {
      if (mounted.current) setSaveError(errorMessage(error))
    } finally {
      pending.current = false
      if (mounted.current) setBusy(false)
    }
  }
  function inlineError(field: keyof ProfileDraft) {
    return errors[field] ? <p className="auth-error" id={`${field}-error`} role="alert">{errors[field]}</p> : null
  }
  function description(field: keyof ProfileDraft) {
    return errors[field] ? `${field}-error` : undefined
  }

  if (!draft) return <div className="onboarding">
    <h1>Let’s get to know you</h1>
    {loadError ? <><p className="auth-error" role="alert">{loadError}</p><button className="auth-submit mt-6" type="button" onClick={() => { setLoadError(''); setLoadAttempt(value => value + 1) }}>Try loading again</button></> : <p className="auth-copy" role="status">Loading your saved profile…</p>}
  </div>

  const genderLabel = draft.gender === 'self_describe' ? draft.gender_custom : GENDERS.find(item => item.value === draft.gender)?.label ?? 'Not selected'
  return <div className="onboarding">
    <div className="onboarding-progress"><span>YOUR INTRODUCTION</span><span>Step {step + 1} of 5</span></div>
    <progress aria-label="Onboarding progress" max={5} value={step + 1} />
    <h1 ref={heading} tabIndex={-1}>{HEADINGS[step]}</h1>
    <p className="auth-subtitle">{SUPPORT[step]}</p>
    <form ref={form} className="auth-form" noValidate onSubmit={submit} aria-busy={busy}>
      <fieldset className="auth-fields" disabled={busy}>
        <legend className="sr-only">{HEADINGS[step]}</legend>
        {step === 0 && <div>
          <label className="auth-label" htmlFor="first_name">First name</label>
          <input className="auth-input" id="first_name" name="first_name" autoComplete="given-name" required value={draft.first_name} onChange={event => change('first_name', event.target.value)} aria-invalid={!!errors.first_name} aria-describedby={description('first_name')} />
          <p className="auth-hint">1–50 characters. No surname needed.</p>{inlineError('first_name')}
        </div>}
        {step === 1 && <>
          <div className="onboarding-options" role="radiogroup" aria-label="Gender identity" aria-required="true" aria-invalid={!!errors.gender} aria-describedby={description('gender')}>
            {GENDERS.map(item => <label className="onboarding-option" key={item.value}>
              <input type="radio" name="gender" value={item.value} checked={draft.gender === item.value} onChange={() => change('gender', item.value)} required />
              <span>{item.label}</span>
            </label>)}
          </div>{inlineError('gender')}
          {draft.gender === 'self_describe' && <div>
            <label className="auth-label" htmlFor="gender_custom">In your own words</label>
            <input className="auth-input" id="gender_custom" name="gender_custom" required value={draft.gender_custom} onChange={event => change('gender_custom', event.target.value)} aria-invalid={!!errors.gender_custom} aria-describedby={description('gender_custom')} />
            <p className="auth-hint">1–100 characters.</p>{inlineError('gender_custom')}
          </div>}
        </>}
        {step === 2 && <div>
          <label className="auth-label" htmlFor="city">City</label>
          <input className="auth-input" id="city" name="city" autoComplete="address-level2" required value={draft.city} onChange={event => change('city', event.target.value)} aria-invalid={!!errors.city} aria-describedby={description('city')} />
          <p className="auth-hint">1–100 characters. Just the city you call home.</p>{inlineError('city')}
        </div>}
        {step === 3 && <div>
          <label className="auth-label" htmlFor="bio">A little about you <span className="text-stone-400">(optional)</span></label>
          <textarea className="auth-input" id="bio" name="bio" rows={6} placeholder="My ideal Sunday starts with…" value={draft.bio} onChange={event => change('bio', event.target.value)} aria-invalid={!!errors.bio} aria-describedby={`bio-count${errors.bio ? ' bio-error' : ''}`} />
          <p className="auth-hint onboarding-counter" id="bio-count">{characterCount(draft.bio)} / 500 characters</p>{inlineError('bio')}
        </div>}
        {step === 4 && <>
          <dl className="onboarding-review">
            {[['First name', draft.first_name], ['Gender', genderLabel], ['City', draft.city], ['Bio', draft.bio || 'No bio added yet']].map(([label, value], index) => <div className="onboarding-review-row" key={label}>
              <div><dt>{label}</dt><dd>{value}</dd></div>
              <button className="onboarding-edit" type="button" aria-label={`Edit ${label.toLowerCase()}`} onClick={() => { setEditing(true); setStep(index); setErrors({}); setSaveError('') }}>Edit</button>
            </div>)}
          </dl>
          <p className="auth-hint">Completing your profile saves this introduction and finishes account setup. One person. One day. No swiping.</p>
        </>}
        {saveError && <div><p className="auth-error" role="alert">{saveError}</p><button className="onboarding-edit" type="button" onClick={() => { setDraft(null); setSaveError(''); setLoadAttempt(value => value + 1) }}>Reload saved answers</button><p className="auth-hint">Reloading discards changes that have not been saved.</p></div>}
        <div className="onboarding-nav">
          {(step > 0 || editing) && <button className="onboarding-secondary" type="button" onClick={goBack}>{editing ? 'Review' : 'Back'}</button>}
          <button className="auth-submit" type="submit" disabled={busy}>{busy ? step === 4 ? 'Completing…' : 'Saving…' : step === 4 ? 'Complete profile' : editing ? 'Save and review' : 'Continue'}</button>
        </div>
      </fieldset>
      <p className="auth-hint" role="status">{busy ? 'Saving securely. Please wait.' : saved ? 'Your last submitted answers are saved.' : 'Your changes will be saved when you continue.'}</p>
    </form>
  </div>
}
