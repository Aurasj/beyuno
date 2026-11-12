import { createBrowserRouter } from 'react-router-dom'
import { InstallLayout } from '../pwa/InstallExperience'

import { LandingPage } from '../pages/LandingPage'
import { LoginPage } from '../pages/LoginPage'
import { ForgotPasswordPage } from '../pages/ForgotPasswordPage'
import { ResetPasswordPage } from '../pages/ResetPasswordPage'
import { SignupPage } from '../pages/SignupPage'
import { VerifyEmailPage } from '../pages/VerifyEmailPage'
import { AuthCallbackPage } from '../pages/AuthCallbackPage'
import { LegalPlaceholderPage } from '../pages/LegalPlaceholderPage'
import { OnboardingPage } from '../pages/OnboardingPage'
import { NotificationRedirectPage } from '../pages/NotificationRedirectPage'
import { TodayPage } from '../pages/TodayPage'
import { ChatPage } from '../pages/ChatPage'
import { MatchRedirectPage } from '../pages/MatchRedirectPage'
import { ConnectionsPage } from '../pages/ConnectionsPage'
import { ProfilePage } from '../pages/ProfilePage'
import { EditProfilePage } from '../pages/EditProfilePage'
import { ProfileDetailsPage } from '../pages/ProfileDetailsPage'
import { SettingsPage } from '../pages/SettingsPage'
import { AccountDeletionPage } from '../pages/AccountDeletionPage'
import { AccountPrivacyPage } from '../pages/AccountPrivacyPage'
import { DisclosureEnrollmentPage } from '../pages/DisclosureEnrollmentPage'
import { PreferencesPage } from '../pages/PreferencesPage'
import { ProtectedRoute } from '../auth/ProtectedRoute'
import { NotFoundPage } from '../pages/NotFoundPage'
import { RouteErrorPage } from '../pages/RouteErrorPage'
import { SafetyAccess, SafetyPage } from '../pages/SafetyPage'

export const router = createBrowserRouter([{element: <InstallLayout />, children: [
  { path: '/account-deletion', element: <AccountDeletionPage /> },
  { path: '/account-privacy', element: <AccountPrivacyPage /> },
  ...(import.meta.env.DEV?[{path:'/__dev/safety',lazy:()=>import('../safety/demo/SafetyDemoPage')}]:[]),
  {element:<SafetyAccess/>,children:[{path:'/app/safety',element:<SafetyPage/>},{path:'/app/moderation',element:<SafetyPage moderation/>}]},
  ...(import.meta.env.DEV ? [{path:'/__dev/today',lazy:()=>import('../daily/demo/TodayDemoPage')}] : []),
  ...(import.meta.env.DEV ? [{ path: '/__dev/chat', lazy: () => import('../chat/demo/ChatDemoPage') },{ path: '/__dev/interests', lazy: () => import('../profile/demo/InterestsDemoPage') }] : []),
  { path: '/forgot-password', element: <ForgotPasswordPage /> },
  { path: '/reset-password', element: <ResetPasswordPage /> },
  {
    path: '/auth/callback',
    element: <AuthCallbackPage />,
  },
  {
    path: '/',
    element: <LandingPage />,
  },
  {
    path: '/login',
    element: <LoginPage />,
  },
  {
    path: '/signup',
    element: <SignupPage />,
  },
  {
    path: '/verify-email',
    element: <VerifyEmailPage />,
  },
  {
    path: '/terms',
    element: <LegalPlaceholderPage document="terms" />,
  },
  {
    path: '/privacy',
    element: <LegalPlaceholderPage document="privacy" />,
  },
  {
    element: <ProtectedRoute destination="/onboarding" />,
    children: [{ path: '/onboarding', element: <OnboardingPage /> }],
  },
  {
    element: <ProtectedRoute destination="/app/today" />,
    children: [
      { path: '/app/today', element: <TodayPage /> },
      { path: '/app/notification/:deliveryId', element: <NotificationRedirectPage /> },
      { path: '/app/connections', element: <ConnectionsPage /> },
      { path: '/app/profile', element: <ProfilePage /> },
      { path: '/app/profile/edit', element: <EditProfilePage /> },
      { path: '/app/profile/interests', element: <ProfileDetailsPage /> },
      { path: '/app/profile/photos', element: <ProfileDetailsPage photos /> },
      { path: '/app/settings', element: <SettingsPage /> },
      { path: '/app/disclosure', element: <DisclosureEnrollmentPage /> },
      { path: '/app/preferences', element: <PreferencesPage /> },
    ],
  },
  {
    element: <ProtectedRoute destination="/app/today" layout="chat" />,
    children: [
      { path: '/app/chat', element: <ChatPage /> },
      { path: '/app/chat/:conversationId', element: <ChatPage /> },
      { path: '/app/match/:matchId', element: <MatchRedirectPage /> },
    ],
  },
  { path: '*', element: <NotFoundPage /> },
].map(route => ({ ...route, errorElement: <RouteErrorPage /> }))}])
