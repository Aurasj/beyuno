import {useState} from 'react'
import {reportReasons} from './safety-service'
import type {SafetyApi} from './safety-service'
import {useSafetyAction} from './safety-hooks'
export function SafetyActions({service,conversation,onBlocked}: {service:SafetyApi;conversation:string;onBlocked?:()=>void}){
 const [reason,setReason]=useState(''),[description,setDescription]=useState(''),[confirm,setConfirm]=useState(false)
 const report=useSafetyAction(),block=useSafetyAction()
 return <section className="safety-section" aria-label="Report or Block"><h2>Your safety, your choice</h2><p>A report asks a human moderator to review a concern. It does not automatically Block someone or close a conversation.</p>
  <form onSubmit={e=>{e.preventDefault();if(reason&&!report.done)void report.run([conversation,reason,description],(id,s)=>service.report(conversation,reason,description,id,s))}}>
   <label>Report reason<select aria-label="Report reason" required value={reason} disabled={report.busy||report.done} onChange={e=>setReason(e.target.value)}><option value="">Choose a reason</option>{reportReasons.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
   <label>What would you like us to know? (optional)<textarea rows={3} maxLength={2000} disabled={report.busy||report.done} value={description} onChange={e=>setDescription(e.target.value)}/></label>
   <p className="auth-hint">You can report using the reason alone. If you add details, describe the behaviour and when it happened. No messages or screenshots required. Leave out unnecessary intimate, medical or criminal-record details and information about other people.</p>
   <button type="submit" disabled={!reason||report.busy||report.done||block.busy}>{report.busy?'Sending report…':'Send report'}</button>
   {report.done&&<p role="status">Your report has been received for human review. You can also choose to Block.</p>}{report.failed&&<p role="alert">We couldn’t confirm your report. Retry the same request or refresh to check.</p>}
  </form><div className="safety-block"><h3>Block this person</h3><p>Block immediately ends interaction between you. Unblocking will not reopen this conversation. You can Block without sending a report.</p>
   <label className="safety-check"><input type="checkbox" checked={confirm} disabled={block.busy||block.done} onChange={e=>setConfirm(e.target.checked)}/>I want to Block this person.</label>
   <button type="button" disabled={!confirm||block.busy||block.done||report.busy} onClick={()=>void block.run([conversation,'block'],(id,s)=>service.block(conversation,id,s)).then(ok=>{if(ok)onBlocked?.()})}>{block.busy?'Blocking…':'Confirm Block'}</button>
   {block.done&&<p role="status">This person is blocked. The conversation is closed.</p>}{block.failed&&<p role="alert">We couldn’t confirm the Block. Retry or refresh to check.</p>}
  </div></section>
}
