export const RECOVERY_MARKER = 'dating-app:recovery-interrupted'
export const RECOVERY_SUCCESS = 'If an account exists for that email, you’ll receive a password reset link. Check your inbox and spam folder.'

export function recoveryEmailError(email: string): string {
  if (!email.trim()) return 'Enter your email address.'
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ? '' : 'Enter a valid email address.'
}

// Inspect only the non-secret flow label, before the SDK clears the fragment.
// This is an intent hint, never authorization to change a password.
export function isRecoveryCallback(location: Pick<Location, 'pathname' | 'search' | 'hash'>): boolean {
  if (!['/reset-password', '/auth/callback'].includes(location.pathname)) return false
  const fragment = new URLSearchParams(location.hash.slice(1))
  const query = new URLSearchParams(location.search)
  const labels=[...fragment.getAll('type'),...query.getAll('type')]
  if (labels.length) return labels.join(',')==='recovery'
  return location.pathname==='/reset-password' && query.getAll('code').length===1 && !!query.get('code')
}

export function recoveryInterrupted(): boolean {
  try { return sessionStorage.getItem(RECOVERY_MARKER) === '1' } catch { return false }
}

export function markRecoveryInterrupted(pending: boolean) {
  // This non-secret flag can only BLOCK recovery after refresh; it never grants it.
  try {
    if (pending) sessionStorage.setItem(RECOVERY_MARKER, '1')
    else sessionStorage.removeItem(RECOVERY_MARKER)
  } catch { /* Recovery permission remains memory-only if storage is unavailable. */ }
}
