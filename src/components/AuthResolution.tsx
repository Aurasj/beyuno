import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { Link, Navigate } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { cleanCallbackUrl, createDestinationResolver } from '../auth/auth-destination'
import type { AuthDestination, DestinationResult } from '../auth/auth-destination'
import { consumeGoogleReauthReturn } from '../privacy/google-reauth'
import { supabase } from '../lib/supabase'
import { AuthLayout } from './AuthLayout'
import { LogoutButton } from './LogoutButton'
import { destinationWithReturnPath, safeReturnPath } from '../auth/return-path'

const resolveDestination = createDestinationResolver(supabase)

export function AuthResolution({ callback = false, requiredDestination, returnTo, children }: {
  callback?: boolean
  requiredDestination?: AuthDestination
  children?: ReactNode
  returnTo?: unknown
}) {
  const { session, isLoading, error, callbackError, recovery } = useAuth()
  const recovering = recovery === 'active' || recovery === 'blocked'
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{ session: Session; attempt: number; scope: AuthDestination | undefined; value: DestinationResult; callbackReturnTo: '/account-privacy' | null } | null>(null)
  const authError = error || (callback ? callbackError : null)

  useEffect(() => {
    if (isLoading) return
    // The SDK has finished consuming the URL before it is cleaned on either
    // success or error. Replacement prevents retaining sensitive query values.
    if (callback) cleanCallbackUrl(window)
    if (!session || authError || recovering) return
    let active = true
    void resolveDestination(session).then(async value => {
      const callbackReturnTo=callback && value.destination && value.destination!=='/signup' ? await consumeGoogleReauthReturn(supabase,session) : null
      if (active) setResult({ session, attempt, scope: requiredDestination, value, callbackReturnTo })
    })
    return () => { active = false }
  }, [session, isLoading, authError, callback, attempt, recovering, requiredDestination])

  // Recheck when crossing onboarding/app layouts, even if React reuses this guard.
  const currentResult = result?.session === session && result?.attempt === attempt && result?.scope === requiredDestination ? result.value : null
  if (!isLoading && recovering) return <Navigate to="/reset-password" replace />
  // Every protected route rechecks onboarding after Login, including browser Back.
  if (requiredDestination && !isLoading && !error && !session) {
    return <Navigate to="/login" state={{ returnTo: safeReturnPath(returnTo) }} replace />
  }
  const message = !isLoading && (authError || (!session
    ? 'No confirmed session was found. Open your latest confirmation email, or return to signup.'
    : currentResult?.error))

  if (!isLoading && !authError && session && currentResult?.destination) {
    if (currentResult.destination === requiredDestination) return <>{children}</>
    return <Navigate to={destinationWithReturnPath(currentResult.destination, result?.callbackReturnTo ?? returnTo)} replace />
  }

  return (
    <AuthLayout variant="entry">
      <h1>{message ? 'Unable to continue' : callback ? 'Confirming your account…' : 'Checking your account…'}</h1>
      {message ? <>
        <p className="auth-error" role="alert">{message}</p>
        {session && !authError && <button className="auth-submit mt-6" type="button" onClick={() => setAttempt(value => value + 1)}>Try again</button>}
        {error && <button className="auth-submit mt-6" type="button" onClick={() => window.location.reload()}>Reload page</button>}
        {session ? <LogoutButton /> : <Link className="auth-back mr-6" to="/login">Log in</Link>}
        <Link className="auth-back" to="/signup">Back to signup</Link>
      </> : <p className="auth-copy" role="status" aria-live="polite">Please wait while we check your session and prepare your next step.</p>}
    </AuthLayout>
  )
}
