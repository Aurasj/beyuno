import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '../auth/useAuth'
import { supabase } from '../lib/supabase'
import { enableDevice, pushSupported, readDeviceSubscription, reconcileDevice } from './device'
import { notificationService } from './notification-service'
import type { NotificationStatus } from './notification-service'
import { Surface } from '../components/ui/Surface'
import { Button } from '../components/ui/Button'
import '../styles/account-design.css'

function environment() {
 const apple = /iPad|iPhone|iPod/.test(navigator.userAgent) || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1
 const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
 return { supported: pushSupported(), homeScreen: apple && !standalone, permission: 'Notification' in window ? Notification.permission : null }
}
export function NotificationControls({offer=false}:{offer?:boolean}) {
 const auth=useAuth()
 if(!auth.user||!auth.isAuthenticated)return null
 return <Controls key={`${auth.user.id}:${auth.session?.access_token ?? ''}`} userId={auth.user.id} offer={offer}/>
}
function Controls({userId,offer}:{userId:string;offer:boolean}) {
 const [status,setStatus]=useState<NotificationStatus|null>(null),[error,setError]=useState(false),[busy,setBusy]=useState(false)
 const [device,setDevice]=useState<'checking'|'unavailable'|'subscribed'|'not_subscribed'|'other_session'>('checking')
 const alive=useRef(false),pending=useRef(false),epoch=useRef(0)
 const read=useCallback(async()=>{
  const current=++epoch.current,valid=()=>alive.current&&current===epoch.current
  setDevice('checking')
  try {
   const next=await notificationService(supabase,userId).status()
   if(!valid())return
   setStatus(next);setError(false)
   const env=environment()
   if(!env.supported||env.homeScreen){setDevice('unavailable');return}
   try {const value=await readDeviceSubscription(supabase,userId);if(valid())setDevice(value)}
   catch {if(valid())setDevice('unavailable')}
  }catch{if(valid()){setStatus(null);setError(true);setDevice('unavailable')}}
 },[userId])
 useEffect(()=>{
  alive.current=true
  queueMicrotask(()=>{if(alive.current)void read()})
  const focus=()=>{if(!pending.current&&document.visibilityState==='visible')void read()}
  window.addEventListener('focus',focus)
  return()=>{alive.current=false;window.removeEventListener('focus',focus)}
 },[read])
 const env=environment(),canEnable=env.supported&&!env.homeScreen&&env.permission!=='denied'
 if(offer&&(!status?.available||status.enabled||status.dismissed||!canEnable))return null
 async function action(enabled:boolean|null) {
  if(pending.current||enabled===true&&!canEnable)return
  pending.current=true;epoch.current++
  setBusy(true);setError(false)
  try {
   // Permission remains tied to the explicit user gesture, never an effect.
   const permission=enabled===true?Notification.requestPermission():null
   const service=notificationService(supabase,userId)
   if(enabled===true){
    const result=await permission
    if(result!=='granted'){const next=await service.set(null,true);if(alive.current)setStatus(next);return}
    await enableDevice(supabase,userId,Promise.resolve(result))
   }else await service.set(enabled,enabled===null)
   await reconcileDevice(supabase,userId)
   if(alive.current)await read()
  }catch{if(alive.current){setStatus(null);setError(true)}}
  finally{pending.current=false;if(alive.current)setBusy(false)}
 }
 const subscription={checking:'Checking…',unavailable:'Could not verify on this device',subscribed:'Local subscription matches this account and session',not_subscribed:'No local subscription',other_session:'Not verified for this account and session'}[device]
 return <div className="account-design"><Surface as="section" className="account-section notification-controls" aria-label="Notifications" aria-busy={busy}>
  <h2>Notifications</h2><p>Optional alerts for matches, messages and conversation reminders. No names or message text.</p>
  {!status&&!error&&<p role="status">Checking notification settings…</p>}
  {status&&<>
   <label className="notification-toggle"><input type="checkbox" role="switch" aria-label="Web Push notifications" checked={status.enabled} disabled={busy||!status.enabled&&(!status.available||!canEnable)} onChange={e=>void action(e.target.checked)}/><span>Notifications for all devices<br/><small>{status.enabled?'On for authorized subscribed devices':'Off'}</small></span></label>
   {!status.available&&<p>Notifications are not available in this environment yet.</p>}
   <p>Off applies to every device. Re-enabling resumes future alerts only.</p>
  </>}
  <div className="notification-device"><h3>This device</h3>
   <dl><dt>Permission</dt><dd>{env.permission==='granted'?'Allowed':env.permission==='denied'?'Blocked in browser settings':env.permission==='default'?'Not requested':'Not supported'}</dd><dt>Local subscription</dt><dd>{subscription}</dd></dl>
   {env.homeScreen?<p>On iPhone or iPad, add Beyuno to the Home Screen using Safari, then open the installed app to enable notifications.</p>:!env.supported?<p>This browser cannot enable push here. You can keep using Beyuno normally.</p>:env.permission==='denied'?<p>This browser has blocked permission. Change it in browser settings if you want alerts; Beyuno will not prompt again here.</p>:env.permission==='default'?<p>Permission is requested only when you choose to enable notifications.</p>:null}
   <p>Local subscription information does not confirm delivery. Server authorization is checked before each alert.</p>
  </div>
  <div className="notification-actions">
   {status?.enabled&&status.available&&canEnable&&device!=='checking'&&device!=='subscribed'&&<Button variant="secondary" loading={busy} onClick={()=>void action(true)}>Enable on this device</Button>}
   {offer&&<Button variant="ghost" disabled={busy} onClick={()=>void action(null)}>Not now</Button>}
   {!offer&&<Button variant="ghost" disabled={busy||device==='checking'} onClick={()=>void read()}>Check notification settings</Button>}
  </div>
  {error&&<p role="alert">We couldn’t confirm notification settings. Check again before making another change. Beyuno still works without notifications.</p>}
 </Surface></div>
}
