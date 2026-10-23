import { useEffect, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { authStore as store, supabase } from '../lib/supabase'
import { AuthContext } from './useAuth'
import { detachDevice, reconcileDevice } from '../notifications/device'


export function AuthProvider({ children }: { children: ReactNode }) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  useEffect(() => {
    if (!state.isLoading && !state.error && state.recovery === 'none') void reconcileDevice(supabase, state.session?.user.id ?? null).catch(() => {})
  }, [state.isLoading, state.error, state.recovery, state.session?.user.id, state.session?.access_token])
  async function signOut() {
    const token=state.session?.access_token
    if (state.session?.user.id) {
      let timer: ReturnType<typeof setTimeout> | undefined
      try { await Promise.race([detachDevice(supabase,state.session.user.id),new Promise<void>(resolve=>{timer=setTimeout(resolve,3000)})]) }
      catch { /* Server session revocation remains authoritative. */ }
      finally { clearTimeout(timer) }
    }
    if (store.getSnapshot().session?.access_token!==token) return false
    return store.signOut()
  }
  return (
    <AuthContext.Provider value={{ ...state, user: state.session?.user ?? null,
      isAuthenticated: !state.isLoading && !state.error && state.recovery === 'none' && !!state.session,
      signOut, resetPassword: store.resetPassword, finishRecovery: store.finishRecovery }}>
      {children}
    </AuthContext.Provider>
  )
}

