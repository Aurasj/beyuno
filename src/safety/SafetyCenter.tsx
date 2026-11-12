import {useCallback,useState} from 'react'
import {Link} from 'react-router-dom'
import {durationLabels} from './safety-service'
import type {SafetyApi,SafetyCenter as CenterData} from './safety-service'
import {useSafetyAction,useSafetyResource} from './safety-hooks'
const when=(date:string)=>new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(new Date(date))
function Appeal({sanction,service,onSaved}: {sanction:CenterData['sanctions'][number];service:SafetyApi;onSaved:()=>void}){
 const [explanation,setExplanation]=useState(''),action=useSafetyAction()
 return <article className="safety-case"><h3>{durationLabels[sanction.kind]}</h3><p>Status: {sanction.state}{sanction.expires_at?` · Ends ${when(sanction.expires_at)}`:''}</p>
  {sanction.appealed?<p>Your ordinary appeal has been submitted. Review remains available after a suspension expires.</p>:<form onSubmit={e=>{e.preventDefault();void action.run([sanction.id,explanation],(id,s)=>service.appeal(sanction.id,explanation,id,s)).then(ok=>{if(ok)onSaved()})}}>
   <label>Your appeal<textarea rows={3} minLength={10} maxLength={2000} required value={explanation} disabled={action.busy} onChange={e=>setExplanation(e.target.value)}/></label>
   <p className="auth-hint">Explain why you would like this decision reviewed, using only the details needed for your appeal. Leave out unrelated sensitive information about yourself or other people. One ordinary appeal is available for each decision, including a permanent ban.</p><button type="submit" disabled={action.busy||explanation.trim().length<10}>{action.busy?'Sending appeal…':'Send appeal'}</button>
   {action.failed&&<p role="alert">We couldn’t confirm your appeal. Refresh to check before retrying.</p>}
  </form>}
 </article>
}
export function SafetyCenter({service}: {service:SafetyApi}){
 const [cursor,setCursor]=useState<string|null>(null),load=useCallback((s:AbortSignal)=>service.center(s,cursor),[service,cursor]),data=useSafetyResource(load)
 return <section className="safety-section" aria-label="Your safety notices"><h2>Notices and appeals</h2><p>We aim to review appeals within seven days. A human reviews each case; this is a target, not a guaranteed response time.</p><button type="button" disabled={data.loading} onClick={()=>void data.refresh()}>Refresh safety notices</button>
  {data.loading?<p role="status">Checking your safety notices…</p>:data.error?<p role="alert">Safety notices are unavailable. Please retry.</p>:data.value&&<>
   {data.value.can_moderate&&<p><Link to="/app/moderation">Open moderator queue</Link></p>}{data.value.restricted&&<p role="status">Your account currently has a community safety restriction. Matching and conversations are unavailable. You can still appeal here.</p>}{!data.value.notices.length&&<p className="safety-empty">There are no safety notices to show on this page.</p>}
   <ul className="safety-list">{data.value.notices.map(n=><li key={n.id}><strong>{n.event==='sanction'?'Community safety decision':n.event==='expired'?'Suspension ended':`Appeal decision: ${n.event}`}</strong><p>{durationLabels[n.kind]}{n.expires_at?` · ${when(n.expires_at)}`:''}</p>{n.independent_review===false&&<p>Only one eligible moderator was available. This review was not independent.</p>}</li>)}</ul>
   {data.value.sanctions.map(s=><Appeal key={s.id+':'+s.state+':'+s.appealed} sanction={s} service={service} onSaved={()=>void data.refresh()}/>)}
   {data.value.next_cursor&&<button type="button" onClick={()=>setCursor(data.value!.next_cursor)}>Older decisions</button>}{cursor&&<button type="button" onClick={()=>setCursor(null)}>Latest decisions</button>}
  </>}
 </section>
}
