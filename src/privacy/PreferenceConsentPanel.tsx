import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { createPreferenceConsentService } from './preference-consent-service'
import type { PreferenceConsent } from './preference-consent-service'
import { SENSITIVE_PREFERENCE_NOTICE } from './sensitive-preference-notice'

export function PreferenceConsentPanel({userId,children,onActiveChange,onWithdrawalConfirmed}:{userId:string;children?:ReactNode;onActiveChange?:(active:boolean)=>void;onWithdrawalConfirmed?:()=>void}) {
 const service=useMemo(()=>createPreferenceConsentService(supabase,userId),[userId])
 const [status,setStatus]=useState<PreferenceConsent|null>(null),[checked,setChecked]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[attempt,setAttempt]=useState(0)
 const [wasActive,setWasActive]=useState(false)
 const pending=useRef(false),alive=useRef(true),onActive=useRef(onActiveChange)
 const withdrawn=useRef<number|null>(null),onWithdrawal=useRef(onWithdrawalConfirmed)
 useEffect(()=>{onActive.current=onActiveChange;onWithdrawal.current=onWithdrawalConfirmed},[onActiveChange,onWithdrawalConfirmed])
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;onActive.current?.(false)}},[])
 useEffect(()=>{
  let relevant=true;onActive.current?.(false)
  void service.load().then(value=>{if(relevant&&alive.current){setStatus(value);setWasActive(value.active);onActive.current?.(value.active);if(!value.active&&value.action==='withdraw'&&withdrawn.current!==value.revision){withdrawn.current=value.revision;onWithdrawal.current?.()}}}).catch(()=>{if(relevant&&alive.current)setError('Preference consent could not be verified. Preferences remain unavailable until a fresh check succeeds.')})
  return()=>{relevant=false}
 },[service,attempt])
 useEffect(()=>{
  const refresh=()=>{if(!pending.current&&document.visibilityState==='visible'){onActive.current?.(false);setStatus(null);setChecked(false);setError('');setAttempt(n=>n+1)}}
  window.addEventListener('focus',refresh);return()=>window.removeEventListener('focus',refresh)
 },[])
 async function choose(action:'grant'|'withdraw') {
  if(pending.current||!status||action==='grant'&&!checked)return
  pending.current=true;setBusy(true);setChecked(false);setError('');onActive.current?.(false)
  try {await service.choose(status,action,crypto.randomUUID(),true);if(alive.current){setStatus(null);setAttempt(n=>n+1)}}
  catch {if(alive.current){setStatus(null);setError('Your choice is not confirmed. Reload current consent before trying again. No new consent has been assumed.')}}
  finally {pending.current=false;if(alive.current)setBusy(false)}
 }
 const en=SENSITIVE_PREFERENCE_NOTICE.en,ro=SENSITIVE_PREFERENCE_NOTICE.ro
 return <section className="profile-section" aria-label="Sensitive dating preference consent" aria-busy={busy||!status&&!error}>
  <h2>{en.title}</h2><p>{en.purpose}</p><p>{en.separate}</p><p>{en.withdrawal}</p>
  <p><Link to="/privacy" target="_blank" rel="noopener noreferrer">Read the Privacy Policy</Link></p>
  <details lang="ro"><summary>Română — consimțământ separat</summary><p>{ro.purpose}</p><p>{ro.choice}</p><p>{ro.withdrawal}</p><p>{ro.separate}</p></details>
  {!status&&!error&&<p role="status">Checking your current consent…</p>}
  {error&&<><p role="alert">{error}</p><button type="button" disabled={busy} onClick={()=>{setError('');setAttempt(n=>n+1)}}>Reload preference consent</button></>}
  {status&&!status.active&&<><label className="disclosure-choice"><input type="checkbox" disabled={busy} checked={checked} onChange={e=>setChecked(e.target.checked)}/><span>{en.choice}</span></label><button type="button" disabled={busy||!checked} onClick={()=>void choose('grant')}>Give explicit preference consent</button><p>You can leave this choice off. Preferences and matching that need them remain unavailable.</p></>}
  {status?.active&&<><p role="status">Explicit preference consent is active.</p><button type="button" disabled={busy} onClick={()=>void choose('withdraw')}>Withdraw preference consent and remove current preferences</button></>}
  {/* Revalidation hides/locks the form without silently discarding its draft.
      Confirmed withdrawal or the account key removes it completely. */}
  {wasActive&&<div hidden={!status?.active||busy} inert={!status?.active||busy}><fieldset className="auth-fields" disabled={!status?.active||busy}>{children}</fieldset></div>}
 </section>
}
