import {useMemo,useState} from 'react'
import {AuthLayout} from '../../components/AuthLayout'
import {SafetyActions} from '../SafetyActions'
import {SafetyCenter} from '../SafetyCenter'
import {ModerationPanel} from '../ModerationPanel'
import {createSafetyApi} from '../safety-service'
import '../safety.css'
const cid='00000000-0000-4000-8000-000000000001',rid='00000000-0000-4000-8000-000000000002',sid='00000000-0000-4000-8000-000000000003',aid='00000000-0000-4000-8000-000000000004'
function previewBackend(seed:number){
 const data={seed,reported:false,claimed:false,restricted:false,appealed:false,reviewed:false,blocked:false,revision:1,decision:'24h'}
 return async(name:string,args:Record<string,unknown>)=>{
  const d=data,now='2026-10-20T17:00:00Z',end='2026-10-21T17:00:00Z'
  if(name==='get_my_safety_center')return{next_cursor:null,restricted:d.restricted,can_moderate:false,notices:d.decision==='none'?[]:d.restricted||d.reviewed?[{id:sid,event:d.reviewed?'overturn':'sanction',kind:'24h',expires_at:end,independent_review:d.reviewed?false:null,created_at:now}]:[],sanctions:d.restricted||d.reviewed?[{id:sid,kind:'24h',state:d.restricted?'active':'overturned',started_at:now,expires_at:end,appealed:d.appealed}]:[]}
  if(name==='submit_safety_report'){d.reported=true;return{received:true}}
  if(name==='block_conversation_person'){d.blocked=true;return{blocked:true}}
  if(name==='submit_safety_appeal'){d.appealed=true;return{received:true}}
  if(name==='get_moderation_queue')return{reports:d.reported&&!d.restricted&&!d.reviewed?[{id:rid,reason:'privacy',description:'Synthetic safety concern for this preview only.',created_at:now,status:d.claimed?'review':'new',revision:d.revision,assigned_to_you:d.claimed}]:[],appeals:d.appealed&&!d.reviewed?[{id:aid,explanation:'Please review this synthetic preview decision.',created_at:now,state:'pending',revision:1,report_id:rid,kind:'24h',expires_at:end}]:[]}
  if(name==='claim_moderation_report'){d.claimed=true;d.revision++;return{claimed:true}}
  if(name==='get_moderation_context')return{messages:[{id:cid,sequence:1,body:'Synthetic message evidence for preview only.',speaker:'reported',created_at:now}]}
  if(name==='decide_moderation_report'){d.restricted=args.p_action!=='no_action';d.decision=d.restricted?'24h':'none';d.reported=false;return{recorded:true}}
  if(name==='review_safety_appeal'){d.restricted=args.p_outcome!=='overturn';d.reviewed=true;return{recorded:true}}
  throw Error('Unsupported preview')
 }
}
export function Component(){
 const [mode,setMode]=useState('member'),[offline,setOffline]=useState(false),[generation,setGeneration]=useState(0)
 const backend=useMemo(()=>previewBackend(generation),[generation])
 const service=useMemo(()=>createSafetyApi(async(name,args,signal)=>{
  await new Promise(r=>setTimeout(r,30));if(signal.aborted||offline)throw Error('Preview unavailable')
  return backend(name,args)
 }),[offline,backend])
 if(!import.meta.env.DEV||!['127.0.0.1','localhost','[::1]'].includes(location.hostname)||new URLSearchParams(location.search).get('demo')!=='1')return null
 return <AuthLayout><h1>Safety preview</h1><p>SYNTHETIC SAFETY PREVIEW — no accounts or database changes.</p><div className="safety-section"><label>Preview view<select aria-label="Preview view" value={mode} onChange={e=>setMode(e.target.value)}><option value="member">Member</option><option value="moderator">Moderator</option></select></label><label className="safety-check"><input type="checkbox" checked={offline} onChange={e=>setOffline(e.target.checked)}/>Simulate authorization loss</label><button type="button" onClick={()=>setGeneration(g=>g+1)}>Reset preview</button></div>
  {mode==='member'?<><SafetyActions key={'actions'+generation} service={service} conversation={cid}/><SafetyCenter key={'center'+generation} service={service}/></>:<ModerationPanel key={generation} service={service}/>}
 </AuthLayout>
}
