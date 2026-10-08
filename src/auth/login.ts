export interface LoginValues { email: string; password: string }
export type LoginErrors = Partial<Record<keyof LoginValues, string>>

export function validateLogin(values: LoginValues): LoginErrors {
  const errors: LoginErrors = {}
  if (!values.email.trim()) errors.email = 'Enter your email address.'
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim())) errors.email = 'Enter a valid email address.'
  // Login accepts existing passwords; signup strength rules do not apply here.
  if (!values.password) errors.password = 'Enter your password.'
  return errors
}

export function loginErrorMessage(error: { code?: string; name?: string }): string {
  if (error.code === 'invalid_credentials') return 'The email or password is incorrect. Please try again.'
  if (error.code === 'email_not_confirmed') return 'Please confirm your email using the link in your confirmation email before logging in.'
  if (error.code === 'over_request_rate_limit' || error.code === 'over_email_send_rate_limit') return 'Too many attempts. Please wait a few minutes and try again.'
  if (error.name === 'AuthRetryableFetchError') return 'We couldn’t connect. Check your connection and try again.'
  return 'We couldn’t log you in. Please try again.'
}
