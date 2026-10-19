import type {SupabaseClient} from '@supabase/supabase-js'
import {memberRpc} from '../profile/member-rpc'
export function createSecondChanceService(client:SupabaseClient,userId:string){
 return {
  async load(){const value=await memberRpc(client,userId,'get_matching_participation') as {allow_second_chances?:unknown;revision?:unknown}
   if(typeof value?.allow_second_chances!=='boolean'||!Number.isSafeInteger(value.revision)||Number(value.revision)<0)throw Error('Settings unavailable.')
   return {allowed:value.allow_second_chances,revision:Number(value.revision)}},
  async save(allowed:boolean,revision:number,requestId:string){
   if(typeof allowed!=='boolean'||!Number.isSafeInteger(revision)||revision<0||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(requestId))throw Error('Reload settings.')
   await memberRpc(client,userId,'set_matching_second_chances',{allowed,expected_revision:revision,request_id:requestId,disclosure_version:'second-chances-v1'})
  },
 }
}
