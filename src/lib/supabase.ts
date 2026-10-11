import { createClient } from '@supabase/supabase-js'
import { createAuthStore } from '../auth/auth-store'
import { isRecoveryCallback, recoveryInterrupted, markRecoveryInterrupted } from '../auth/recovery'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

if (!supabaseUrl || !supabaseKey) {
  throw new Error('Missing Supabase environment variables')
}

const recoveryCallback = typeof window !== 'undefined' && isRecoveryCallback(window.location)

export const supabase = createClient(supabaseUrl, supabaseKey, {
  auth: {
    flowType: 'implicit',
    detectSessionInUrl: true,
    persistSession: true,
    autoRefreshToken: true,
  },
})

export const authStore = createAuthStore(supabase, {
  startImmediately: true,
  recoveryCallback,
  recoveryInterrupted: recoveryInterrupted(),
  markRecovery: markRecoveryInterrupted,
})
