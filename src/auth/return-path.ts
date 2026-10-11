import type { AuthDestination } from './auth-destination'

// An allowlist prevents external URLs, encoded redirects, and arbitrary routes.
export function safeReturnPath(value: unknown): string | null {
  if (typeof value !== 'string') return null
  if (['/onboarding', '/app/today', '/app/connections', '/app/profile', '/app/settings', '/app/preferences'].includes(value)) return value
  return /^\/app\/match\/[A-Za-z0-9_-]+$/.test(value) ? value : null
}

export function destinationWithReturnPath(destination: AuthDestination, returnTo: unknown): string {
  const safe = safeReturnPath(returnTo)
  // A return path never overrides the server-backed onboarding decision.
  return destination === '/app/today' && safe?.startsWith('/app/') ? safe : destination
}
