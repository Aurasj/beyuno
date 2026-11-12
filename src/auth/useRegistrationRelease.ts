import { useEffect, useState } from 'react'
import { hostedRegistrationContext, loadRegistrationRelease } from './registration-release'
import type { RegistrationContext, RegistrationRelease } from './registration-release'
export function useRegistrationRelease(context: RegistrationContext) {
  const { origin, supabaseUrl, production } = context
  const key = JSON.stringify([origin, supabaseUrl, production])
  const [state, setState] = useState<{ key: string; status: 'closed' | 'loading' | 'ready' | 'unavailable'; release: RegistrationRelease | null }>({ key: '', status: 'closed', release: null })
  useEffect(() => {
    const current = { origin, supabaseUrl, production }
    if (!hostedRegistrationContext(current)) return
    let active = true
    const controller = new AbortController()
    void loadRegistrationRelease(current, { signal: controller.signal }).then(release => {
      if (active) setState({ key, status: release ? 'ready' : 'closed', release })
    }).catch(() => { if (active) setState({ key, status: 'unavailable', release: null }) })
    return () => { active = false; controller.abort() }
  }, [key, origin, supabaseUrl, production])
  return !hostedRegistrationContext(context) ? { status: 'closed' as const, release: null } : state.key === key ? state : { status: 'loading' as const, release: null }
}
