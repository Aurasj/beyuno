import { Link } from 'react-router-dom'
import { AuthLayout } from '../components/AuthLayout'

export function LegalPlaceholderPage({ document }: { document: 'terms' | 'privacy' }) {
  return (
    <AuthLayout>
      <h1>{document === 'terms' ? 'Terms of Service' : 'Privacy Policy'}</h1>
      <div className="auth-notice"><strong>Development-only placeholder — not a legal document.</strong></div>
      <p className="auth-copy">This document has not yet been drafted or approved. Actual legal documents are required before public launch.</p>
      {document === 'terms' && <p className="auth-copy">Version <strong>dev-0.1</strong> is used only to test the local signup and acceptance flow. It must not be submitted to a remote or production Supabase project.</p>}
      <Link className="auth-back" to="/signup">Back to signup</Link>
    </AuthLayout>
  )
}
