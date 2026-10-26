import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { cleanCallbackUrl } from '../auth/auth-destination'
import { passwordValidationError } from '../lib/signup'
import { AuthLayout } from '../components/AuthLayout'
import { LogoutButton } from '../components/LogoutButton'

export function ResetPasswordPage() {
  const auth = useAuth()
  const [password, setPassword] = useState('')
  const [visible, setVisible] = useState(false)
  const [error, setError] = useState('')
  const [finishing, setFinishing] = useState(false)
  const pending = useRef(false)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => { if (!auth.isLoading) cleanCallbackUrl(window) }, [auth.isLoading])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current || auth.isResetting || auth.recovery !== 'active') return
    const validation = passwordValidationError(password)
    setError(validation)
    if (validation) {
      (event.currentTarget.elements.namedItem('password') as HTMLInputElement | null)?.focus()
      return
    }
    pending.current = true
    try {
      const result = await auth.resetPassword(password)
      if (mounted.current) { setError(result.error ?? ''); setPassword('') }
    } catch {
      if (mounted.current) setError('We couldn’t complete the request. Please request a new reset link.')
    } finally { pending.current = false }
  }

  async function finish() {
    if (pending.current) return
    pending.current = true
    setFinishing(true)
    try {
      const success = await auth.finishRecovery()
      if (mounted.current && !success) setError('Your password was changed, but sign-out failed. Check your connection and try again.')
    } finally {
      pending.current = false
      if (mounted.current) setFinishing(false)
    }
  }

  if (auth.isLoading || auth.isResetting) return <AuthLayout variant="entry">
    <h1>{auth.isResetting ? 'Updating your password…' : 'Checking your reset link…'}</h1>
    <p className="auth-copy" role="status">Please wait. Keep this page open.</p>
  </AuthLayout>

  if (auth.passwordUpdated) return <AuthLayout variant="entry">
    <h1>Password updated</h1>
    <p className="auth-copy" role="status">Your password has been changed. Log in again with your new password.</p>
    {auth.session ? <>
      <p className="auth-error" role="alert">{error || 'We still need to finish signing you out. Please try again before logging in.'}</p>
      <button className="auth-submit mt-6" type="button" disabled={finishing} onClick={finish}>{finishing ? 'Signing out…' : 'Finish signing out'}</button>
    </> : <Link className="auth-back" to="/login" replace>Back to Login</Link>}
  </AuthLayout>

  if (auth.recovery !== 'active' || !auth.session || auth.error || auth.callbackError) return <AuthLayout variant="entry">
    <h1>Reset link unavailable</h1>
    <p className="auth-error" role="alert">{error || 'This link is invalid, expired, already used, or the recovery page was refreshed. Request a new link to continue.'}</p>
    <Link className="auth-back" to="/forgot-password">Request a new reset link</Link>
    {auth.session ? <LogoutButton /> : <p><Link className="auth-back" to="/login">Back to Login</Link></p>}
  </AuthLayout>

  return <AuthLayout variant="entry">
    <h1>Choose a new password</h1>
    <p className="auth-subtitle">Make it unique. Make it yours.</p>
    <form className="auth-form" noValidate onSubmit={submit}>
      <div>
        <label className="auth-label" htmlFor="password">New password</label>
        <div className="auth-password">
          <input className="auth-input" id="password" name="password" type={visible ? 'text' : 'password'} autoComplete="new-password" minLength={12} required value={password}
            onChange={event => { setPassword(event.target.value); setError('') }}
            aria-invalid={!!error} aria-describedby={`password-hint${error ? ' password-error' : ''}`} />
          <button className="auth-eye" type="button" aria-label={visible ? 'Hide password' : 'Show password'} aria-controls="password" aria-pressed={visible} onClick={() => setVisible(value => !value)}>
            {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
          </button>
        </div>
        <p className="auth-hint" id="password-hint">At least 12 characters with a lowercase letter, an uppercase letter, and a number.</p>
        {error && <p className="auth-error" id="password-error" role="alert">{error}</p>}
      </div>
      <button className="auth-submit mt-6" type="submit">Update password</button>
    </form>
    <p className="auth-hint mt-6">Keep this page open. Refreshing requires a new reset link. For your security, this recovery session lasts up to 15 minutes.</p>
    <LogoutButton />
  </AuthLayout>
}
