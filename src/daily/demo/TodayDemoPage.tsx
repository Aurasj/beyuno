import {useMemo,useState} from 'react'
import {TodayContent} from '../../pages/TodayPage'
import {dailyCopy} from '../daily-service'
import type {DailyState,DailyStatus} from '../daily-service'

export function Component(){
 const [state,setState]=useState<DailyState>('disabled')
 const service=useMemo(()=>{
  const model:{value:DailyStatus}={value:{state,enabled:state!=='paused'&&state!=='disabled',revision:1,next_round:'2026-10-20',round_date:'2026-10-19',publication_enabled:false,
   conversation_id:state==='matched'?'00000000-0000-4000-8000-000000000001':null}}
  return {async load(){return {...model.value}},async change(enabled:boolean){model.value={...model.value,enabled,state:model.value.conversation_id?'matched':enabled?'scheduled':'paused',revision:model.value.revision+1}},async resolveMatch(){throw Error('Preview only')}}
 },[state])
 if(!import.meta.env.DEV)return null
 return <main className="auth-card"><p className="auth-hint">Development preview · fictional state · no backend requests</p>
  <label className="auth-label" htmlFor="daily-demo-state">Daily matching preview</label><select className="auth-input" id="daily-demo-state" value={state} onChange={e=>setState(e.target.value as DailyState)}>{Object.keys(dailyCopy).map(value=><option key={value} value={value}>{value}</option>)}</select>
  <TodayContent key={state} userId="demo-only" previewService={service}/>
 </main>
}
