import type { Session, SupabaseClient } from '@supabase/supabase-js'
import { passwordValidationError } from '../lib/signup'

export interface AuthState {
  session: Session | null
  isLoading: boolean
  error: string | null
  callbackError: string | null
  recovery: 'none' | 'active' | 'blocked'
  isResetting: boolean
  passwordUpdated: boolean
}

const INITIAL_STATE: AuthState = { session: null, isLoading: true, error: null, callbackError: null,
  recovery: 'none', isResetting: false, passwordUpdated: false }
const SESSION_ERROR = 'We couldn’t restore your session. Please check your connection and reload the page.'
const CALLBACK_ERROR = 'This confirmation link is invalid or has expired. Please return to signup or open your latest confirmation email.'

// One store for the existing client. Only Supabase persists credentials.
export function createAuthStore(client: SupabaseClient, options: {
  startImmediately?: boolean
  recoveryCallback?: boolean
  recoveryInterrupted?: boolean
  markRecovery?: (pending: boolean) => void
  now?: () => number
} = {}) {
  let state: AuthState = { ...INITIAL_STATE, recovery: options.recoveryInterrupted ? 'blocked' : 'none' }
  const now = options.now ?? Date.now
  let grant: { userId: string; expiresAt: number } | null = null
  let recoveryEventAccepted = false
  let expiryTimer: ReturnType<typeof setTimeout> | undefined
  const listeners = new Set<() => void>()
  let stop: (() => void) | undefined
  function publish(next: AuthState) {
    state = next
    listeners.forEach(listener => listener())
  }

  function clearGrant() {
    grant = null
    clearTimeout(expiryTimer)
  }
  function blockRecovery() {
    clearGrant()
    options.markRecovery?.(true)
    publish({ ...state, recovery: 'blocked' })
  }

  function start() {
    let active = true
    let ready = false
    let revision = 0
    let latestSession: Session | null = null
    publish({ ...state, isLoading: true })
    const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
      // Synchronous callback: never await auth APIs while the SDK dispatches events.
      if (!active || event === 'INITIAL_SESSION') return
      revision++
      latestSession = session
      if (event === 'PASSWORD_RECOVERY') {
        if (options.recoveryCallback && !recoveryEventAccepted && session) {
          recoveryEventAccepted = true
          clearGrant()
          grant = { userId: session.user.id, expiresAt: now() + 15 * 60_000 }
          options.markRecovery?.(true)
          state = { ...state, recovery: 'active', passwordUpdated: false }
          expiryTimer = setTimeout(blockRecovery, 15 * 60_000)
        } else blockRecovery() // Cross-tab/replayed events never grant reset permission.
      } else if (event === 'SIGNED_OUT') {
        clearGrant()
        options.markRecovery?.(false)
        state = { ...state, recovery: 'none' }
      } else if (grant && (!session || session.user.id !== grant.userId ||
        (event === 'SIGNED_IN' && session.access_token !== state.session?.access_token))) {
        blockRecovery()
      }
      if (event === 'SIGNED_IN' && state.recovery === 'none') state = { ...state, passwordUpdated: false }
      if (ready) publish({ ...state, session, isLoading: false, error: null })
    })

    void (async () => {
      try {
        // Reuses the SDK's own initialization promise, including URL errors which
        // getSession alone does not report. It does not process credentials twice.
        const initialization = await client.auth.initialize()
        if (!active) return
        const beforeRead = revision
        const { data, error } = await client.auth.getSession()
        // The implicit SDK schedules PASSWORD_RECOVERY after initialization.
        // Let that queued event run before allowing any normal destination routing.
        if (options.recoveryCallback) await new Promise(resolve => setTimeout(resolve, 0))
        if (!active) return
        if (initialization.error || error) {
          if (options.recoveryCallback || state.recovery !== 'none') blockRecovery()
        } else if (options.recoveryCallback && !grant) blockRecovery()
        ready = true
        publish({
          ...state,
          session: revision === beforeRead ? data.session : latestSession,
          isLoading: false,
          error: error ? SESSION_ERROR : null,
          callbackError: initialization.error ? CALLBACK_ERROR : null,
        })
      } catch {
        if (!active) return
        ready = true
        if (options.recoveryCallback || state.recovery !== 'none') blockRecovery()
        publish({ ...state, session: null, isLoading: false, error: SESSION_ERROR, callbackError: null })
      }
    })()

    stop = () => {
      active = false
      subscription.unsubscribe()
      if (grant) blockRecovery()
      stop = undefined
    }
  }

  async function signOut(scope: 'local' | 'global' = 'local'): Promise<boolean> {
    clearGrant() // Even a failed logout cannot leave a reset grant reusable.
    if (state.recovery === 'active') blockRecovery()
    try {
      const { error } = await client.auth.signOut({ scope })
      if (error) throw error
      options.markRecovery?.(false)
      publish({ ...state, session: null, isLoading: false, error: null, callbackError: null, recovery: 'none' })
      return true
    } catch {
      publish({ ...state, error: 'We couldn’t sign you out. Please check your connection and try again.' })
      return false
    }
  }

  const store = {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      if (!stop) start()
      return () => {
        listeners.delete(listener)
        // Strict Mode's immediate unsubscribe/resubscribe reuses initialization
        // and the subscription; a real unmount releases both and ignores late work.
        queueMicrotask(() => { if (listeners.size === 0) stop?.() })
      }
    },
    signOut: () => signOut(),
    finishRecovery: () => state.passwordUpdated ? signOut('global') : Promise.resolve(false),
    async resetPassword(password: string): Promise<{ error: string | null }> {
      if (state.isResetting) return { error: 'A password reset is already in progress.' }
      const permission = grant
      if (state.isLoading || state.callbackError || state.recovery !== 'active' || !permission ||
        permission.expiresAt <= now() || state.session?.user.id !== permission.userId) {
        return { error: 'This recovery session is unavailable or has expired. Request a new reset link.' }
      }
      const validation = passwordValidationError(password)
      if (validation) return { error: validation }
      publish({ ...state, isResetting: true, error: null })
      try {
        const { data: { user }, error: userError } = await client.auth.getUser()
        if (userError || user?.id !== permission.userId || grant !== permission ||
          permission.expiresAt <= now() || state.session?.user.id !== permission.userId) {
          blockRecovery()
          return { error: 'We couldn’t verify this recovery session. Request a new reset link.' }
        }
        const { data, error } = await client.auth.updateUser({ password })
        if (error) {
          if (error.code === 'same_password') return { error: 'Choose a password different from your current password.' }
          if (error.code === 'weak_password') return { error: 'Choose a stronger password that meets the requirements.' }
          blockRecovery()
          return { error: 'We couldn’t update your password. Request a new reset link and try again.' }
        }
        if (data.user?.id !== permission.userId || state.session?.user.id !== permission.userId) {
          blockRecovery()
          return { error: 'We couldn’t confirm the password change. Request a new reset link.' }
        }
        clearGrant() // Consume permission before sign-out; USER_UPDATED never renews it.
        publish({ ...state, recovery: 'blocked', passwordUpdated: true })
        await signOut('global')
        return { error: null }
      } catch {
        blockRecovery()
        return { error: 'The connection was interrupted. Request a new reset link before trying again.' }
      } finally {
        publish({ ...state, isResetting: false })
      }
    },
  }
  // Attach before React mounts so an SDK recovery event cannot be missed.
  if (options.startImmediately) start()
  return store
}
