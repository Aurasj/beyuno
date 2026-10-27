import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { AuthContext } from '../../src/auth/useAuth'
import type { AuthState } from '../../src/auth/auth-store'
import { ProtectedRoute } from '../../src/auth/ProtectedRoute'
import { OnboardingPage } from '../../src/pages/OnboardingPage'
import { ProfilePage } from '../../src/pages/ProfilePage'
import { EditProfilePage } from '../../src/pages/EditProfilePage'
import { ProfileDetailsPage } from '../../src/pages/ProfileDetailsPage'
import { PreferencesPage } from '../../src/pages/PreferencesPage'
import { DisclosureEnrollmentPage } from '../../src/pages/DisclosureEnrollmentPage'
import { LoginPage } from '../../src/pages/LoginPage'
import { mode, user } from './profile-design-services'
import '../../src/index.css'

const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  { element: <ProtectedRoute destination="/onboarding" />, children: [{ path: '/onboarding', element: <OnboardingPage /> }] },
  { element: <ProtectedRoute destination="/app/today" />, children: [
    { path: '/app/today', element: <h1>Today sentinel</h1> },
    { path: '/app/profile', element: <ProfilePage /> },
    { path: '/app/profile/edit', element: <EditProfilePage /> },
    { path: '/app/profile/interests', element: <ProfileDetailsPage /> },
    { path: '/app/profile/photos', element: <ProfileDetailsPage photos /> },
    { path: '/app/preferences', element: <PreferencesPage /> },
    { path: '/app/disclosure', element: <DisclosureEnrollmentPage /> },
  ] },
])
export function Preview() {
  const makeSession = () => ({ user: user(), access_token: 'offline-preview' }) as AuthState['session']
  const [session, setSession] = useState(mode === 'anonymous' ? null : makeSession)
  useEffect(() => {
    const change = () => setSession(makeSession())
    window.addEventListener('preview-account', change)
    return () => window.removeEventListener('preview-account', change)
  }, [])
  return <AuthContext.Provider value={{ session, user: session?.user ?? null, isLoading: false, error: null, callbackError: null, recovery: 'none', isResetting: false, passwordUpdated: false,
    isAuthenticated: !!session, signOut: async () => { setSession(null); return true }, resetPassword: async () => ({ error: 'Not implemented in preview' }), finishRecovery: async () => false }}>
    <RouterProvider router={router} />
  </AuthContext.Provider>
}
createRoot(document.getElementById('root')!).render(<Preview />)
