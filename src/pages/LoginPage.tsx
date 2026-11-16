import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { loginErrorMessage, validateLogin } from '../auth/login'
import type { LoginErrors } from '../auth/login'
import { AuthLayout } from '../components/AuthLayout'
import { AuthResolution } from '../components/AuthResolution'
import { continueWithGoogle } from '../auth/google-oauth'
import { usePublicRegistrationPolicy } from '../auth/usePublicRegistrationPolicy'
import { supabase } from '../lib/supabase'

export function LoginPage() {
  const auth = useAuth()
  const location = useLocation()
  const policy = usePublicRegistrationPolicy()
  const routeState: unknown = location.state
  const returnTo = routeState && typeof routeState === 'object' && 'returnTo' in routeState ? routeState.returnTo : undefined
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<LoginErrors>({})
  const [serverError, setServerError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const pending = useRef(false)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current || auth.isLoading || auth.session) return
    const validation = validateLogin({ email, password })
    setErrors(validation)
    setServerError('')
    const firstInvalid = Object.keys(validation)[0]
    if (firstInvalid) {
      (event.currentTarget.elements.namedItem(firstInvalid) as HTMLInputElement | null)?.focus()
      return
    }
    pending.current = true
    setSubmitting(true)
    try {
      const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
      if (!mounted.current) return
      if (error) setServerError(loginErrorMessage(error))
      else if (!data.session) setServerError('We couldn’t establish a session. Please try again.')
      else setPassword('')
      // AuthProvider receives the session; AuthResolution is the only redirect owner.
    } catch {
      if (mounted.current) setServerError('We couldn’t connect. Check your connection and try again.')
    } finally {
      pending.current = false
      if (mounted.current) setSubmitting(false)
    }
  }

  async function google() {
    if (pending.current || auth.isLoading || auth.session) return
    pending.current=true;setSubmitting(true);setServerError('')
    try {await continueWithGoogle(supabase,{origin:window.location.origin,supabaseUrl:import.meta.env.VITE_SUPABASE_URL,development:import.meta.env.DEV},'login',url=>window.location.assign(url))}
    catch {if(mounted.current)setServerError('Google sign-in was cancelled or could not be started. Please try again later.')}
    finally {pending.current=false;if(mounted.current)setSubmitting(false)}
  }

  if (auth.isLoading || auth.error || (auth.session && !submitting)) return <AuthResolution returnTo={returnTo} />

  return (
    <AuthLayout variant="entry">
      <h1>Welcome back</h1>
      <p className="auth-subtitle">One person. One day. No swiping.</p>
      <button className="auth-submit mt-6" type="button" disabled={submitting || policy?.google_enabled!==true} onClick={google}>Continue with Google</button>
      <form className="auth-form" noValidate onSubmit={handleSubmit} aria-busy={submitting}>
        <fieldset className="auth-fields" disabled={submitting}>
          <legend className="sr-only">Login details</legend>
          <div>
            <label className="auth-label" htmlFor="email">Email</label>
            <input className="auth-input" id="email" name="email" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} required placeholder="you@example.com" value={email}
              onChange={event => { setEmail(event.target.value); setErrors(previous => ({ ...previous, email: undefined })); setServerError('') }}
              aria-invalid={!!errors.email} aria-describedby={errors.email ? 'email-error' : undefined} />
            {errors.email && <p className="auth-error" id="email-error" role="alert">{errors.email}</p>}
          </div>
          <div>
            <label className="auth-label" htmlFor="password">Password</label>
            <div className="auth-password">
              <input className="auth-input" id="password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" required value={password}
                onChange={event => { setPassword(event.target.value); setErrors(previous => ({ ...previous, password: undefined })); setServerError('') }}
                aria-invalid={!!errors.password} aria-describedby={errors.password ? 'password-error' : undefined} />
              <button className="auth-eye" type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-controls="password" aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)}>
                {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
              </button>
            </div>
            {errors.password && <p className="auth-error" id="password-error" role="alert">{errors.password}</p>}
          </div>
          <Link className="text-sm" to="/forgot-password">Forgot password?</Link>
          {serverError && <p className="auth-error" role="alert">{serverError}</p>}
          <button className="auth-submit" type="submit" disabled={submitting}>{submitting ? 'Logging in…' : 'Log in'}</button>
        </fieldset>
        <span className="sr-only" role="status">{submitting ? 'Logging in. Please wait.' : ''}</span>
      </form>
      <p className="auth-login">Don&apos;t have an account? <Link to="/signup">Create one</Link></p>
    </AuthLayout>
  )
}
