import type { Session, SupabaseClient } from '@supabase/supabase-js'
import { continueWithGoogle } from '../auth/google-oauth'

// Navigation intent only: no password, token, receipt or deletion authority is stored.
export const GOOGLE_REAUTH_KEY = 'beyuno:privacy-google-reauth:v1'
const ttl = 300_000
const uuid = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v)
type Intent = { user: string; previous_session: string; created: number; expires: number; state: 'waiting'|'returned'; returned_session: string|null }
type Options = { storage?: Pick<Storage,'getItem'|'setItem'|'removeItem'>; now?: ()=>number }
function browserStorage() { return window.sessionStorage }
export function googleReauthContext() { return {origin:window.location.origin,supabaseUrl:import.meta.env.VITE_SUPABASE_URL,development:import.meta.env.DEV} }
function read(storage: Options['storage'], at: number): Intent|null {
  try {
    const value = JSON.parse(storage!.getItem(GOOGLE_REAUTH_KEY) ?? 'null') as Intent|null
    if (!value || Object.keys(value).sort().join(',')!=='created,expires,previous_session,returned_session,state,user' || !uuid(value.user) || !uuid(value.previous_session) || !Number.isSafeInteger(value.created) || !Number.isSafeInteger(value.expires) || value.created>at || value.expires<=at || value.expires-value.created!==ttl || !['waiting','returned'].includes(value.state) || !(value.returned_session===null || uuid(value.returned_session))) return null
    if (value.state==='waiting' && value.returned_session!==null || value.state==='returned' && !uuid(value.returned_session)) return null
    return value
  } catch { return null }
}
export function clearGoogleReauthIntent(storage: Options['storage']=browserStorage()) { try { storage!.removeItem(GOOGLE_REAUTH_KEY) } catch { /* Does not affect server authorization. */ } }
export function hasReturnedGoogleReauth(expected: string, {storage=browserStorage(),now=Date.now}:Options={}): boolean {
  const intent=read(storage,now()); return intent?.user===expected && intent.state==='returned'
}
async function verifiedSession(client:SupabaseClient, session:Session, expected:string, at:number, requireFresh:boolean) {
  if (session.user.id!==expected || !session.access_token) throw Error('privacy_identity_changed')
  const {data,error}=await client.auth.getUser(session.access_token)
  if (error || data.user?.id!==expected || !data.user.email_confirmed_at || data.user.is_anonymous || !data.user.identities?.some(identity=>identity.provider==='google')) throw Error('privacy_google_reauthentication_required')
  const {data:verified,error:rejected}=await client.auth.getClaims(session.access_token)
  const claims=verified?.claims
  if (rejected || !claims || claims.sub!==expected || !uuid(claims.session_id)) throw Error('privacy_google_reauthentication_required')
  if (requireFresh && (!Array.isArray(claims.amr) || !claims.amr.some((entry:unknown)=> {
    const v=entry as {method?:unknown;timestamp?:unknown}|null
    return v?.method==='oauth' && typeof v.timestamp==='number' && Number.isSafeInteger(v.timestamp) && v.timestamp*1000<=at+30_000 && at-v.timestamp*1000<=ttl
  }))) throw Error('privacy_google_reauthentication_required')
  return claims.session_id
}
export async function beginGoogleDeletionReauthentication(client:SupabaseClient, expected:string,
  context:{origin:string;supabaseUrl:string|undefined;development:boolean},
  {storage=browserStorage(),now=Date.now,navigate=(url:string)=>window.location.assign(url)}:Options & {navigate?:(url:string)=>void}={}) {
  const {data,error}=await client.auth.getSession(),session=data.session,at=now()
  if (error || !session || !uuid(expected)) throw Error('privacy_google_reauthentication_required')
  const previous=await verifiedSession(client,session,expected,at,false)
  const value:Intent={user:expected,previous_session:previous,created:at,expires:at+ttl,state:'waiting',returned_session:null}
  try {
    storage!.setItem(GOOGLE_REAUTH_KEY,JSON.stringify(value))
    if (JSON.stringify(read(storage,at))!==JSON.stringify(value)) throw Error('storage')
    await continueWithGoogle(client,context,'login',navigate)
  } catch { clearGoogleReauthIntent(storage); throw Error('privacy_google_reauthentication_required') }
}
// Called by the normal callback ONLY. Never submits a deletion request.
// Keeping a returned record makes repeated Strict Mode effects idempotent.
export async function consumeGoogleReauthReturn(client:SupabaseClient, session:Session, {storage=browserStorage(),now=Date.now}:Options={}):Promise<'/account-privacy'|null> {
  const at=now(),intent=read(storage,at)
  if (!intent || intent.user!==session.user.id) return null
  try {
    const current=await verifiedSession(client,session,intent.user,at,true)
    if (current===intent.previous_session || intent.returned_session!==null && intent.returned_session!==current) return null
    const latest=await client.auth.getSession()
    if (latest.error || latest.data.session?.access_token!==session.access_token || latest.data.session.user.id!==intent.user) return null
    const updated:Intent={...intent,state:'returned',returned_session:current}
    storage!.setItem(GOOGLE_REAUTH_KEY,JSON.stringify(updated))
    return read(storage,at)?.returned_session===current?'/account-privacy':null
  } catch { return null }
}
export async function googleDeletionSession(client:SupabaseClient, expected:string, {storage=browserStorage(),now=Date.now}:Options={}):Promise<Session> {
  const at=now(),intent=read(storage,at)
  if (!intent || intent.user!==expected || intent.state!=='returned') throw Error('privacy_google_reauthentication_required')
  const {data,error}=await client.auth.getSession(),session=data.session
  if (error || !session) throw Error('privacy_google_reauthentication_required')
  const current=await verifiedSession(client,session,expected,at,true)
  if (current===intent.previous_session || current!==intent.returned_session) throw Error('privacy_google_reauthentication_required')
  // Auth may have changed while claims/User were being checked.
  const latest=await client.auth.getSession()
  if (latest.error || latest.data.session?.access_token!==session.access_token || latest.data.session.user.id!==expected) throw Error('privacy_identity_changed')
  return session
}
