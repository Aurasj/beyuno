import {useCallback,useState} from 'react'
import {durationLabels} from './safety-service'
import type {SafetyApi} from './safety-service'
import {useSafetyResource} from './safety-hooks'
const when=(date:string)=>new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(new Date(date))
export function SafetyCenter({service}: {service:SafetyApi}){
 const [cursor,setCursor]=useState<string|null>(null),load=useCallback((s:AbortSignal)=>service.center(s,cursor),[service,cursor]),data=useSafetyResource(load)
 return <section className="safety-section" aria-label="Your account notices"><h2>Account notices</h2><p>In-app reports, moderator review and appeals are unavailable during this beta. Blocking remains available.</p><button type="button" disabled={data.loading} onClick={()=>void data.refresh()}>Refresh account notices</button>
  {data.loading?<p role="status">Checking your account notices…</p>:data.error?<p role="alert">Account notices are unavailable. Please retry.</p>:data.value&&<>
   {data.value.restricted&&<p role="status">Your account currently has a restriction. Matching and conversations are unavailable.</p>}{!data.value.notices.length&&<p className="safety-empty">There are no account notices to show.</p>}
   <ul className="safety-list">{data.value.notices.map(n=><li key={n.id}><strong>{n.event==='sanction'?'Account decision':n.event==='expired'?'Restriction ended':'Account decision updated'}</strong><p>{durationLabels[n.kind]}{n.expires_at?` · ${when(n.expires_at)}`:''}</p></li>)}</ul>
   {data.value.next_cursor&&<button type="button" onClick={()=>setCursor(data.value!.next_cursor)}>Older decisions</button>}{cursor&&<button type="button" onClick={()=>setCursor(null)}>Latest decisions</button>}
  </>}
 </section>
}
