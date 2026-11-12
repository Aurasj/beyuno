import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { createDestinationResolver } from '../auth/auth-destination'
import { supabase } from '../lib/supabase'
import { Wordmark } from '../components/Wordmark'
import { Surface } from '../components/ui/Surface'
import '../styles/navigation-auth.css'

const resolveDestination = createDestinationResolver(supabase)

export function LandingPage() {
  const auth = useAuth()
  const [verifiedAuth, setVerifiedAuth] = useState<typeof auth | null>(null)

  useEffect(() => {
    if (!auth.isAuthenticated || !auth.session) return
    let active = true
    void resolveDestination(auth.session).then(result => {
      if (active) setVerifiedAuth(result.destination ? auth : null)
    })
    return () => { active = false }
  }, [auth])

  const canContinue = auth.isAuthenticated && verifiedAuth === auth
  return (
    <main className="landing-page">
      <div className="landing-content">
        <Wordmark />
        <h1>
          One person. One day. No swiping.
        </h1>
        <p className="landing-intro">A calmer way to meet. Start with a conversation, and see what grows.</p>
        <nav aria-label="Get started" className="landing-actions">
          {canContinue ? (
            <Link className="beyuno-button" to="/app/today">Go to Today</Link>
          ) : (
            <>
              <Link className="beyuno-button" to="/signup">Create account</Link>
              <Link className="beyuno-button beyuno-button--secondary" to="/login">Log in</Link>
            </>
          )}
        </nav>
        <div className="landing-explanations">
          <Surface as="section"><h2>One a day</h2><p>Up to one compatible person per daily round. No endless browsing.</p></Surface>
          <Surface as="section"><h2>Talk first</h2><p>Get to know each other through conversation. Photos stay private until mutual approval.</p></Surface>
          <Surface as="section"><h2>Keep what matters</h2><p>Both choose Keep? Your conversation becomes a lasting Connection.</p></Surface>
        </div>
        <footer className="landing-footer">
          <p>Local development · 18+ · Legal documents are pending owner approval.</p>
          <div lang="en"><Link to="/terms">Terms of Service</Link><Link to="/privacy">Privacy Policy</Link></div>
        </footer>
      </div>
    </main>
  )
}
