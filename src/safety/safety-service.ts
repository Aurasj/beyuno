import type {SupabaseClient} from '@supabase/supabase-js'
import {memberRpc} from '../profile/member-rpc'
import {isUuid} from '../chat/chat-contract'
export const reportReasons=[['harassment','Harassment'],['threats','Threats or violence'],['sexual_safety','Sexual safety'],['suspected_minor','Someone may be under 18'],['fraud','Scam or impersonation'],['privacy','Privacy concern'],['other','Something else']] as const
export type SanctionKind='24h'|'7d'|'30d'|'ban'
export const durationLabels:Record<SanctionKind,string>={'24h':'24 hours','7d':'7 days','30d':'30 days',ban:'Permanent ban'}
type Row=Record<string,unknown>
function row(v:unknown):Row{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Safety information unavailable.');return v as Row}
function str(v:unknown,max=2000){if(typeof v!=='string'||v.length>max)throw Error('Safety information unavailable.');return v}
function id(v:unknown){if(!isUuid(v))throw Error('Safety information unavailable.');return v}
function bool(v:unknown){if(typeof v!=='boolean')throw Error('Safety information unavailable.');return v}
function one<T extends string>(v:unknown,choices:readonly T[]):T{if(!choices.includes(v as T))throw Error('Safety information unavailable.');return v as T}
function date(v:unknown):string{const s=str(v,64);if(!Number.isFinite(Date.parse(s)))throw Error('Safety information unavailable.');return s}
function end(v:unknown){return v===null?null:date(v)}
function revision(v:unknown){if(!Number.isSafeInteger(v)||Number(v)<1)throw Error('Safety information unavailable.');return Number(v)}
function list<T>(v:unknown,max:number,read:(r:Row)=>T):T[]{if(!Array.isArray(v)||v.length>max)throw Error('Safety information unavailable.');return v.map(x=>read(row(x)))}
const kind=(v:unknown)=>one(v,['24h','7d','30d','ban'] as const)
export function readSafetyCenter(value:unknown){const v=row(value);return {
 next_cursor:v.next_cursor===null?null:id(v.next_cursor),
 restricted:bool(v.restricted),can_moderate:bool(v.can_moderate),
 notices:list(v.notices,50,r=>({id:id(r.id),event:one(r.event,['sanction','expired','uphold','reduce','overturn'] as const),kind:kind(r.kind),expires_at:end(r.expires_at),independent_review:r.independent_review===null?null:bool(r.independent_review),created_at:date(r.created_at)})),
 sanctions:list(v.sanctions,50,r=>({id:id(r.id),kind:kind(r.kind),state:one(r.state,['active','expired','overturned'] as const),started_at:date(r.started_at),expires_at:end(r.expires_at),appealed:bool(r.appealed)})),
}}
export function readModerationQueue(value:unknown){const v=row(value);return {
 reports:list(v.reports,25,r=>({id:id(r.id),reason:one(r.reason,reportReasons.map(x=>x[0])),description:str(r.description),created_at:date(r.created_at),status:one(r.status,['new','review'] as const),revision:revision(r.revision),assigned_to_you:r.assigned_to_you===null?false:bool(r.assigned_to_you)})),
 appeals:list(v.appeals,25,r=>({id:id(r.id),explanation:str(r.explanation),created_at:date(r.created_at),state:one(r.state,['pending'] as const),revision:revision(r.revision),report_id:id(r.report_id),kind:kind(r.kind),expires_at:end(r.expires_at)})),
}}
export function readSafetyContext(value:unknown){return list(row(value).messages,20,r=>({id:id(r.id),sequence:revision(r.sequence),body:str(r.body,8000),created_at:date(r.created_at),speaker:one(r.speaker,['reporter','reported'] as const)}))}
export type SafetyCenter=ReturnType<typeof readSafetyCenter>
export type ModerationQueue=ReturnType<typeof readModerationQueue>
type Call=(name:string,args:Record<string,unknown>,signal:AbortSignal)=>Promise<unknown>
export function createSafetyApi(call:Call){
 const write=async(name:string,args:Record<string,unknown>,signal:AbortSignal)=>{const v=row(await call(name,args,signal)),key=name==='block_conversation_person'?'blocked':name==='claim_moderation_report'?'claimed':['submit_safety_report','submit_safety_appeal'].includes(name)?'received':'recorded';if(v[key]!==true||Object.keys(v).length!==1)throw Error('Could not confirm the request.')}
 return {
  async center(signal:AbortSignal,cursor:string|null=null){return readSafetyCenter(await call('get_my_safety_center',{p_cursor:cursor},signal))},
  async queue(cursor:string|null,signal:AbortSignal){return readModerationQueue(await call('get_moderation_queue',{p_cursor:cursor},signal))},
  async context(report:string,justification:string,cursor:string|null,signal:AbortSignal){return readSafetyContext(await call('get_moderation_context',{p_report:report,p_justification:justification,p_cursor:cursor},signal))},
  report:(conversation:string,reason:string,description:string,request:string,s:AbortSignal)=>write('submit_safety_report',{p_conversation:conversation,p_reason:reason,p_description:description,p_request_id:request},s),
  block:(conversation:string,request:string,s:AbortSignal)=>write('block_conversation_person',{p_conversation:conversation,p_confirm:true,p_request_id:request},s),
  appeal:(sanction:string,explanation:string,request:string,s:AbortSignal)=>write('submit_safety_appeal',{p_sanction:sanction,p_explanation:explanation,p_request_id:request},s),
  claim:(report:string,rev:number,request:string,s:AbortSignal)=>write('claim_moderation_report',{p_report:report,p_expected_revision:rev,p_request_id:request},s),
  decide:(report:string,rev:number,action:string,note:string,request:string,s:AbortSignal)=>write('decide_moderation_report',{p_report:report,p_expected_revision:rev,p_action:action,p_note:note,p_confirm:true,p_request_id:request},s),
  review:(appeal:string,rev:number,outcome:string,reduction:string|null,note:string,request:string,s:AbortSignal)=>write('review_safety_appeal',{p_appeal:appeal,p_expected_revision:rev,p_outcome:outcome,p_reduction:reduction,p_note:note,p_confirm:true,p_request_id:request},s),
 }
}
export type SafetyApi=ReturnType<typeof createSafetyApi>
export const createSafetyService=(client:SupabaseClient,userId:string)=>createSafetyApi((name,args,signal)=>memberRpc(client,userId,name,args,15000,signal))
