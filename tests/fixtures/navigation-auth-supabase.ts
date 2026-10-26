// Test-only alias for the existing client. No network, credentials or backend.
export const previewMode = new URLSearchParams(window.location.search).get('mode') ?? 'anonymous'
export const previewUser = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', email_confirmed_at: '2026-10-23T00:00:00Z' }
export const supabase = {
  auth: {
    async getUser() {
      if (previewMode === 'loading') return new Promise(() => {})
      return { data: { user: previewMode === 'stale' ? null : previewUser }, error: null }
    },
    async signInWithPassword() {
      window.dispatchEvent(new Event('preview-login'))
      return { data: { session: { user: previewUser } }, error: null }
    },
  },
  from() {
    return { select() {
      return { eq() {
        return { async maybeSingle() {
          return { data: { onboarding_completed_at: ['incomplete', 'login-incomplete'].includes(previewMode) ? null : '2026-10-23T00:00:00Z' }, error: null }
        } }
      } }
    } }
  },
}
