import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { AuthLayout } from '../components/AuthLayout'
import { AuthResolution } from '../components/AuthResolution'

export function NotFoundPage() {
  const auth = useAuth()
  const [returning, setReturning] = useState(false)
  // Resolve only after the user chooses to leave the missing page. This also
  // retains the shared retry experience and recovery-session protections.
  if (returning && (auth.isLoading || auth.error || auth.session || auth.recovery === 'active' || auth.recovery === 'blocked')) {
    return <AuthResolution />
  }

  return (
    <AuthLayout variant="entry">
      <p className="auth-eyebrow">404</p>
      <h1>Page not found</h1>
      <p className="auth-copy">This page may have moved, or the link may be incomplete. Let’s get you back to somewhere familiar.</p>
      {auth.isLoading ? (
        <p className="auth-copy" role="status">Checking your session…</p>
      ) : auth.session || auth.error || auth.recovery === 'active' || auth.recovery === 'blocked' ? (
        <button className="auth-submit mt-6" type="button" onClick={() => setReturning(true)}>Return to your account</button>
      ) : (
        <Link className="auth-back" to="/">Back to home</Link>
      )}
    </AuthLayout>
  )
}
