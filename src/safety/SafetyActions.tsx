import {useState} from 'react'
import type {SafetyApi} from './safety-service'
import {useSafetyAction} from './safety-hooks'
export function SafetyActions({service,conversation,onBlocked}: {service:SafetyApi;conversation:string;onBlocked?:()=>void}){
 const [confirm,setConfirm]=useState(false)
 const block=useSafetyAction()
 return <section className="safety-section" aria-label="Block this person"><h2>Block this person</h2><p>In-app reports, moderator review and appeals are unavailable during this beta. Blocking ends interaction and prevents future matching. Unblocking will not reopen this conversation.</p>
   <label className="safety-check"><input type="checkbox" checked={confirm} disabled={block.busy||block.done} onChange={e=>setConfirm(e.target.checked)}/>I want to Block this person.</label>
   <button type="button" disabled={!confirm||block.busy||block.done} onClick={()=>void block.run([conversation,'block'],(id,s)=>service.block(conversation,id,s)).then(ok=>{if(ok)onBlocked?.()})}>{block.busy?'Blocking…':'Confirm Block'}</button>
   {block.done&&<p role="status">This person is blocked. The conversation is closed.</p>}{block.failed&&<p role="alert">We couldn’t confirm the Block. Retry or refresh to check.</p>}
  </section>
}
