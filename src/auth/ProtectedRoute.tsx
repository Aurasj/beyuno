import { Outlet, useLocation } from 'react-router-dom'
import type { AuthDestination } from './auth-destination'
import { AuthResolution } from '../components/AuthResolution'
import { AuthLayout } from '../components/AuthLayout'
import { LogoutButton } from '../components/LogoutButton'

// Navigation protection only: Supabase RLS enforces data access.
export function ProtectedRoute({ destination }: { destination: AuthDestination }) {
  const location = useLocation()
  return (
    <AuthResolution requiredDestination={destination} returnTo={location.pathname}>
      <AuthLayout>
        <Outlet />
        <LogoutButton />
      </AuthLayout>
    </AuthResolution>
  )
}
