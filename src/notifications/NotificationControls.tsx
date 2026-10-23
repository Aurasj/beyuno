import { useEffect, useState } from 'react'
import { useAuth } from '../auth/useAuth'
import { supabase } from '../lib/supabase'
import { enableDevice, pushSupported, reconcileDevice } from './device'
import { notificationService } from './notification-service'
import type { NotificationStatus } from './notification-service'
export function NotificationControls({offer=false}:{offer?:boolean}){
 const {user,isAuthenticated}=useAuth(),[status,setStatus]=useState<NotificationStatus|null>(null),[error,setError]=useState(false),[busy,setBusy]=useState(false)
 useEffect(()=>{let alive=true;if(user&&isAuthenticated)void notificationService(supabase,user.id).status().then(v=>{if(alive)setStatus(v)},()=>{if(alive)setError(true)});return()=>{alive=false}},[user,isAuthenticated])
 if(!user||!isAuthenticated)return null
 const supported=pushSupported()
 if(offer&&(!status?.available||status.enabled||status.dismissed||!supported||Notification.permission==='denied'))return null
 async function action(enabled: boolean|null){
  if(!user||busy)return
  // Request permission synchronously from this explicit click (including iOS).
  const permission=enabled===true&&supported?Notification.requestPermission():null
  setBusy(true);setError(false)
  try{
   const service=notificationService(supabase,user.id)
   if(enabled===true){
    if(!permission)throw Error('Unsupported.')
    const result=await permission
    if(result!=='granted'){setStatus(await service.set(null,true));return}
    await enableDevice(supabase,user.id,Promise.resolve(result))
   }else await service.set(enabled,enabled===null)
   setStatus(await service.status());await reconcileDevice(supabase,user.id)
  }catch{setError(true)}finally{setBusy(false)}
 }
 return <section className="auth-notice" aria-busy={busy}><h2>Notifications</h2><p>Optional, discreet alerts for a new match, messages and the daily conversation reminder. No names or message text. Turning these off applies to all your devices.</p>
  {!supported&&<p>This browser cannot enable push here. On iPhone, add Beyuno to the Home Screen and open it there first.</p>}
  {!status?.available?<p>Notifications are not available in this environment yet.</p>:<><p>{status.enabled?'Notifications are enabled for subscribed devices.':'Notifications are off.'} {supported&&Notification.permission==='denied'?'This browser has blocked permission. You can change that in browser settings.':''}</p>
  {supported&&<button type="button" className="chat-text-button" disabled={busy||Notification.permission==='denied'} onClick={()=>void action(true)}>Enable on this device</button>}
  {status.enabled&&<button type="button" className="chat-text-button" disabled={busy} onClick={()=>void action(false)}>Turn off all notifications</button>}
  {offer&&<button type="button" className="chat-text-button" disabled={busy} onClick={()=>void action(null)}>Not now</button>}</>}
  {status?.enabled&&!status.available&&<button type="button" className="chat-text-button" disabled={busy} onClick={()=>void action(false)}>Turn off all notifications</button>}
  {error&&<p role="alert">We couldn’t confirm notification settings. Reload to check. Beyuno still works without notifications.</p>}
 </section>
}
