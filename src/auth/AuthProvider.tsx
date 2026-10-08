import { useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { supabase } from '../lib/supabase'
import { createAuthStore } from './auth-store'
import { AuthContext } from './useAuth'

const store = createAuthStore(supabase)

export function AuthProvider({ children }: { children: ReactNode }) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  return (
    <AuthContext.Provider value={{ ...state, user: state.session?.user ?? null,
      isAuthenticated: !state.isLoading && !state.error && !!state.session,
      signOut: store.signOut }}>
      {children}
    </AuthContext.Provider>
  )
}

