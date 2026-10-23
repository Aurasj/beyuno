import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { createDestinationResolver } from '../auth/auth-destination'
import { supabase } from '../lib/supabase'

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
    <main className="min-h-screen bg-zinc-950 text-white">
      <div className="mx-auto max-w-6xl px-6 py-24">
        <h1 className="text-5xl font-bold">
          One person. One day. No swiping.
        </h1>
        <nav aria-label="Get started" className="mt-8 flex flex-wrap gap-6">
          {canContinue ? (
            <Link className="underline underline-offset-4" to="/app/today">Go to Today</Link>
          ) : (
            <>
              <Link className="underline underline-offset-4" to="/login">Log in</Link>
              <Link className="underline underline-offset-4" to="/signup">Create account</Link>
            </>
          )}
        </nav>
      </div>
    </main>
  )
}
