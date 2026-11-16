import { recoveryEmailError } from './recovery'

export const VERIFICATION_RESEND_COOLDOWN_MS = 60_000

let resendCooldownUntil = 0

export function normalizeVerificationEmail(email: string): string {
  return email.trim().toLowerCase()
}

export function verificationEmailError(email: string): string {
  return recoveryEmailError(normalizeVerificationEmail(email))
}

export function verificationResendCooldownRemaining(now = Date.now()): number {
  return Math.max(0, resendCooldownUntil - now)
}

export function beginVerificationResendCooldown(now = Date.now()): { started: boolean; remaining: number } {
  const remaining = verificationResendCooldownRemaining(now)
  if (remaining > 0) return { started: false, remaining }
  resendCooldownUntil = now + VERIFICATION_RESEND_COOLDOWN_MS
  return { started: true, remaining: VERIFICATION_RESEND_COOLDOWN_MS }
}
