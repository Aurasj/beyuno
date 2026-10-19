import { useEffect, useState } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { supabase } from '../lib/supabase'
import { createDailyService } from '../daily/daily-service'

export function MatchRedirectPage() {
 const auth=useAuth(),{matchId}=useParams()
 const [result,setResult]=useState<{key:string;id:string|null}|null>(null)
 const key=`${auth.user?.id}:${matchId}:${auth.session?.access_token}`
 useEffect(()=>{
  const abort=new AbortController();let active=true
  if(auth.user && !auth.isLoading && !auth.error && auth.recovery==='none' && matchId){
   void createDailyService(supabase,auth.user.id).resolveMatch(matchId,abort.signal).then(id=>{if(active)setResult({key,id})}).catch(()=>{if(active)setResult({key,id:null})})
  }
  return()=>{active=false;abort.abort()}
 },[key,auth.user,auth.isLoading,auth.error,auth.recovery,matchId])
 if(!auth.user || auth.isLoading || auth.error || auth.recovery!=='none' || result?.key!==key)return <p role="status">Checking your conversation…</p>
 return result.id ? <Navigate replace to={`/app/chat/${result.id}`} /> : <><h1>Conversation unavailable</h1><Link to="/app/today">Back to Today</Link></>
}
