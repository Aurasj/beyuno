import { Outlet, useLocation } from 'react-router-dom'
import type { AuthDestination } from './auth-destination'
import { AuthResolution } from '../components/AuthResolution'
import { AuthLayout } from '../components/AuthLayout'
import { LogoutButton } from '../components/LogoutButton'
import { AppShell } from '../components/AppShell'

// Navigation protection only: Supabase RLS enforces data access.
export function ProtectedRoute({ destination, layout = 'default' }: { destination: AuthDestination; layout?: 'default' | 'chat' }) {
  const location = useLocation()
  // Keep standalone onboarding access; ordinary app logout lives in Settings.
  const showLogout = destination === '/onboarding' || location.pathname.replace(/\/$/, '') === '/app/settings'
  const content = <><Outlet />{showLogout && <LogoutButton />}</>
  return (
    <AuthResolution requiredDestination={destination} returnTo={location.pathname}>
      {destination === '/app/today' && layout !== 'chat'
        ? <AppShell>{content}</AppShell>
        : <AuthLayout variant={destination === '/onboarding' ? 'entry' : layout}>{content}</AuthLayout>}
    </AuthResolution>
  )
}
