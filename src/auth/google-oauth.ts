import type { SupabaseClient } from '@supabase/supabase-js'
import { registrationOrigin, registrationProject } from './registration-release'
import { loadPublicRegistrationPolicy } from './public-registration'

// Fixed destinations only. No returnTo/query/Host value chooses an OAuth redirect.
export function googleCallback(context: {origin:string;supabaseUrl:string|undefined;development:boolean}): string {
  if (context.origin===registrationOrigin && context.supabaseUrl===registrationProject && !context.development) return registrationOrigin+'/auth/callback'
  if (import.meta.env?.PROD !== true && context.development && ['http://127.0.0.1:55321','http://127.0.0.1:56321'].includes(context.supabaseUrl??'') && ['http://localhost:5173','http://127.0.0.1:5173'].includes(context.origin)) return context.origin+'/auth/callback'
  throw Error('Google sign-in is unavailable on this site.')
}
export async function continueWithGoogle(client: SupabaseClient, context: {origin:string;supabaseUrl:string|undefined;development:boolean},
  mode: 'login'|'signup', navigate: (url:string)=>void): Promise<void> {
  const callback=googleCallback(context),policy=await loadPublicRegistrationPolicy(client)
  if (!policy.google_enabled || mode==='signup'&&!policy.enabled) throw Error('Google sign-in is not available right now.')
  const {data,error}=await client.auth.signInWithOAuth({provider:'google',options:{redirectTo:callback,queryParams:{prompt:'select_account'},skipBrowserRedirect:true}})
  if (error || !data.url) throw Error('Google sign-in could not be started. Please try again later.')
  const url=new URL(data.url),cloud=new URL(context.supabaseUrl!)
  if (url.origin!==cloud.origin || url.pathname!=='/auth/v1/authorize' || url.username || url.password || url.hash || url.searchParams.getAll('provider').join(',')!=='google' || url.searchParams.getAll('redirect_to').join(',')!==callback || url.searchParams.getAll('code_challenge').length!==1 || !/^[A-Za-z0-9_-]{43}$/.test(url.searchParams.get('code_challenge')??'') || (url.searchParams.getAll('code_challenge_method').length!==1 || url.searchParams.get('code_challenge_method')?.toLowerCase()!=='s256')) throw Error('Google sign-in could not be safely started.')
  navigate(url.href)
}
