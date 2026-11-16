import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { MailCheck } from 'lucide-react'
import { Link } from 'react-router-dom'
import { AuthLayout } from '../components/AuthLayout'
import { useAuth } from '../auth/useAuth'
import { AuthResolution } from '../components/AuthResolution'
import { supabase } from '../lib/supabase'
import { beginVerificationResendCooldown, verificationEmailError, verificationResendCooldownRemaining } from '../auth/email-verification'

const RESEND_SUCCESS = 'If an eligible signup exists for this address, a new confirmation email will be sent. Check your inbox and spam folder.'
const RESEND_NETWORK_ERROR = 'We couldn’t connect. Check your connection and wait for the cooldown before trying again.'
const RESEND_RATE_LIMIT_ERROR = 'Too many attempts. Please wait before requesting another email.'
const RESEND_TEMPORARY_ERROR = 'We couldn’t process the request right now. Please wait before trying again.'

export function VerifyEmailPage() {
  const { session, isLoading, error } = useAuth()
  if (isLoading || session || error) return <AuthResolution />
  return <VerifyEmailForm />
}

function VerifyEmailForm() {
  const pending = useRef(false)
  const [email, setEmail] = useState('')
  const [fieldError, setFieldError] = useState('')
  const [requestError, setRequestError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [cooldownSeconds, setCooldownSeconds] = useState(0)
  const [cooldownActive, setCooldownActive] = useState(false)

  useEffect(() => {
    if (!cooldownActive) return
    const timer = window.setInterval(() => {
      const seconds = Math.ceil(verificationResendCooldownRemaining() / 1000)
      setCooldownSeconds(seconds)
      if (seconds <= 0) setCooldownActive(false)
    }, 1000)
    return () => window.clearInterval(timer)
  }, [cooldownActive])

  async function resend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current || cooldownActive) return
    const normalizedEmail = email.trim().toLowerCase()
    const validation = verificationEmailError(normalizedEmail)
    setFieldError(validation)
    setRequestError('')
    setMessage('')
    if (validation) {
      (event.currentTarget.elements.namedItem('verification-email') as HTMLInputElement | null)?.focus()
      return
    }

    const cooldown = beginVerificationResendCooldown()
    if (!cooldown.started) {
      setCooldownSeconds(Math.ceil(cooldown.remaining / 1000))
      setCooldownActive(true)
      return
    }
    pending.current = true
    setBusy(true)
    setCooldownSeconds(Math.ceil(cooldown.remaining / 1000))
    setCooldownActive(true)
    try {
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: normalizedEmail,
        options: { emailRedirectTo: `${window.location.origin}/auth/callback` },
      })
      if (!error) {
        setMessage(RESEND_SUCCESS)
      } else if (error.status === 429 || error.code === 'over_email_send_rate_limit') {
        setRequestError(RESEND_RATE_LIMIT_ERROR)
      } else if (error.name === 'AuthRetryableFetchError') {
        setRequestError(RESEND_NETWORK_ERROR)
      } else if ((error.status ?? 0) >= 500) {
        setRequestError(RESEND_TEMPORARY_ERROR)
      } else {
        // Account-specific outcomes (including unknown or already-confirmed
        // addresses) receive the same response as a successful request.
        setMessage(RESEND_SUCCESS)
      }
    } catch {
      setRequestError(RESEND_NETWORK_ERROR)
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return (
    <AuthLayout variant="entry">
      <MailCheck className="auth-message-icon" size={32} strokeWidth={1.5} aria-hidden="true" />
      <h1>Check your email</h1>
      <p className="auth-subtitle">One more step toward a meaningful connection.</p>
      <p className="auth-copy">If your signup was accepted, look for a confirmation email and follow its link to verify your email address. Creating an account does not confirm your email.</p>
      <p className="auth-copy">Can’t find it? Check your spam folder and make sure you entered the correct email address.</p>
      <div className="auth-notice">Local development: email delivery depends on your local Supabase setup. You may need to check its local email inbox. Open the confirmation link to continue.</div>
      <form className="auth-form" noValidate onSubmit={resend} aria-busy={busy}>
        <div>
          <label className="auth-label" htmlFor="verification-email">Email for confirmation</label>
          <input className="auth-input" id="verification-email" name="verification-email" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} required value={email}
            onChange={event => { setEmail(event.target.value); setFieldError(''); setRequestError(''); setMessage('') }}
            aria-invalid={!!fieldError} aria-describedby={fieldError ? 'verification-email-error' : undefined} />
          {fieldError && <p id="verification-email-error" className="auth-error" role="alert">{fieldError}</p>}
        </div>
        {requestError && <p className="auth-error" role="alert">{requestError}</p>}
        {message && <p className="auth-copy" role="status" aria-live="polite">{message}</p>}
        {cooldownActive && <p className="auth-hint" role="status" aria-live="polite">You can request another email in {cooldownSeconds} seconds.</p>}
        <button className="auth-submit" type="submit" disabled={busy || cooldownActive}>
          {busy ? 'Sending…' : cooldownActive ? 'Please wait…' : 'Resend verification email'}
        </button>
      </form>
      <Link className="auth-back" to="/signup">Back to signup</Link>
    </AuthLayout>
  )
}
