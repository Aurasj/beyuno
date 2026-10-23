import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { NotificationControls } from '../notifications/NotificationControls'
import { useAuth } from '../auth/useAuth'
import { supabase } from '../lib/supabase'
import { createDailyService, dailyCopy } from '../daily/daily-service'
import type { DailyStatus } from '../daily/daily-service'

export function TodayPage() {
 const auth=useAuth()
 if (!auth.user || auth.isLoading || auth.error || auth.recovery !== 'none') return <p role="status">Checking your session…</p>
 return <><TodayContent key={`${auth.user.id}:${auth.session?.access_token}`} userId={auth.user.id} /><NotificationControls key={auth.user.id} offer /></>
}
export function TodayContent({userId,previewService}: {userId:string;previewService?:ReturnType<typeof createDailyService>}) {
 const service=useMemo(()=>previewService ?? createDailyService(supabase,userId),[userId,previewService])
 const [status,setStatus]=useState<DailyStatus|null>(null),[error,setError]=useState(false),[busy,setBusy]=useState(false)
 const epoch=useRef(0), mounted=useRef(false), pending=useRef(false)
 const refresh=useRef<()=>Promise<void>>(async()=>{})
 useEffect(()=>{
  const lifetime=mounted, generation=epoch
  mounted.current=true
  let abort:AbortController|null=null
  refresh.current=async()=>{
   const current=++epoch.current; abort?.abort(); abort=new AbortController()
   setStatus(null);setError(false)
   try { const value=await service.load(abort.signal);if(mounted.current && current===epoch.current)setStatus(value) }
   catch {if(mounted.current && current===epoch.current){setStatus(null);setError(true)}}
  }
  const focus=()=>{if(document.visibilityState==='visible' && !pending.current)void refresh.current()}
  const timer=window.setInterval(focus,60000)
  void refresh.current();window.addEventListener('focus',focus);document.addEventListener('visibilitychange',focus)
  return()=>{lifetime.current=false;generation.current++;abort?.abort();window.clearInterval(timer);window.removeEventListener('focus',focus);document.removeEventListener('visibilitychange',focus)}
 },[service])
 async function toggle() {
  if(!status || pending.current)return
  pending.current=true;setBusy(true);setError(false)
  try{await service.change(!status.enabled,status.revision,crypto.randomUUID());await refresh.current()}
  catch{if(mounted.current){setStatus(null);setError(true)}}
  finally{pending.current=false;if(mounted.current)setBusy(false)}
 }
 return <section aria-busy={busy}><h1>Today</h1><p className="auth-subtitle">One person. One day. No swiping.</p>
  <div className="auth-notice" aria-live="polite">
   {status ? <><h2>{status.state==='disabled'?'Daily matching':status.enabled?'Matching active':'Matching paused'}</h2><p className="auth-copy">{dailyCopy[status.state]}</p>
    {status.next_round && <p className="auth-hint">Next eligible round: {status.next_round} · Europe/Bucharest</p>}
    {status.conversation_id && <Link className="auth-submit" to={`/app/chat/${status.conversation_id}`}>Open conversation</Link>}
    <button className="chat-text-button" type="button" disabled={busy || (!status.enabled && (status.state==='setup' || status.state==='disabled'))} onClick={()=>void toggle()}>{busy?'Saving…':status.enabled?'Pause matching':'Resume matching'}</button>
    <p className="auth-hint">Matching starts automatically after eligible setup. Pausing affects future matching. Disclosure and photo sharing have separate choices.</p>
   </> : <p role={error?'alert':'status'}>{error?'We couldn’t confirm your matching status. Please refresh.':'Checking today’s matching…'}</p>}
   <button className="chat-text-button" type="button" disabled={busy} onClick={()=>void refresh.current()}>Refresh</button>
  </div>
  <nav className="preferences-links" aria-label="Your account"><Link to="/app/preferences">Dating preferences</Link><Link to="/app/disclosure">Disclosure choices</Link><Link to="/app/connections">Connections</Link><Link to="/app/profile">My Profile</Link></nav>
 </section>
}
