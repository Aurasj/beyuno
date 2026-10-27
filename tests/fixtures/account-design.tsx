import { createRoot } from 'react-dom/client'
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom'
import { AuthContext } from '../../src/auth/useAuth'
import type { AuthState } from '../../src/auth/auth-store'
import { AppShell } from '../../src/components/AppShell'
import { NotificationControls } from '../../src/notifications/NotificationControls'
import { AuthLayout } from '../../src/components/AuthLayout'
import { LogoutButton } from '../../src/components/LogoutButton'
import { SettingsPage } from '../../src/pages/SettingsPage'
import { AccountPrivacyPage } from '../../src/pages/AccountPrivacyPage'
import { AccountDeletionPage } from '../../src/pages/AccountDeletionPage'
import { SafetyAccess, SafetyPage } from '../../src/pages/SafetyPage'
import { LegalPlaceholderPage } from '../../src/pages/LegalPlaceholderPage'
import { NotFoundPage } from '../../src/pages/NotFoundPage'
import { RouteErrorPage } from '../../src/pages/RouteErrorPage'
import '../../src/index.css'
const mode=new URLSearchParams(location.search).get('auth'),user={id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'}
const session=mode==='anonymous'?null:{user,access_token:'offline-only'} as AuthState['session']
const auth={session,user:session?.user??null,isLoading:mode==='loading',error:mode==='error'?'Session unconfirmed':null,callbackError:null,recovery:mode==='recovery'?'active':'none',isResetting:false,passwordUpdated:false,isAuthenticated:!!session,signOut:async()=>true,resetPassword:async()=>({error:'not_used'}),finishRecovery:async()=>true} as const
const router=createBrowserRouter([
 {path:'/app/settings',element:session?<AppShell><SettingsPage/><LogoutButton/></AppShell>:<Navigate to="/login" replace/>},
 {path:'/offer',element:<AuthLayout variant="entry"><NotificationControls offer/></AuthLayout>},
 {path:'/account-privacy',element:<AccountPrivacyPage/>},
 {path:'/account-deletion',element:<AccountDeletionPage/>},
 {element:<SafetyAccess/>,children:[{path:'/app/safety',element:<SafetyPage/>}]},
 {path:'/terms',element:<LegalPlaceholderPage document="terms"/>},{path:'/privacy',element:<LegalPlaceholderPage document="privacy"/>},
 {path:'/error-preview',element:<RouteErrorPage/>},
 {path:'/login',element:<h1>Login destination</h1>},{path:'/reset-password',element:<h1>Recovery destination</h1>},
 {path:'*',element:<NotFoundPage/>},
])
createRoot(document.getElementById('root')!).render(<AuthContext.Provider value={auth}><RouterProvider router={router}/></AuthContext.Provider>)
