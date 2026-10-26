import { MailCheck } from 'lucide-react'
import { Link } from 'react-router-dom'
import { AuthLayout } from '../components/AuthLayout'
import { useAuth } from '../auth/useAuth'
import { AuthResolution } from '../components/AuthResolution'

export function VerifyEmailPage() {
  const { session, isLoading, error } = useAuth()
  if (isLoading || session || error) return <AuthResolution />
  return (
    <AuthLayout variant="entry">
      <MailCheck className="auth-message-icon" size={32} strokeWidth={1.5} aria-hidden="true" />
      <h1>Check your email</h1>
      <p className="auth-subtitle">One more step toward a meaningful connection.</p>
      <p className="auth-copy">If your signup was accepted, look for a confirmation email and follow its link to verify your email address. Creating an account does not confirm your email.</p>
      <p className="auth-copy">Can’t find it? Check your spam folder and make sure you entered the correct email address.</p>
      <div className="auth-notice">Local development: email delivery depends on your local Supabase setup. You may need to check its local email inbox. Open the confirmation link to continue.</div>
      <Link className="auth-back" to="/signup">Back to signup</Link>
    </AuthLayout>
  )
}
