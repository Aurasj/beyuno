import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowRight, Eye, EyeOff } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { AuthLayout } from '../components/AuthLayout'
import { LogoutButton } from '../components/LogoutButton'
import { AuthResolution } from '../components/AuthResolution'
import { useAuth } from '../auth/useAuth'
import { supabase } from '../lib/supabase'
import { allowsDevelopmentSignup, DEVELOPMENT_TERMS_VERSION, LOCAL_SIGNUP_NOTICE, signupErrorMessage, validateSignup } from '../lib/signup'
import type { SignupErrors, SignupValues } from '../lib/signup'
import { useRegistrationRelease } from '../auth/useRegistrationRelease'
import { continueWithGoogle } from '../auth/google-oauth'
import { usePublicRegistrationPolicy } from '../auth/usePublicRegistrationPolicy'
import { completePublicRegistration } from '../auth/public-registration'
import { loadRegistrationRelease, sameRegistrationRelease } from '../auth/registration-release'

export function SignupPage() {
  const auth = useAuth()
  if (auth.isLoading || auth.error || auth.recovery !== 'none') return <AuthResolution />
  return auth.session ? <AuthResolution requiredDestination="/signup"><SignupForm completing /></AuthResolution> : <SignupForm />
}

function SignupForm({completing=false}: {completing?:boolean}) {
  const auth = useAuth()
  const navigate = useNavigate()
  const pending = useRef(false)
  const active = useRef(true)
  const currentAuth = useRef(auth)
  const releaseRequest = useRef<AbortController | null>(null)
  useEffect(() => { currentAuth.current = auth }, [auth])
  useEffect(() => {
    active.current = true
    return () => { active.current = false; releaseRequest.current?.abort() }
  }, [])
  const [values, setValues] = useState<SignupValues>({ email: '', password: '', birthDate: '', ageConfirmed: false, termsAccepted: false, privacyAcknowledged: false })
  const [errors, setErrors] = useState<SignupErrors>({})
  const [serverError, setServerError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [uncertain,setUncertain] = useState(false)
  const completionId = useRef(crypto.randomUUID())
  const policy = usePublicRegistrationPolicy()
  const [showPassword, setShowPassword] = useState(false)
  const localSignup = allowsDevelopmentSignup(import.meta.env.VITE_SUPABASE_URL, import.meta.env.DEV)
  const registrationContext = { origin: window.location.origin, supabaseUrl: import.meta.env.VITE_SUPABASE_URL, production: import.meta.env.DEV === false }
  const registration = useRegistrationRelease(registrationContext)
  const resolving = auth.isLoading || !!auth.error || (!completing && !!auth.session) || auth.recovery === 'active' || auth.recovery === 'blocked'

  function update<K extends keyof SignupValues>(field: K, value: SignupValues[K]) {
    setValues(previous => ({ ...previous, [field]: value }))
    setErrors(previous => ({ ...previous, [field]: undefined }))
    setServerError('')
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current || resolving) return
    if (uncertain) return
    const validation = validateSignup(values)
    if (completing) { delete validation.email; delete validation.password }
    setErrors(validation)
    setServerError('')
    const firstInvalid = Object.keys(validation)[0]
    if (firstInvalid) {
      (event.currentTarget.elements.namedItem(firstInvalid) as HTMLInputElement | null)?.focus()
      return
    }
    // Recheck immediately before the request, independently of button state.
    if (!localSignup && (!registration.release || policy?.enabled!==true)) {
      setServerError(LOCAL_SIGNUP_NOTICE)
      return
    }
    pending.current = true
    setSubmitting(true)
    try {
      let termsVersion = DEVELOPMENT_TERMS_VERSION
      if (!localSignup) {
        // Re-fetch before dispatch. A changed or withdrawn document requires
        // renewed consent, never silently accepting the new version.
        releaseRequest.current = new AbortController()
        const current = await loadRegistrationRelease(registrationContext, { signal: releaseRequest.current.signal })
        const latest = currentAuth.current
        if (!active.current || latest.isLoading || latest.error || (!completing && latest.session) || (completing && latest.session?.user.id!==auth.session?.user.id) || latest.recovery === 'active' || latest.recovery === 'blocked') return
        if (!current || !registration.release || !sameRegistrationRelease(current, registration.release)) {
          setValues(previous => ({ ...previous, termsAccepted: false, privacyAcknowledged:false }))
          setServerError('The documents or signup availability changed. Reload and review them before continuing.')
          return
        }
        termsVersion = current.terms.version
      }
      if (completing) {
        if (!auth.user || !registration.release) throw Error('Registration unavailable')
        await completePublicRegistration(supabase,auth.user.id,registration.release,values,completionId.current)
        if (active.current) navigate('/onboarding',{replace:true})
        return
      }
      const { error } = await supabase.auth.signUp({
        email: values.email.trim(),
        password: values.password,
        options: { emailRedirectTo: `${window.location.origin}/auth/callback`, data: {
          birth_date: values.birthDate,
          age_confirmed: values.ageConfirmed,
          terms_accepted: values.termsAccepted,
          terms_version: termsVersion,
          ...(registration.release ? {terms_sha256:registration.release.terms.sha256,privacy_version:registration.release.privacy.version,privacy_sha256:registration.release.privacy.sha256,privacy_acknowledged:values.privacyAcknowledged} : {}),
        } },
      })
      if (!active.current) return
      if (error) { setServerError(signupErrorMessage(error, !localSignup)); return }
      // Signup success is not proof of email confirmation. Never enter the app here.
      navigate('/verify-email', { replace: true })
    } catch {
      if (active.current) {
        if (completing) setUncertain(true)
        setServerError(completing ? 'Registration could not be confirmed. Reload to check its saved state before trying again.' : 'We couldn’t connect. Check your connection and try again.')
      }
    } finally {
      pending.current = false
      releaseRequest.current = null
      if (active.current) setSubmitting(false)
    }
  }

  async function google() {
    if (pending.current || resolving || completing || !registration.release || policy?.enabled!==true) return
    pending.current=true;setSubmitting(true);setServerError('')
    try { await continueWithGoogle(supabase,{origin:window.location.origin,supabaseUrl:import.meta.env.VITE_SUPABASE_URL,development:import.meta.env.DEV},'signup',url=>window.location.assign(url)) }
    catch { if(active.current)setServerError('Google sign-in is unavailable or could not be started. No registration completion was assumed.') }
    finally {pending.current=false;if(active.current)setSubmitting(false)}
  }

  function fieldError(field: keyof SignupValues) {
    return errors[field] ? <p className="auth-error" id={`${field}-error`} role="alert">{errors[field]}</p> : null
  }

  if (resolving) return <AuthResolution />

  return (
    <AuthLayout variant="entry">
      <h1>{completing?'Complete your registration':'Create your account'}</h1>
      <p className="auth-subtitle">One person. One day. No swiping.</p>
      <div className="auth-notice" id="signup-environment" lang="en">
        {localSignup ? <><strong>Local development only.</strong> Legal documents remain under review and unapproved.</> :
          registration.release ? <>Read the Terms of Service and Privacy Policy before creating an account. Signup remains subject to server checks.</> :
            <>{registration.status === 'loading' ? 'Checking signup availability…' : LOCAL_SIGNUP_NOTICE}</>}
      </div>
      {!completing && <>
        <button className="auth-submit mt-6" type="button" onClick={google} disabled={submitting || !registration.release || policy?.enabled!==true || policy.google_enabled!==true}>Continue with Google</button>
        <p className="auth-hint">Google verifies your identity. You must still complete the 18+ and legal requirements before using Beyuno.</p>
      </>}
      {completing && <p className="auth-copy">Your Google identity is verified. Complete these requirements to create your Beyuno profile. You are not enrolled in matching.</p>}
      <form className="auth-form" noValidate onSubmit={handleSubmit} aria-busy={submitting}>
        <fieldset className="auth-fields" disabled={submitting}>
          <legend className="sr-only">Account details</legend>
          {!completing && <div>
            <label className="auth-label" htmlFor="email">Email</label>
            <input className="auth-input" id="email" name="email" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} placeholder="you@example.com" required value={values.email} onChange={e => update('email', e.target.value)} aria-invalid={!!errors.email} aria-describedby={errors.email ? 'email-error' : undefined} />
            {fieldError('email')}
          </div>}
          {!completing && <div>
            <label className="auth-label" htmlFor="password">Password</label>
            <div className="auth-password">
              <input className="auth-input" id="password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" minLength={12} required value={values.password} onChange={e => update('password', e.target.value)} aria-invalid={!!errors.password} aria-describedby={`password-hint${errors.password ? ' password-error' : ''}`} />
              <button className="auth-eye" type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-controls="password" aria-pressed={showPassword} onClick={() => setShowPassword(previous => !previous)}>
                {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
              </button>
            </div>
            <p className="auth-hint" id="password-hint">At least 12 characters with a lowercase letter, an uppercase letter, and a number.</p>
            {fieldError('password')}
          </div>}
          <div>
            <label className="auth-label" htmlFor="birthDate">Date of birth</label>
            <input className="auth-input" id="birthDate" name="birthDate" type="date" autoComplete="bday" required value={values.birthDate} onChange={e => update('birthDate', e.target.value)} aria-invalid={!!errors.birthDate} aria-describedby={`birthDate-hint${errors.birthDate ? ' birthDate-error' : ''}`} />
            <p className="auth-hint" id="birthDate-hint">You must be at least 18 to participate.</p>
            {fieldError('birthDate')}
          </div>
          <div className="auth-confirmations" lang="en">
            <div>
              <div className="auth-check-row">
                <input id="ageConfirmed" name="ageConfirmed" type="checkbox" required checked={values.ageConfirmed} onChange={e => update('ageConfirmed', e.target.checked)} aria-invalid={!!errors.ageConfirmed} aria-describedby={errors.ageConfirmed ? 'ageConfirmed-error' : undefined} />
                <label htmlFor="ageConfirmed">I confirm I am at least 18 years old.</label>
              </div>
              {fieldError('ageConfirmed')}
            </div>
            <div>
              <div className="auth-check-row">
                <input id="termsAccepted" name="termsAccepted" type="checkbox" required checked={values.termsAccepted} onChange={e => update('termsAccepted', e.target.checked)} aria-invalid={!!errors.termsAccepted} aria-describedby={errors.termsAccepted ? 'termsAccepted-error' : undefined} />
                <label htmlFor="termsAccepted">Accept <Link to="/terms" target="_blank" rel="noopener noreferrer">Terms of Service</Link>.</label>
              </div>
              {fieldError('termsAccepted')}
            </div>
            <div>
              <div className="auth-check-row">
                <input id="privacyAcknowledged" name="privacyAcknowledged" type="checkbox" required checked={values.privacyAcknowledged} onChange={e=>update('privacyAcknowledged',e.target.checked)} aria-invalid={!!errors.privacyAcknowledged} />
                <label htmlFor="privacyAcknowledged">I have read the <Link to="/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</Link>.</label>
              </div>
              {fieldError('privacyAcknowledged')}
              <p className="auth-hint">This acknowledgment is separate from consent to sensitive dating preferences, which you can choose during onboarding.</p>
            </div>
          </div>
          {serverError && <p className="auth-error" role="alert">{serverError}</p>}
          <button className="auth-submit" type="submit" disabled={submitting || uncertain || (!localSignup && (!registration.release || policy?.enabled!==true))} aria-describedby="signup-environment">
            {submitting ? 'Saving…' : completing ? 'Complete registration' : 'Create account'}
            {!submitting && <ArrowRight size={17} aria-hidden="true" />}
          </button>
        </fieldset>
        <span className="sr-only" role="status">{submitting ? 'Creating your account. Please wait.' : ''}</span>
      </form>
      {uncertain && <button className="auth-submit" type="button" onClick={()=>window.location.reload()}>Reload registration status</button>}
      <p className="auth-privacy"><Link to="/terms?lang=ro" target="_blank" rel="noopener noreferrer" lang="ro">Termeni în română</Link> · <Link to="/privacy?lang=ro" target="_blank" rel="noopener noreferrer" lang="ro">Confidențialitate în română</Link> · <Link to="/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</Link></p>
      {completing && <LogoutButton />}
      <p className="auth-login">Already have an account? <Link to="/login">Log in</Link></p>
    </AuthLayout>
  )
}
