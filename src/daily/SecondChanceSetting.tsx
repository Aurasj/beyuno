import {useEffect,useMemo,useRef,useState} from 'react'
import {useAuth} from '../auth/useAuth'
import {supabase} from '../lib/supabase'
import {createSecondChanceService} from './participation-settings'
export function SecondChanceSetting(){
 const auth=useAuth()
 return auth.user&&!auth.isLoading&&!auth.error&&auth.recovery==='none'?<Setting key={`${auth.user.id}:${auth.session?.access_token}`} userId={auth.user.id}/>:null
}
function Setting({userId}:{userId:string}){
 const service=useMemo(()=>createSecondChanceService(supabase,userId),[userId]),[value,setValue]=useState<{allowed:boolean;revision:number}|null>(null),[error,setError]=useState(false),[busy,setBusy]=useState(false),[attempt,setAttempt]=useState(0)
 const pending=useRef(false),alive=useRef(false)
 useEffect(()=>{const lifetime=alive;lifetime.current=true;let current=true
  void service.load().then(v=>{if(current){setValue(v);setError(false)}}).catch(()=>{if(current){setValue(null);setError(true)}})
  return()=>{current=false;lifetime.current=false}
 },[service,attempt])
 async function change(allowed:boolean){if(!value||pending.current)return;pending.current=true;setBusy(true)
  try{await service.save(allowed,value.revision,crypto.randomUUID());const next=await service.load();if(alive.current){setValue(next);setError(false)}}catch{if(alive.current){setValue(null);setError(true)}}finally{pending.current=false;if(alive.current)setBusy(false)}
 }
 return <section className="auth-notice" aria-busy={busy}><h2>Second chances</h2><p className="auth-hint">Allow second chances defaults to on. If enabled in a future release, a pair may receive one rematch after at least 30 days, only when both people permit it. Second-chance matching is not enabled now. This preference does not start or resume matching.</p>
  {value?<label className="auth-label"><input type="checkbox" checked={value.allowed} disabled={busy} onChange={e=>void change(e.target.checked)}/> Allow second chances</label>:<p role={error?'alert':'status'}>{error?'We couldn’t confirm this setting. Reload before trying again.':'Loading your setting…'}</p>}
  {error&&<button type="button" className="chat-text-button" onClick={()=>setAttempt(n=>n+1)}>Reload setting</button>}
 </section>
}
