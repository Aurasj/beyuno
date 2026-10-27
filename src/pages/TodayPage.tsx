import { useEffect, useMemo, useRef, useState } from 'react'
import { NotificationControls } from '../notifications/NotificationControls'
import { useAuth } from '../auth/useAuth'
import { supabase } from '../lib/supabase'
import { createDailyService } from '../daily/daily-service'
import type { DailyStatus } from '../daily/daily-service'
import { TodayView } from '../daily/TodayView'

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
 return <TodayView status={status} error={error} busy={busy} refresh={()=>void refresh.current()} change={()=>void toggle()}/>
}
