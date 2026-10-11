import { useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { authStore as store } from '../lib/supabase'
import { AuthContext } from './useAuth'


export function AuthProvider({ children }: { children: ReactNode }) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  return (
    <AuthContext.Provider value={{ ...state, user: state.session?.user ?? null,
      isAuthenticated: !state.isLoading && !state.error && state.recovery === 'none' && !!state.session,
      signOut: store.signOut, resetPassword: store.resetPassword, finishRecovery: store.finishRecovery }}>
      {children}
    </AuthContext.Provider>
  )
}

