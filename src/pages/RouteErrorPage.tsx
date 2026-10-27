import { Link } from 'react-router-dom'
import { AuthLayout } from '../components/AuthLayout'

// Deliberately omit exception messages, request URLs and stack traces.
export function RouteErrorPage() {
  return (
    <AuthLayout variant="entry">
      <h1>Something went wrong</h1>
      <p className="auth-copy">We couldn’t open this page. Please try again, or return home.</p>
      <button className="auth-submit mt-6" type="button" onClick={() => window.location.reload()}>Reload page</button>
      <Link className="auth-back" to="/">Back to home</Link>
    </AuthLayout>
  )
}
