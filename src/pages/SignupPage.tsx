import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowRight, Eye, EyeOff } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { AuthLayout } from '../components/AuthLayout'
import { AuthResolution } from '../components/AuthResolution'
import { useAuth } from '../auth/useAuth'
import { supabase } from '../lib/supabase'
import { allowsDevelopmentSignup, DEVELOPMENT_TERMS_VERSION, LOCAL_SIGNUP_NOTICE, signupErrorMessage, validateSignup } from '../lib/signup'
import type { SignupErrors, SignupValues } from '../lib/signup'

export function SignupPage() {
  const auth = useAuth()
  const navigate = useNavigate()
  const pending = useRef(false)
  const [values, setValues] = useState<SignupValues>({ email: '', password: '', birthDate: '', ageConfirmed: false, termsAccepted: false })
  const [errors, setErrors] = useState<SignupErrors>({})
  const [serverError, setServerError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const localSignup = allowsDevelopmentSignup(import.meta.env.VITE_SUPABASE_URL, import.meta.env.DEV)
  const resolving = auth.isLoading || !!auth.error || !!auth.session || auth.recovery === 'active' || auth.recovery === 'blocked'

  function update<K extends keyof SignupValues>(field: K, value: SignupValues[K]) {
    setValues(previous => ({ ...previous, [field]: value }))
    setErrors(previous => ({ ...previous, [field]: undefined }))
    setServerError('')
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current || resolving) return
    const validation = validateSignup(values)
    setErrors(validation)
    setServerError('')
    const firstInvalid = Object.keys(validation)[0]
    if (firstInvalid) {
      (event.currentTarget.elements.namedItem(firstInvalid) as HTMLInputElement | null)?.focus()
      return
    }
    // Recheck immediately before the request, independently of button state.
    if (!allowsDevelopmentSignup(import.meta.env.VITE_SUPABASE_URL, import.meta.env.DEV)) {
      setServerError(LOCAL_SIGNUP_NOTICE)
      return
    }
    pending.current = true
    setSubmitting(true)
    try {
      const { error } = await supabase.auth.signUp({
        email: values.email.trim(),
        password: values.password,
        options: { emailRedirectTo: `${window.location.origin}/auth/callback`, data: {
          birth_date: values.birthDate,
          age_confirmed: values.ageConfirmed,
          terms_accepted: values.termsAccepted,
          terms_version: DEVELOPMENT_TERMS_VERSION,
        } },
      })
      if (error) { setServerError(signupErrorMessage(error)); return }
      // Signup success is not proof of email confirmation. Never enter the app here.
      navigate('/verify-email', { replace: true })
    } catch {
      setServerError('We couldn’t connect. Check your connection and try again.')
    } finally {
      pending.current = false
      setSubmitting(false)
    }
  }

  function fieldError(field: keyof SignupValues) {
    return errors[field] ? <p className="auth-error" id={`${field}-error`} role="alert">{errors[field]}</p> : null
  }

  if (resolving) return <AuthResolution />

  return (
    <AuthLayout variant="entry">
      <h1>Create your account</h1>
      <p className="auth-subtitle">One person. One day. No swiping.</p>
      <div className="auth-notice" id="signup-environment">
        <strong>Local development only.</strong> Legal documents are not yet drafted or approved.
        {!localSignup && <p className="mt-2">{LOCAL_SIGNUP_NOTICE}</p>}
      </div>
      <form className="auth-form" noValidate onSubmit={handleSubmit} aria-busy={submitting}>
        <fieldset className="auth-fields" disabled={submitting}>
          <legend className="sr-only">Account details</legend>
          <div>
            <label className="auth-label" htmlFor="email">Email</label>
            <input className="auth-input" id="email" name="email" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} placeholder="you@example.com" required value={values.email} onChange={e => update('email', e.target.value)} aria-invalid={!!errors.email} aria-describedby={errors.email ? 'email-error' : undefined} />
            {fieldError('email')}
          </div>
          <div>
            <label className="auth-label" htmlFor="password">Password</label>
            <div className="auth-password">
              <input className="auth-input" id="password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" minLength={12} required value={values.password} onChange={e => update('password', e.target.value)} aria-invalid={!!errors.password} aria-describedby={`password-hint${errors.password ? ' password-error' : ''}`} />
              <button className="auth-eye" type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-controls="password" aria-pressed={showPassword} onClick={() => setShowPassword(previous => !previous)}>
                {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
              </button>
            </div>
            <p className="auth-hint" id="password-hint">At least 12 characters with a lowercase letter, an uppercase letter, and a number.</p>
            {fieldError('password')}
          </div>
          <div>
            <label className="auth-label" htmlFor="birthDate">Date of birth</label>
            <input className="auth-input" id="birthDate" name="birthDate" type="date" autoComplete="bday" required value={values.birthDate} onChange={e => update('birthDate', e.target.value)} aria-invalid={!!errors.birthDate} aria-describedby={`birthDate-hint${errors.birthDate ? ' birthDate-error' : ''}`} />
            <p className="auth-hint" id="birthDate-hint">You must be 18 or older to join.</p>
            {fieldError('birthDate')}
          </div>
          <div className="auth-confirmations">
            <div>
              <div className="auth-check-row">
                <input id="ageConfirmed" name="ageConfirmed" type="checkbox" required checked={values.ageConfirmed} onChange={e => update('ageConfirmed', e.target.checked)} aria-invalid={!!errors.ageConfirmed} aria-describedby={errors.ageConfirmed ? 'ageConfirmed-error' : undefined} />
                <label htmlFor="ageConfirmed">I confirm that I am at least 18 years old.</label>
              </div>
              {fieldError('ageConfirmed')}
            </div>
            <div>
              <div className="auth-check-row">
                <input id="termsAccepted" name="termsAccepted" type="checkbox" required checked={values.termsAccepted} onChange={e => update('termsAccepted', e.target.checked)} aria-invalid={!!errors.termsAccepted} aria-describedby={errors.termsAccepted ? 'termsAccepted-error' : undefined} />
                <label htmlFor="termsAccepted">I agree to the <Link to="/terms" target="_blank" rel="noopener noreferrer">Terms of Service</Link>.</label>
              </div>
              {fieldError('termsAccepted')}
            </div>
          </div>
          {serverError && <p className="auth-error" role="alert">{serverError}</p>}
          <button className="auth-submit" type="submit" disabled={submitting || !localSignup} aria-describedby="signup-environment">
            {submitting ? 'Creating account…' : 'Create account'}
            {!submitting && <ArrowRight size={17} aria-hidden="true" />}
          </button>
        </fieldset>
        <span className="sr-only" role="status">{submitting ? 'Creating your account. Please wait.' : ''}</span>
      </form>
      <p className="auth-privacy"><Link to="/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</Link></p>
      <p className="auth-login">Already have an account? <Link to="/login">Log in</Link></p>
    </AuthLayout>
  )
}
