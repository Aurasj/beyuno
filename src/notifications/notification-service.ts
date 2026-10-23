import type { SupabaseClient } from '@supabase/supabase-js'
import { memberRpc } from '../profile/member-rpc'
export const notificationUuid = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v)
export type NotificationStatus = { available: boolean; enabled: boolean; dismissed: boolean; public_key: string | null }
export function readNotificationStatus(value: unknown, developmentPublicKey?: string): NotificationStatus {
 if (!value || typeof value !== 'object') throw Error('Notifications unavailable.')
 const v=value as NotificationStatus
 if (Object.keys(v).sort().join(',')!=='available,dismissed,enabled,public_key' || typeof v.available!=='boolean' || typeof v.enabled!=='boolean' || typeof v.dismissed!=='boolean' || (v.available ? typeof v.public_key!=='string'||!/^B[A-Za-z0-9_-]{86}$/.test(v.public_key) : v.public_key!==null)) throw Error('Notifications unavailable.')
 if (developmentPublicKey && (!/^B[A-Za-z0-9_-]{86}$/.test(developmentPublicKey) || v.available && v.public_key!==developmentPublicKey)) throw Error('Notifications unavailable.')
 return v
}
export function notificationDestination(value: unknown): string {
 if (value==='/app/today' || typeof value==='string' && /^\/app\/chat\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)) return value
 return '/app/today'
}
export function notificationService(client: SupabaseClient,userId: string) {
 // Optional local public-key pin; the server still controls availability and the subscription key.
 const developmentPublicKey=import.meta.env?.DEV?import.meta.env.VITE_WEB_PUSH_PUBLIC_KEY:undefined
 const rpc=(name: string,args: Record<string,unknown>={},signal?: AbortSignal)=>memberRpc(client,userId,name,args,8000,signal)
 return {
  async status(){return readNotificationStatus(await rpc('get_my_notifications'),developmentPublicKey)},
  async set(enabled: boolean|null,dismiss=false){return readNotificationStatus(await rpc('set_my_notifications',{p_enabled:enabled,p_dismiss:dismiss}),developmentPublicKey)},
  async register(binding: string,subscription: PushSubscription){
   const keys=subscription.toJSON().keys
   if (!notificationUuid(binding)||!keys?.p256dh||!keys.auth) throw Error('Subscription unavailable.')
   const result=await rpc('register_my_push',{p_binding:binding,p_endpoint:subscription.endpoint,p_p256dh:keys.p256dh,p_auth:keys.auth}) as {binding?:string}
   if(result?.binding!==binding)throw Error('Subscription unconfirmed.')
  },
  async revoke(binding: string){if(!notificationUuid(binding)||await rpc('revoke_my_push',{p_binding:binding})!==true)throw Error('Revocation unconfirmed.')},
  async view(conversation: string,tab: string,active: boolean){
   if(!notificationUuid(conversation)||!notificationUuid(tab)||await rpc('touch_my_notification_view',{p_conversation:conversation,p_tab:tab,p_active:active})!==true)throw Error('View unavailable.')
  },
  async resolve(id: string,signal?: AbortSignal){if(!notificationUuid(id))return '/app/today';return notificationDestination(await rpc('resolve_my_notification',{p_delivery:id},signal))},
 }
}
