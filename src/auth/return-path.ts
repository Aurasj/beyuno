import type { AuthDestination } from './auth-destination'

// An allowlist prevents external URLs, encoded redirects, and arbitrary routes.
export function safeReturnPath(value: unknown): string | null {
  // Reject literal controls before regex anchors or browser URL normalization.
  // oxlint-disable-next-line no-control-regex
  if (typeof value !== 'string' || /[\u0000-\u0020\u007f]/.test(value)) return null
  if (['/onboarding', '/app/today', '/app/chat', '/app/connections', '/app/profile', '/app/settings', '/app/preferences', '/app/disclosure', '/app/safety', '/app/moderation', '/account-privacy'].includes(value)) return value
  if (['/app/profile/edit', '/app/profile/interests', '/app/profile/photos'].includes(value)) return value
  // Only this exact query shape is supported. Do not decode or normalize input:
  // duplicate/extra parameters, fragments and encoded redirects remain rejected.
  if (/^\/app\/safety\?conversation=[\da-fA-F]{8}-[\da-fA-F]{4}-[\da-fA-F]{4}-[\da-fA-F]{4}-[\da-fA-F]{12}$/.test(value)) return value
  if (/^\/app\/chat\/[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(value)) return value
  if (/^\/app\/notification\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)) return value
  return /^\/app\/match\/[A-Za-z0-9_-]+$/.test(value) ? value : null
}

export function destinationWithReturnPath(destination: AuthDestination, returnTo: unknown): string {
  const safe = safeReturnPath(returnTo)
  // Privacy has its own authenticated guard and is available before onboarding.
  if (safe === '/account-privacy') return safe
  // Every other return path preserves the server-backed onboarding decision.
  return destination === '/app/today' && safe?.startsWith('/app/') ? safe : destination
}
