// Isolated preview: real shell, Auth forms/resolution and guards; fake Auth only.
// Main page bodies are inert sentinels: this phase does not test feature services.
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, Outlet, Route, Routes } from 'react-router-dom'
import { AuthContext } from '../../src/auth/useAuth'
import type { AuthState } from '../../src/auth/auth-store'
import { ProtectedRoute } from '../../src/auth/ProtectedRoute'
import { SafetyAccess } from '../../src/pages/SafetyPage'
import { AccountPrivacyPage } from '../../src/pages/AccountPrivacyPage'
import { LandingPage } from '../../src/pages/LandingPage'
import { LoginPage } from '../../src/pages/LoginPage'
import { SignupPage } from '../../src/pages/SignupPage'
import { VerifyEmailPage } from '../../src/pages/VerifyEmailPage'
import { ForgotPasswordPage } from '../../src/pages/ForgotPasswordPage'
import { ResetPasswordPage } from '../../src/pages/ResetPasswordPage'
import { AuthCallbackPage } from '../../src/pages/AuthCallbackPage'
import { previewMode, previewUser } from './navigation-auth-supabase'
import '../../src/index.css'

export function Preview() {
  const [session, setSession] = useState<AuthState['session']>(['complete', 'incomplete', 'stale', 'invalid-callback'].includes(previewMode)
    ? { user: previewUser, access_token: 'offline-preview', expires_at: 9999999999 } as AuthState['session'] : null)
  useEffect(() => {
    const login = () => setSession({ user: previewUser, access_token: 'offline-preview' } as AuthState['session'])
    window.addEventListener('preview-login', login)
    return () => window.removeEventListener('preview-login', login)
  }, [])
  const auth = { session, user: session?.user ?? null, isLoading: previewMode === 'loading', error: null,
    callbackError: previewMode === 'invalid-callback' ? 'This confirmation link is invalid or expired.' : null,
    recovery: 'none' as const, isResetting: false, passwordUpdated: false,
    isAuthenticated: !!session, signOut: async () => { setSession(null); return true },
    resetPassword: async () => ({ error: 'Preview only' }), finishRecovery: async () => true }
  return <AuthContext.Provider value={auth}><BrowserRouter><Routes>
    <Route path="/" element={<LandingPage />} />
    <Route path="/login" element={<LoginPage />} />
    <Route path="/signup" element={<SignupPage />} />
    <Route path="/verify-email" element={<VerifyEmailPage />} />
    <Route path="/forgot-password" element={<ForgotPasswordPage />} />
    <Route path="/reset-password" element={<ResetPasswordPage />} />
    <Route path="/auth/callback" element={<AuthCallbackPage />} />
    <Route element={<ProtectedRoute destination="/onboarding" />}>
      <Route path="/onboarding" element={<h1>Onboarding sentinel</h1>} />
    </Route>
    <Route element={<ProtectedRoute destination="/app/today" />}>
      <Route path="/app/today" element={<><h1>Today</h1><p>Authorized page preview.</p></>} />
      <Route path="/app/connections" element={<><h1>Connections</h1><p>No private previews.</p></>} />
      <Route path="/app/profile" element={<><h1>Profile</h1><Link to="/app/settings">Settings</Link></>} />
      <Route path="/app/settings" element={<h1>Settings sentinel</h1>} />
    </Route>
    <Route element={<ProtectedRoute destination="/app/today" layout="chat" />}>
      <Route path="/app/chat/:conversationId" element={<h1>Chat sentinel</h1>} />
      <Route path="/app/match/:matchId" element={<h1>Match sentinel</h1>} />
    </Route>
    <Route element={<SafetyAccess />}><Route path="/app/safety" element={<><h1>Safety sentinel</h1><Outlet /></>} /></Route>
    <Route path="/account-privacy" element={<AccountPrivacyPage />} />
  </Routes></BrowserRouter></AuthContext.Provider>
}
createRoot(document.getElementById('root')!).render(<Preview />)
