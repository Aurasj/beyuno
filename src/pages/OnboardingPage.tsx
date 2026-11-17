import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { supabase } from '../lib/supabase'
import { createProfileService } from '../onboarding/profile-service'
import { GENDERS, OnboardingError, characterCount, resumeStep, toDraft, validateStep } from '../onboarding/profile'
import type { ProfileDraft, ProfileErrors } from '../onboarding/profile'
import { createInterestsService } from '../profile/interests-service'
import { InterestFields } from '../profile/InterestsEditor'
import type { InterestId, InterestSelection } from '../profile/interests'
import { createPreferencesService } from '../preferences/preferences-service'
import { MIN_AGE, validatePreferences } from '../preferences/preferences'
import type { Preferences, PreferenceErrors } from '../preferences/preferences'
import { PreferenceFields } from './PreferencesPage'
import { PreferenceConsentPanel } from '../privacy/PreferenceConsentPanel'
import '../onboarding/onboarding.css'
import '../profile/profile-design.css'

const HEADINGS = ['About You', 'Interests & About', 'Dating Preferences']
const errorMessage = (error: unknown) => error instanceof OnboardingError ? error.message : 'We couldn’t confirm your save. Your current answers are still here. Reload saved answers before retrying an uncertain request.'

export function OnboardingPage() {
  const { user } = useAuth()
  return user ? <OnboardingWizard key={user.id} userId={user.id} /> : <p role="status">Checking your session…</p>
}

function OnboardingWizard({ userId }: { userId: string }) {
  const navigate = useNavigate()
  const service = useMemo(() => createProfileService(supabase, userId), [userId])
  const interests = useMemo(() => createInterestsService(supabase, userId), [userId])
  const preferences = useMemo(() => createPreferencesService(supabase, userId), [userId])
  const [draft, setDraft] = useState<ProfileDraft | null>(null), [step, setStep] = useState(0)
  const [errors, setErrors] = useState<ProfileErrors>({}), [prefErrors, setPrefErrors] = useState<PreferenceErrors>({})
  const [selection, setSelection] = useState<InterestSelection | null>(null), [ids, setIds] = useState<InterestId[]>([])
  const [pref, setPref] = useState<Preferences | null>(null), [savedPref, setSavedPref] = useState<Preferences | null>(null)
  const [interestError, setInterestError] = useState(false), [prefError, setPrefError] = useState(false)
  const [loadError, setLoadError] = useState(''), [saveError, setSaveError] = useState(''), [busy, setBusy] = useState(false)
  const [attempt, setAttempt] = useState(0), [saved, setSaved] = useState(false)
  const [preferenceConsent,setPreferenceConsent]=useState(false)
  const pending = useRef(false), mounted = useRef(true)
  const heading = useRef<HTMLHeadingElement>(null), form = useRef<HTMLFormElement>(null)
  const hasDraft = draft !== null
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => {
    let active = true
    void service.load().then(profile => {
      if (!active) return
      if (profile.onboarding_completed_at !== null) { navigate('/app/today', { replace: true }); return }
      const originalStep = resumeStep(profile)
      setDraft(toDraft(profile)); setStep(originalStep < 3 ? 0 : originalStep === 3 ? 1 : 2); setSaved(true)
    }).catch(error => { if (active) setLoadError(errorMessage(error)) })
    void interests.load().then(value => { if (active) { setSelection(value); setIds(value.ids) } }).catch(() => { if (active) setInterestError(true) })
    void preferences.load().then(value => {
      if (active) { setSavedPref(value); setPref(value ?? { preferred_genders: [], min_age: MIN_AGE, max_age: 99, relationship_intention: 'figuring_out' }) }
    }).catch(() => { if (active) setPrefError(true) })
    return () => { active = false }
  }, [service, interests, preferences, attempt, navigate])
  useEffect(() => { heading.current?.focus() }, [step, hasDraft])
  useEffect(() => {
    const field = Object.keys(errors)[0] ?? Object.keys(prefErrors)[0]
    if (field) form.current?.querySelector<HTMLElement>(`[name="${field}"]`)?.focus()
  }, [errors, prefErrors])

  function change<K extends keyof ProfileDraft>(field: K, value: ProfileDraft[K]) {
    setDraft(previous => previous ? { ...previous, [field]: value } : previous)
    setErrors({}); setSaveError(''); setSaved(false)
  }
  function changePreference<K extends keyof Preferences>(field: K, value: Preferences[K]) {
    setPref(previous => previous ? { ...previous, [field]: value } : previous)
    setPrefErrors({}); setSaveError(''); setSaved(false)
  }
  function back() { if (!pending.current) { setStep(n => Math.max(0, n - 1)); setErrors({}); setPrefErrors({}); setSaveError('') } }
  function reload() {
    setDraft(null); setSelection(null); setPref(null); setInterestError(false); setPrefError(false)
    setLoadError(''); setSaveError(''); setErrors({}); setPrefErrors({}); setAttempt(n => n + 1)
  }
  async function submit(event?: FormEvent<HTMLFormElement>, defer = false) {
    event?.preventDefault()
    if (!draft || pending.current) return
    const validation = step === 0 ? { ...validateStep(draft, 0), ...validateStep(draft, 1), ...validateStep(draft, 2) } : validateStep(draft, step === 1 ? 3 : 4)
    setErrors(validation); setSaveError('')
    if (Object.keys(validation).length) { if (step === 2) setStep(Object.keys(validateStep(draft, 3)).length ? 1 : 0); return }
    if (step === 1 && !defer && !selection || step === 2 && !defer && preferenceConsent && (!pref || prefError)) return
    if (step === 2 && !defer && preferenceConsent && pref) {
      const validation = validatePreferences(pref); setPrefErrors(validation)
      if (Object.keys(validation).length) return
    }
    pending.current = true; setBusy(true)
    try {
      if (step === 0) {
        // Original narrow field patches, in original order. Partial saves stay
        // durable; a later failure must not claim the entire step was rolled back.
        for (const index of [0, 1, 2]) {
          if (!mounted.current) return
          const persisted = toDraft(await service.save(draft, index))
          if (!mounted.current) return
          setDraft(previous => previous ? { ...previous, ...(index === 0 ? { first_name: persisted.first_name } : index === 1 ? { gender: persisted.gender, gender_custom: persisted.gender_custom } : { city: persisted.city }) } : previous)
        }
      } else if (step === 1) {
        const persisted = await service.save(draft, 3)
        if (!mounted.current) return
        setDraft(previous => previous ? { ...previous, bio: persisted.bio ?? '' } : previous)
        if (!defer && selection) {
          try {
            const result = await interests.save(ids, selection.revision)
            if (!mounted.current) return
            setSelection(result); setIds(result.ids)
          } catch { if (mounted.current) { setSelection(null); setInterestError(true) }; throw new Error('interests_unconfirmed') }
        }
      } else {
        if (!defer && preferenceConsent && pref && JSON.stringify(pref) !== JSON.stringify(savedPref)) {
          try {
            const result = await preferences.save(pref)
            if (!mounted.current) return
            setPref(result); setSavedPref(result)
          } catch { if (mounted.current) setPrefError(true); throw new Error('preferences_unconfirmed') }
        }
        if (!mounted.current) return
        await service.complete(draft)
        if (mounted.current) navigate('/app/disclosure', { replace: true })
        return
      }
      if (mounted.current) { setStep(n => n + 1); setSaved(true) }
    } catch (error) { if (mounted.current) setSaveError(errorMessage(error)) }
    finally { pending.current = false; if (mounted.current) setBusy(false) }
  }
  function textField(field: 'first_name' | 'gender_custom' | 'city', label: string, hint: string) {
    return <div><label className="auth-label" htmlFor={field}>{label}</label>
      <input className="auth-input" id={field} name={field} required autoComplete={field === 'first_name' ? 'given-name' : field === 'city' ? 'address-level2' : 'off'} value={draft?.[field] ?? ''} onChange={e => change(field, e.target.value)} aria-invalid={!!errors[field]} aria-describedby={`${field}-hint${errors[field] ? ` ${field}-error` : ''}`} />
      <p className="auth-hint" id={`${field}-hint`}>{hint}</p>{inlineError(field)}</div>
  }
  function inlineError(field: keyof ProfileDraft) { return errors[field] ? <p className="auth-error" id={`${field}-error`} role="alert">{errors[field]}</p> : null }
  if (!draft) return <div className="onboarding profile-design"><h1>Let’s get to know you</h1>
    {loadError ? <><p className="auth-error" role="alert">{loadError}</p><button className="auth-submit mt-6" type="button" onClick={reload}>Try loading again</button></> : <p className="auth-copy" role="status">Loading your saved profile…</p>}
  </div>
  return <div className="onboarding profile-design">
    <div className="onboarding-progress"><span>YOUR INTRODUCTION</span><span>Step {step + 1} of 3</span></div>
    <progress aria-label="Onboarding progress" max={3} value={step + 1} />
    <h1 ref={heading} tabIndex={-1}>{HEADINGS[step]}</h1>
    <p className="auth-subtitle">{['Your first name, identity and city. An introduction in your own words.', 'A few words and things you enjoy. Sharing remains a separate choice.', 'Who would you like to meet? You can change these preferences for future rounds.'][step]}</p>
    <form ref={form} className="auth-form" noValidate onSubmit={event => submit(event)} aria-busy={busy}>
      <fieldset className="auth-fields" disabled={busy}><legend className="sr-only">{HEADINGS[step]}</legend>
        {step === 0 && <>
          {textField('first_name', 'First name', '1–50 characters. No surname needed.')}
          <p className="auth-label">Gender identity <span className="auth-hint">— separate from who you’d like to meet.</span></p>
          <div className="onboarding-options" role="radiogroup" aria-label="Gender identity" aria-required="true" aria-invalid={!!errors.gender} aria-describedby={errors.gender ? 'gender-error' : undefined}>
            {GENDERS.map(item => <label className="onboarding-option" key={item.value}><input type="radio" name="gender" required value={item.value} checked={draft.gender === item.value} onChange={() => change('gender', item.value)} /><span>{item.label}</span></label>)}
          </div>{inlineError('gender')}
          {draft.gender === 'self_describe' && textField('gender_custom', 'In your own words', '1–100 characters.')}
          {textField('city', 'City', '1–100 characters. No address or GPS location needed.')}
        </>}
        {step === 1 && <>
          <div><label className="auth-label" htmlFor="bio">A little about you (optional)</label>
            <textarea className="auth-input" id="bio" name="bio" rows={5} value={draft.bio} onChange={e => change('bio', e.target.value)} aria-invalid={!!errors.bio} aria-describedby={`bio-count${errors.bio ? ' bio-error' : ''}`} />
            <p className="auth-hint onboarding-counter" id="bio-count">{characterCount(draft.bio)} / 500 characters</p>{inlineError('bio')}</div>
          <section aria-label="Your interests"><h2>Interests & hobbies (optional)</h2><p lang="en" className="auth-hint">Choose up to 8 interests. Saving them does not enroll you in automatic disclosure.</p>
            {selection ? <InterestFields ids={ids} change={update => { setIds(update); setSaved(false) }} /> : <p className="auth-hint" role={interestError ? 'alert' : 'status'}>{interestError ? 'Interests are unavailable. Reload saved answers before editing, or continue without changing interests.' : 'Loading interests…'}</p>}
          </section>
        </>}
        {step === 2 && <>
          <section className="profile-section"><h2>Your introduction</h2><p>{draft.first_name} · {draft.city}</p><p className="profile-bio">{draft.bio || 'No biography added.'}</p><p lang="en" className="auth-hint">Use Back to edit. Completing your profile does not enroll you in disclosure or unlock photos.</p></section>
          <PreferenceConsentPanel userId={userId} onActiveChange={setPreferenceConsent} onWithdrawalConfirmed={()=>{setSavedPref(null);setPref({preferred_genders:[],min_age:MIN_AGE,max_age:99,relationship_intention:'figuring_out'});setPrefErrors({});setSaved(false)}}>{pref && !prefError ? <PreferenceFields draft={pref} errors={prefErrors} change={changePreference} /> : <p className="auth-hint" role={prefError ? 'alert' : 'status'}>{prefError ? 'Preferences could not be confirmed. Reload saved answers before editing, or keep the previously saved preferences.' : 'Loading preferences…'}</p>}</PreferenceConsentPanel>
          <p className="auth-hint">There are no location limits. Preferences are needed for matching, but you can finish your profile without configuring them.</p>
        </>}
        {saveError && <p className="auth-error" role="alert">{saveError} Earlier answers may already be saved.</p>}
        {(saveError || interestError || prefError) && <><button className="profile-secondary" type="button" onClick={reload}>Reload saved answers</button><p className="auth-hint">Reloading discards unsaved edits and checks the persisted state.</p></>}
        <div className="onboarding-nav">
          {step > 0 && <button className="onboarding-secondary" type="button" onClick={back}>Back</button>}
          <button className="auth-submit" type="submit" disabled={busy || step === 1 && !selection || step === 2 && preferenceConsent && (!pref || prefError)}>{busy ? 'Saving…' : step === 2 ? 'Complete profile' : 'Continue'}</button>
        </div>
        {step > 0 && <button className="onboarding-edit" type="button" onClick={() => void submit(undefined, true)}>{step === 1 ? 'Continue without saving interests' : 'Complete profile without saving preferences'}</button>}
      </fieldset>
      <p className="auth-hint" role="status">{busy ? 'Saving securely. Please wait.' : saved ? 'Your last submitted answers are saved.' : 'Your changes will be saved when you continue.'}</p>
    </form>
  </div>
}
