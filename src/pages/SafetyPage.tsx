import {useMemo} from 'react'
import {Link,Navigate,Outlet,useLocation,useSearchParams} from 'react-router-dom'
import {useAuth} from '../auth/useAuth'
import {supabase} from '../lib/supabase'
import {AuthLayout} from '../components/AuthLayout'
import {LogoutButton} from '../components/LogoutButton'
import {createSafetyService} from '../safety/safety-service'
import {SafetyCenter} from '../safety/SafetyCenter'
import {SafetyActions} from '../safety/SafetyActions'
import {ModerationPanel} from '../safety/ModerationPanel'
import {isUuid} from '../chat/chat-contract'
import {safeReturnPath} from '../auth/return-path'
import '../safety/safety.css'
// Appeals remain reachable independently of onboarding/destination routing.
// AuthProvider remains central; every RPC verifies identity and authorization.
export function SafetyAccess(){
 const auth=useAuth(),location=useLocation()
 const returnTo=safeReturnPath(location.pathname+location.search)??safeReturnPath(location.pathname)
 if(auth.isLoading)return <AuthLayout variant="entry"><p role="status">Checking your session…</p></AuthLayout>
 if(auth.error)return <AuthLayout variant="entry"><p role="alert">Couldn’t verify your session. Please sign in again.</p><Link to="/login" state={{returnTo}}>Login</Link></AuthLayout>
 if(auth.recovery!=='none')return <Navigate to="/reset-password" replace/>
 if(!auth.user)return <Navigate to="/login" state={{returnTo}} replace/>
 return <AuthLayout variant="entry"><Outlet key={`${auth.user.id}:${auth.session?.expires_at}`}/><LogoutButton/></AuthLayout>
}
export function SafetyPage({moderation=false}: {moderation?:boolean}){
 const auth=useAuth(),[params]=useSearchParams(),conversation=params.get('conversation')
 const service=useMemo(()=>auth.user?createSafetyService(supabase,auth.user.id):null,[auth.user])
 if(!service)return null
 return <><Link className="account-back" to="/app/profile">Back to Profile</Link>{moderation?<ModerationPanel service={service}/>:<><h1>Safety and support</h1><p className="auth-subtitle">You can ask for help without continuing a conversation.</p>{conversation&&isUuid(conversation)&&<SafetyActions key={conversation} service={service} conversation={conversation}/>}<SafetyCenter service={service}/></>}
 <nav className="safety-links" aria-label="Related privacy and settings"><Link to="/account-privacy" lang="en">Account privacy</Link><Link to="/app/disclosure" lang="en">Disclosure choices</Link><Link to="/app/settings">Settings</Link>{moderation&&<Link to="/app/safety">My safety notices</Link>}</nav></>
}
