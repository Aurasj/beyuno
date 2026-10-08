import type { Session, SupabaseClient } from '@supabase/supabase-js'

export interface AuthState {
  session: Session | null
  isLoading: boolean
  error: string | null
  callbackError: string | null
}

const INITIAL_STATE: AuthState = { session: null, isLoading: true, error: null, callbackError: null }
const SESSION_ERROR = 'We couldn’t restore your session. Please check your connection and reload the page.'
const CALLBACK_ERROR = 'This confirmation link is invalid or has expired. Please return to signup or open your latest confirmation email.'

// One store for the existing client. Only Supabase persists credentials.
export function createAuthStore(client: SupabaseClient) {
  let state = INITIAL_STATE
  const listeners = new Set<() => void>()
  let stop: (() => void) | undefined
  function publish(next: AuthState) {
    state = next
    listeners.forEach(listener => listener())
  }

  function start() {
    let active = true
    let ready = false
    let revision = 0
    let latestSession: Session | null = null
    publish({ ...INITIAL_STATE })
    const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
      // Synchronous callback: never await auth APIs while the SDK dispatches events.
      if (!active || event === 'INITIAL_SESSION') return
      revision++
      latestSession = session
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
        if (!active) return
        ready = true
        publish({
          session: revision === beforeRead ? data.session : latestSession,
          isLoading: false,
          error: error ? SESSION_ERROR : null,
          callbackError: initialization.error ? CALLBACK_ERROR : null,
        })
      } catch {
        if (!active) return
        ready = true
        publish({ session: null, isLoading: false, error: SESSION_ERROR, callbackError: null })
      }
    })()

    stop = () => { active = false; subscription.unsubscribe(); stop = undefined }
  }

  return {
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
    async signOut(): Promise<boolean> {
      try {
        const { error } = await client.auth.signOut({ scope: 'local' })
        if (error) throw error
        publish({ session: null, isLoading: false, error: null, callbackError: null })
        return true
      } catch {
        publish({ ...state, error: 'We couldn’t sign you out. Please check your connection and try again.' })
        return false
      }
    },
  }
}
