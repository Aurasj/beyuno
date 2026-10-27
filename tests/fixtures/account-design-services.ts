// Phase 6 browser fakes only: no real Auth, SQL, push, mail or Storage access.
import { createSafetyApi } from '../../src/safety/safety-service'
const params=new URLSearchParams(location.search),id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const state={enabled:params.get('notifications')==='enabled',dismissed:false,device:params.get('device')??'not_subscribed',calls:[] as string[],blocked:false,reported:false,appealed:false}
let holdNext=false,releaseRead:(()=>void)|null=null
Object.assign(window,{accountDesign:Object.assign(state,{holdNextRead:()=>{holdNext=true;releaseRead=null},releaseRead:()=>releaseRead?.(),readWaiting:()=>releaseRead!==null})})
export const supabase={auth:{async getSession(){return{data:{session:null}}}}}
export function notificationService(){return{
 async status(){state.calls.push('notification-read');if(params.get('notifications')==='loading')return new Promise(()=>{});if(params.get('notifications')==='error')throw Error('PRIVATE_TEST_ERROR');const value={available:params.get('notifications')!=='unavailable',enabled:state.enabled,dismissed:state.dismissed,public_key:null};if(holdNext){holdNext=false;await new Promise<void>(resolve=>{releaseRead=resolve})};return value},
 async set(enabled:boolean|null,dismiss=false){state.calls.push('notification-set:'+enabled);if(enabled!==null)state.enabled=enabled;state.dismissed=dismiss;return this.status()},
}}
export const pushSupported=()=>params.get('platform')!=='unsupported'
export async function readDeviceSubscription(){if(state.device==='unavailable')throw Error('PRIVATE_DEVICE_ERROR');return state.device}
export async function enableDevice(){state.calls.push('enable-device');state.enabled=true;state.device='subscribed'}
export async function reconcileDevice(){state.calls.push('reconcile-device')}
export function createSecondChanceService(){return{async load(){return{allowed:true,revision:0}},async save(){state.calls.push('second-chance-save')}}}
export function createPrivacyService(){return{
 async exportData(owner:string){if(owner!==id)throw Error('wrong_identity');state.calls.push('export');return{format:'beyuno-personal-data-v1',account:{id}}},
 async requestDeletion(owner:string,password:string,confirmation:string){if(owner!==id||!password||confirmation!=='DELETE')throw Error('wrong_request');state.calls.push('delete');if(params.get('deletion')==='error')throw Error('PRIVATE_TEST_ERROR');return{state:'queued'}},
 async status(){state.calls.push('deletion-status');return{state:params.get('deletion')==='queued'?'queued':'retention_review'}},
}}
export const prepareDeletionReceipt=()=>{state.calls.push('receipt');return'a'.repeat(64)}
export const readDeletionReceipt=()=> 'a'.repeat(64)
export function createSafetyService(){return createSafetyApi(async(name)=>{
 state.calls.push(name)
 if(name==='get_my_safety_center')return{next_cursor:null,can_moderate:false,restricted:params.has('restricted'),notices:[],sanctions:params.has('restricted')?[{id:'00000000-0000-4000-8000-000000000001',kind:'24h',state:'active',started_at:'2026-10-23T00:00:00Z',expires_at:'2099-01-01T00:00:00Z',appealed:state.appealed}]:[]}
 if(name==='submit_safety_report'){state.reported=true;return{received:true}}
 if(name==='block_conversation_person'){state.blocked=true;return{blocked:true}}
 if(name==='submit_safety_appeal'){state.appealed=true;return{received:true}}
 throw Error('Unsupported preview operation')
})}
