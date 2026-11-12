import { Link, Navigate } from 'react-router-dom'
import { AuthLayout } from '../components/AuthLayout'
import { useAuth } from '../auth/useAuth'
import { PrivacyControls } from '../privacy/PrivacyControls'

// Privacy access does not depend on completing onboarding or matching eligibility.
export function AccountPrivacyPage() {
  const auth = useAuth()
  if (auth.isLoading) return <AuthLayout variant="entry"><p role="status">Checking your session…</p></AuthLayout>
  if (auth.error) return <AuthLayout variant="entry"><p role="alert">Your session could not be verified.</p><Link to="/login" state={{ returnTo: '/account-privacy' }}>Log in</Link></AuthLayout>
  if (auth.recovery !== 'none') return <Navigate to="/reset-password" replace/>
  if (!auth.user) return <Navigate to="/login" state={{ returnTo: '/account-privacy' }} replace/>
  return <AuthLayout variant="entry" className="account-privacy-page"><Link className="account-back" to="/app/profile">Back to Profile</Link><h1>Account privacy</h1><PrivacyControls key={auth.user.id}/></AuthLayout>
}
