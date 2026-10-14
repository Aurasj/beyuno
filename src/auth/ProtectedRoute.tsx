import { Outlet, useLocation } from 'react-router-dom'
import type { AuthDestination } from './auth-destination'
import { AuthResolution } from '../components/AuthResolution'
import { AuthLayout } from '../components/AuthLayout'
import { LogoutButton } from '../components/LogoutButton'

// Navigation protection only: Supabase RLS enforces data access.
export function ProtectedRoute({ destination, layout = 'default' }: { destination: AuthDestination; layout?: 'default' | 'chat' }) {
  const location = useLocation()
  return (
    <AuthResolution requiredDestination={destination} returnTo={location.pathname}>
      <AuthLayout variant={layout}>
        <Outlet />
        <LogoutButton />
      </AuthLayout>
    </AuthResolution>
  )
}
