import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { AuthLayout } from '../components/AuthLayout'
import { supabase } from '../lib/supabase'
import { RECOVERY_SUCCESS, recoveryEmailError } from '../auth/recovery'

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [fieldError, setFieldError] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const pending = useRef(false)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current || sent) return
    const validation = recoveryEmailError(email)
    setFieldError(validation)
    setError('')
    if (validation) {
      (event.currentTarget.elements.namedItem('email') as HTMLInputElement | null)?.focus()
      return
    }
    pending.current = true
    setBusy(true)
    try {
      const { error: requestError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/reset-password`,
      })
      if (!mounted.current) return
      // Account-specific errors receive the same response as an accepted request.
      if (requestError?.name === 'AuthRetryableFetchError') setError('We couldn’t connect. Check your connection and try again.')
      else if (requestError?.status === 429) setError('Too many attempts. Please wait a few minutes and try again.')
      else if (requestError && (requestError.status ?? 0) >= 500) setError('Password recovery is temporarily unavailable. Please try again later.')
      else setSent(true)
    } catch {
      if (mounted.current) setError('We couldn’t connect. Check your connection and try again.')
    } finally {
      pending.current = false
      if (mounted.current) setBusy(false)
    }
  }

  return (
    <AuthLayout variant="entry">
      <h1>{sent ? 'Check your email' : 'Forgot your password?'}</h1>
      {sent ? <p className="auth-copy" role="status">{RECOVERY_SUCCESS}</p> : <>
        <p className="auth-subtitle">We’ll help you find your way back.</p>
        <form className="auth-form" noValidate onSubmit={submit} aria-busy={busy}>
          <fieldset className="auth-fields" disabled={busy}>
            <legend className="sr-only">Password recovery</legend>
            <div>
              <label className="auth-label" htmlFor="email">Email</label>
              <input className="auth-input" id="email" name="email" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} required value={email}
                onChange={event => { setEmail(event.target.value); setFieldError(''); setError('') }}
                aria-invalid={!!fieldError} aria-describedby={fieldError ? 'email-error' : undefined} />
              {fieldError && <p id="email-error" className="auth-error" role="alert">{fieldError}</p>}
            </div>
            {error && <p className="auth-error" role="alert">{error}</p>}
            <button className="auth-submit" type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</button>
          </fieldset>
          <span className="sr-only" role="status">{busy ? 'Sending your request. Please wait.' : ''}</span>
        </form>
      </>}
      <Link className="auth-back" to="/login">Back to Login</Link>
    </AuthLayout>
  )
}
