import {useCallback,useState} from 'react'
import {durationLabels,reportReasons} from './safety-service'
import type {SafetyApi,ModerationQueue,SanctionKind} from './safety-service'
import {useSafetyAction,useSafetyResource} from './safety-hooks'
function Context({service,report}: {service:SafetyApi;report:string}){
 const [justification,setJustification]=useState(''),[messages,setMessages]=useState<Awaited<ReturnType<SafetyApi['context']>>|null>(null),action=useSafetyAction()
 function read(cursor:string|null=null){setMessages(null);void action.run([report,justification,cursor],async(_id,s)=>{const value=await service.context(report,justification,cursor,s);if(!s.aborted)setMessages(value)})}
 return <div className="safety-evidence"><label>Why is message context necessary?<textarea rows={2} minLength={20} maxLength={2000} value={justification} disabled={action.busy} onChange={e=>{setMessages(null);setJustification(e.target.value)}}/></label><p className="auth-hint">Access is recorded with your justification. State why access is needed without copying messages or sensitive details into this retained audit note. Only this reported conversation is available, in pages of up to 20 messages.</p>
  <button type="button" disabled={action.busy||justification.trim().length<20} onClick={()=>read()}>Review message context</button>{action.failed&&<p role="alert">Context is unavailable. No evidence is displayed.</p>}
  {messages&&<><ol className="safety-list">{messages.map(m=><li key={m.id}><strong>{m.speaker==='reporter'?'Reporting participant':'Reported participant'}</strong><p>{m.body}</p></li>)}</ol>{!messages.length&&<p>No messages in this context page.</p>}{messages.length===20&&<button type="button" disabled={action.busy} onClick={()=>read(messages.at(-1)!.id)}>Next context page</button>}</>}
 </div>
}
function Report({report,service,refresh}: {report:ModerationQueue['reports'][number];service:SafetyApi;refresh:()=>void}){
 const action=useSafetyAction(),[choice,setChoice]=useState('no_action'),[note,setNote]=useState(''),[confirm,setConfirm]=useState(false)
 return <article className="safety-case"><h3>{reportReasons.find(x=>x[0]===report.reason)?.[1]}</h3><p>{report.status==='new'?'Awaiting review':report.assigned_to_you?'Claimed by you':'Claimed by another moderator'} · {new Date(report.created_at).toLocaleDateString()}</p>{report.description&&<p className="safety-description">{report.description}</p>}
  {report.status==='new'&&<button type="button" disabled={action.busy} onClick={()=>void action.run([report.id,'claim',report.revision],(id,s)=>service.claim(report.id,report.revision,id,s)).then(ok=>{if(ok)refresh()})}>Claim report</button>}
  {report.assigned_to_you&&<><Context service={service} report={report.id}/><form onSubmit={e=>{e.preventDefault();if(confirm)void action.run([report.id,report.revision,choice,note],(id,s)=>service.decide(report.id,report.revision,choice,note,id,s)).then(ok=>{if(ok)refresh()})}}>
   <label>Human review decision<select aria-label="Human review decision" value={choice} disabled={action.busy} onChange={e=>setChoice(e.target.value)}><option value="no_action">No sanction</option>{Object.entries(durationLabels).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label>
   <label>Private decision rationale<textarea required rows={3} minLength={20} maxLength={2000} value={note} disabled={action.busy} onChange={e=>setNote(e.target.value)}/></label><label className="safety-check"><input type="checkbox" checked={confirm} disabled={action.busy} onChange={e=>setConfirm(e.target.checked)}/>I reviewed the evidence and confirm this decision.</label>
   <button type="submit" disabled={!confirm||note.trim().length<20||action.busy}>Record decision</button>
  </form></>}{action.failed&&<p role="alert">Couldn’t confirm this decision. Refresh the queue before retrying.</p>}
 </article>
}
function AppealReview({appeal,service,refresh}: {appeal:ModerationQueue['appeals'][number];service:SafetyApi;refresh:()=>void}){
 const action=useSafetyAction(),[choice,setChoice]=useState(''),[duration,setDuration]=useState<SanctionKind>('24h'),[note,setNote]=useState(''),[confirm,setConfirm]=useState(false)
 return <article className="safety-case"><h3>Appeal · {durationLabels[appeal.kind]}</h3><p className="safety-description">{appeal.explanation}</p><Context service={service} report={appeal.report_id}/>
  <form onSubmit={e=>{e.preventDefault();if(confirm)void action.run([appeal.id,appeal.revision,choice,duration,note],(id,s)=>service.review(appeal.id,appeal.revision,choice,choice==='reduce'?duration:null,note,id,s)).then(ok=>{if(ok)refresh()})}}>
   <label>Appeal outcome<select aria-label="Appeal outcome" required value={choice} disabled={action.busy} onChange={e=>setChoice(e.target.value)}><option value="">Choose after review</option><option value="uphold">Uphold</option><option value="reduce">Reduce</option><option value="overturn">Overturn</option></select></label>
   {choice==='reduce'&&<label>Shorter duration<select aria-label="Shorter duration" value={duration} onChange={e=>setDuration(e.target.value as SanctionKind)}>{(['24h','7d','30d'] as const).map(k=><option key={k} value={k}>{durationLabels[k]}</option>)}</select></label>}
   <label>Private review rationale<textarea required minLength={20} maxLength={2000} rows={3} value={note} disabled={action.busy} onChange={e=>setNote(e.target.value)}/></label><p className="auth-hint">A different eligible moderator must review when one is available. A single-moderator fallback is recorded and disclosed to the appellant.</p>
   <label className="safety-check"><input type="checkbox" checked={confirm} disabled={action.busy} onChange={e=>setConfirm(e.target.checked)}/>I confirm this appeal decision.</label><button type="submit" disabled={!choice||!confirm||note.trim().length<20||action.busy}>Record appeal outcome</button>
   {action.failed&&<p role="alert">Couldn’t confirm this review. Independent review or a fresh revision may be required. Refresh the queue.</p>}
  </form>
 </article>
}
export function ModerationPanel({service}: {service:SafetyApi}){
 const [cursor,setCursor]=useState<string|null>(null),load=useCallback((s:AbortSignal)=>service.queue(cursor,s),[service,cursor]),data=useSafetyResource(load)
 return <section className="safety-section" aria-label="Moderator queue"><h1>Safety review</h1><p>Human decisions only. Access to this queue and case evidence is authorized by the backend. Protect descriptions and evidence from unnecessary disclosure. Keep decision and appeal rationales brief: record the relevant conduct, case references and reason for the outcome. Do not paste messages, intimate details or criminal records into retained audit notes.</p><button type="button" disabled={data.loading} onClick={()=>{if(cursor)setCursor(null);else void data.refresh()}}>Refresh queue</button>
  {data.loading?<p role="status">Checking moderator access…</p>:data.error?<p role="alert">Moderator review is unavailable or you are not authorized.</p>:data.value&&<>
   <h2>Reports</h2>{!data.value.reports.length&&<p>No pending reports on this page.</p>}{data.value.reports.map(r=><Report key={r.id+':'+r.revision} report={r} service={service} refresh={()=>void data.refresh()}/>)}{data.value.reports.length===25&&<button type="button" onClick={()=>setCursor(data.value!.reports.at(-1)!.id)}>Next reports page</button>}
   <h2>Appeals</h2>{!data.value.appeals.length&&<p>No pending appeals.</p>}{data.value.appeals.map(a=><AppealReview key={a.id+':'+a.revision} appeal={a} service={service} refresh={()=>void data.refresh()}/>)}
  </>}
 </section>
}
