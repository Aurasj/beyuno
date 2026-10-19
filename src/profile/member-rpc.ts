import type { SupabaseClient } from '@supabase/supabase-js'
// Bound the entire new self-service operation, including identity verification.
// A timed-out write is ambiguous: the UI must reload, never assume rollback.
export async function memberRpc(client: SupabaseClient, userId: string, name: string, args: Record<string, unknown> = {}, timeoutMs = 15000, signal?: AbortSignal): Promise<unknown> {
 const controller=new AbortController()
 const cancelled=new Promise<never>((_resolve,reject)=>{controller.signal.addEventListener('abort',()=>reject(new Error('Request cancelled.')),{once:true})})
 const abort=()=>controller.abort()
 signal?.addEventListener('abort',abort,{once:true})
 if(signal?.aborted)controller.abort()
 let timer: ReturnType<typeof setTimeout> | undefined
 const timeout=new Promise<never>((_resolve,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new Error('Couldn’t confirm your request. Reload to check.'))},timeoutMs)})
 const verify=async()=>{
  if(controller.signal.aborted)throw new Error('Request cancelled.')
  const {data:{user},error}=await client.auth.getUser()
  if(controller.signal.aborted||error||user?.id!==userId)throw new Error('Your request could not be verified. Please sign in again.')
 }
 try {
  return await Promise.race([timeout,cancelled,(async()=>{
   await verify();const {data,error}=await client.rpc(name,args).abortSignal(controller.signal)
   if(error||controller.signal.aborted)throw new Error('Couldn’t confirm your request. Reload to check.')
   await verify();return data
  })()])
 }catch{throw new Error('Couldn’t confirm your request. Reload to check.')}
 finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);controller.abort()}
}
