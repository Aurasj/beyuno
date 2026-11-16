import { loadPublicRegistrationStatus } from './public-registration'
import type { Session, SupabaseClient } from '@supabase/supabase-js'

export type AuthDestination = '/signup' | '/onboarding' | '/app/today'
export type DestinationResult = { destination: AuthDestination; error?: never } | { destination?: never; error: string }

export function createDestinationResolver(client: SupabaseClient) {
  const pending = new WeakMap<Session, Promise<DestinationResult>>()

  async function resolve(session: Session): Promise<DestinationResult> {
    try {
      // Verify the current user with Auth before querying their RLS-protected row.
      const { data: { user }, error: userError } = await client.auth.getUser()
      if (userError || !user || user.id !== session.user.id) {
        return { error: 'We couldn’t verify your session. Please check your connection, or log out and sign in again.' }
      }
      if (!user.email_confirmed_at) return { error: 'Please confirm your email using the link in your latest confirmation email.' }
      const registration = await loadPublicRegistrationStatus(client,user.id)
      if (registration.state === 'pending' || registration.state === 'closed') return { destination: '/signup' }
      const { data: profile, error } = await client.from('profiles')
        .select('onboarding_completed_at').eq('id', user.id).maybeSingle()
      if (error) return { error: 'We couldn’t load your profile. Check your connection and try again.' }
      if (!profile || !Object.hasOwn(profile, 'onboarding_completed_at')) {
        return { error: 'Your profile could not be found. Please contact the app developer.' }
      }
      if (profile.onboarding_completed_at === null) return { destination: '/onboarding' }
      if (typeof profile.onboarding_completed_at !== 'string' || !Number.isFinite(Date.parse(profile.onboarding_completed_at))) {
        return { error: 'Your profile status could not be read. Please contact the app developer.' }
      }
      return { destination: '/app/today' }
    } catch {
      return { error: 'We couldn’t check your account. Check your connection and try again.' }
    }
  }

  return (session: Session) => {
    const existing = pending.get(session)
    if (existing) return existing
    const request = resolve(session).finally(() => pending.delete(session))
    pending.set(session, request)
    return request
  }
}

// Call only after SDK initialization. Discard the callback's entire query and
// fragment without reading credentials or reflecting untrusted error text.
export function cleanCallbackUrl(browser: Pick<Window, 'location' | 'history'>) {
  if (['/auth/callback', '/reset-password'].includes(browser.location.pathname)) {
    browser.history.replaceState(browser.history.state, '', browser.location.pathname)
  }
}
