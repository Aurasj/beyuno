import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { supabase } from '../lib/supabase'
import { notificationService } from '../notifications/notification-service'
export function NotificationRedirectPage(){
 const {user,session,isAuthenticated}=useAuth(),{deliveryId}=useParams(),navigate=useNavigate(),[failed,setFailed]=useState(false)
 useEffect(()=>{const abort=new AbortController();if(user&&isAuthenticated&&deliveryId)void notificationService(supabase,user.id).resolve(deliveryId,abort.signal).then(path=>{if(!abort.signal.aborted)void navigate(path,{replace:true})},()=>{if(!abort.signal.aborted)setFailed(true)});return()=>abort.abort()},[user,session?.access_token,isAuthenticated,deliveryId,navigate])
 return <p role="status">{failed?'This update could not be opened.':'Checking this update…'} <Link to="/app/today">Go to Today</Link></p>
}
