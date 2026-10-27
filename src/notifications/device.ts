import type { SupabaseClient } from '@supabase/supabase-js'
import { notificationService, notificationUuid } from './notification-service'
type Binding={id:string;user:string;session:string;enabled:boolean}
export function pushSupported(){return typeof window!=='undefined'&&window.isSecureContext&&'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window&&'locks' in navigator}
export async function deviceIdentity(client: SupabaseClient,user: string){
 const verified=await client.auth.getUser(),stored=await client.auth.getSession(),session=stored.data.session
 if(verified.error||verified.data.user?.id!==user||stored.error||session?.user.id!==user)throw Error('Session changed.')
 let id: unknown
 try{id=JSON.parse(atob(session.access_token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).session_id}catch{throw Error('Session unavailable.')}
 if(!notificationUuid(id))throw Error('Session unavailable.')
 return {user,session:id}
}
async function worker(){
 const registration=await navigator.serviceWorker.getRegistration('/')
 if(!registration)return null
 if(registration.scope!==location.origin+'/'||registration.active?.scriptURL!==location.origin+'/sw.js')throw Error('Unexpected service worker.')
 return registration
}
function message(registration: ServiceWorkerRegistration,command: string,binding?: Binding|string): Promise<Binding|null>{
 return new Promise((resolve,reject)=>{
  const channel=new MessageChannel(),timer=setTimeout(()=>{channel.port1.close();reject(Error('Device state unconfirmed.'))},5000)
  channel.port1.onmessage=e=>{clearTimeout(timer);channel.port1.close();if(e.data?.ok!==true)reject(Error('Device state unconfirmed.'));else resolve(e.data.binding??null)}
  registration.active!.postMessage({command,binding},[channel.port2])
 })
}
async function clear(registration: ServiceWorkerRegistration,binding: Binding){
 await message(registration,'clear',binding.id)
 const subscription=await registration.pushManager.getSubscription()
 if(subscription&&!await subscription.unsubscribe())throw Error('Device unsubscribe unconfirmed.')
}
// Presentation-only observation: never register, subscribe, reconcile or revoke.
export async function readDeviceSubscription(client: SupabaseClient,user: string): Promise<'subscribed'|'not_subscribed'|'other_session'> {
 const before=await deviceIdentity(client,user),registration=await worker()
 if(!registration)return 'not_subscribed'
 const binding=await message(registration,'get'),subscription=await registration.pushManager.getSubscription()
 const after=await deviceIdentity(client,user)
 if(before.session!==after.session)throw Error('Device state unconfirmed.')
 if(!subscription)return 'not_subscribed'
 if(!binding||!notificationUuid(binding.id)||typeof binding.enabled!=='boolean'||binding.user!==after.user||binding.session!==after.session)return 'other_session'
 return 'subscribed'
}
export async function reconcileDevice(client: SupabaseClient,user: string|null){
 if(!pushSupported())return
 await navigator.locks.request('beyuno-push-device',async()=>{
  const current=await client.auth.getSession()
  if(current.error||current.data.session?.user.id!==(user??undefined))return
  const registration=await worker();if(!registration)return
  const binding=await message(registration,'get');if(!binding)return
  if(!user){await clear(registration,binding);return}
  const identity=await deviceIdentity(client,user)
  if(identity.user!==binding.user||identity.session!==binding.session){await clear(registration,binding);return}
  const status=await notificationService(client,user).status()
  await deviceIdentity(client,user)
  await message(registration,'set',{...binding,enabled:status.available&&status.enabled})
 })
}
// Called before ordinary logout; push failures never prevent account signout.
export async function detachDevice(client: SupabaseClient,user: string){
 if(!pushSupported())return
 await navigator.locks.request('beyuno-push-device',async()=>{
  const registration=await worker();if(!registration)return
  const binding=await message(registration,'get');if(!binding)return
  await message(registration,'clear',binding.id)
  try{const identity=await deviceIdentity(client,user);if(identity.user===binding.user&&identity.session===binding.session)await notificationService(client,user).revoke(binding.id)}finally{
   const sub=await registration.pushManager.getSubscription();if(sub)await sub.unsubscribe()
  }
 })
}
export async function enableDevice(client: SupabaseClient,user: string,permission: Promise<NotificationPermission>){
 if(!pushSupported()||await permission!=='granted')throw Error('Notification permission was not granted.')
 return navigator.locks.request('beyuno-push-device',async()=>{
  const identity=await deviceIdentity(client,user),service=notificationService(client,user),status=await service.status()
  if(!status.available||!status.public_key)throw Error('Notifications unavailable.')
  let registration=await worker()
  if(!registration){await navigator.serviceWorker.register('/sw.js',{scope:'/'});await navigator.serviceWorker.ready;registration=await worker()}
  if(!registration)throw Error('Notifications unavailable.')
  const previous=await message(registration,'get')
  if(previous){
   if(previous.user===identity.user&&previous.session===identity.session){
    const sub=await registration.pushManager.getSubscription()
    if(sub){await service.register(previous.id,sub);await service.set(true);await deviceIdentity(client,user);await message(registration,'set',{...previous,enabled:true});return}
   }
   await clear(registration,previous)
  }else{const orphan=await registration.pushManager.getSubscription();if(orphan&&!await orphan.unsubscribe())throw Error('Device cleanup unconfirmed.')}
  const key=Uint8Array.from(atob(status.public_key.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))
  const subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key})
  const binding: Binding={...identity,id:crypto.randomUUID(),enabled:false}
  // Persist local ownership before the potentially committing RPC. No credentials here.
  await message(registration,'set',binding)
  const current=await deviceIdentity(client,user)
  if(current.session!==identity.session)throw Error('Session changed.')
  await service.register(binding.id,subscription);await service.set(true)
  const after=await deviceIdentity(client,user);if(after.session!==identity.session)throw Error('Session changed.')
  await message(registration,'set',{...binding,enabled:true})
 })
}
