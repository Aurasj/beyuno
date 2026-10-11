import { createContext, useContext } from 'react'
import type { User } from '@supabase/supabase-js'
import type { AuthState } from './auth-store'

interface AuthContextValue extends AuthState {
  user: User | null
  isAuthenticated: boolean
  signOut: () => Promise<boolean>
  resetPassword: (password: string) => Promise<{ error: string | null }>
  finishRecovery: () => Promise<boolean>
}

export const AuthContext = createContext<AuthContextValue | undefined>(undefined)

// Session presence is a UI signal, not authorization. RLS remains authoritative.
export function useAuth() {
  const auth = useContext(AuthContext)
  if (!auth) throw new Error('useAuth must be used within AuthProvider')
  return auth
}
