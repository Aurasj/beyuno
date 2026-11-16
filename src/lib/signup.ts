export const DEVELOPMENT_TERMS_VERSION = 'dev-0.1'
export const LOCAL_SIGNUP_NOTICE = import.meta.env?.PROD
  ? 'Registration is currently closed while we prepare the free public Open Beta.'
  : 'Local signup requires a development build and local Supabase at http://127.0.0.1:55321 or http://127.0.0.1:56321.'

// Fail closed: never send development legal acceptance to a hosted project.
export function allowsDevelopmentSignup(url: string | undefined, development = true): boolean {
  return import.meta.env?.PROD !== true && development === true && ['http://127.0.0.1:55321', 'http://127.0.0.1:55321/',
    'http://127.0.0.1:56321', 'http://127.0.0.1:56321/'].includes(url ?? '')
}

export interface SignupValues {
  email: string
  password: string
  birthDate: string
  ageConfirmed: boolean
  termsAccepted: boolean
  privacyAcknowledged: boolean
}
export type SignupErrors = Partial<Record<keyof SignupValues, string>>

export function passwordValidationError(password: string): string {
  if (!password) return 'Enter a password.'
  if (password.length < 12 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    return 'Use at least 12 characters, including a lowercase letter, an uppercase letter, and a number.'
  }
  return ''
}

export function validateSignup(values: SignupValues, today = new Date()): SignupErrors {
  const errors: SignupErrors = {}
  if (!values.email.trim()) errors.email = 'Enter your email address.'
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim())) errors.email = 'Enter a valid email address.'
  const passwordError = passwordValidationError(values.password)
  if (passwordError) errors.password = passwordError
  const [year, month, day] = values.birthDate.split('-').map(Number)
  const date = new Date(0)
  date.setUTCHours(0, 0, 0, 0)
  date.setUTCFullYear(year, month - 1, day)
  if (!values.birthDate) errors.birthDate = 'Enter your date of birth.'
  else if (!/^\d{4}-\d{2}-\d{2}$/.test(values.birthDate) || year < 1 || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    errors.birthDate = 'Enter a valid calendar date.'
  } else {
    const currentYear = today.getFullYear()
    const currentMonth = today.getMonth() + 1
    const currentDay = today.getDate()
    const birthdayPending = month > currentMonth || (month === currentMonth && day > currentDay)
    if (year > currentYear || (year === currentYear && birthdayPending)) errors.birthDate = 'Your date of birth cannot be in the future.'
    else if (currentYear - year - Number(birthdayPending) < 18) errors.birthDate = 'You must be at least 18 years old to create an account.'
  }
  if (!values.ageConfirmed) errors.ageConfirmed = 'Confirm that you are at least 18 years old.'
  if (!values.termsAccepted) errors.termsAccepted = 'Accept the Terms of Service to continue.'
  if (!values.privacyAcknowledged) errors.privacyAcknowledged = 'Acknowledge the Privacy Policy to continue.'
  return errors
}

export function signupErrorMessage(error: { message?: string; code?: string }, hosted = false): string {
  const message = error.message?.toLowerCase() ?? ''
  if (/terms|legal/.test(message)) return hosted ? 'The server did not accept this Terms version. Reload and review the current documents before continuing.' : 'The server did not accept the Terms. The active local version must be dev-0.1. Contact the developer.'
  if (/age confirmation/.test(message)) return 'Confirm that you are at least 18 years old.'
  if (/birth|18 years|adult/.test(message)) return 'The server could not verify your age. Check your birth date; you must be at least 18.'
  if (error.code === 'weak_password') return 'Choose a stronger password that meets the requirements below.'
  if (error.code === 'email_address_invalid') return 'The server could not accept this email address. Check it and try again.'
  if (error.code === 'user_already_exists') return 'An account already exists with this email. Please log in.'
  if (/rate|too many/.test(message)) return 'Too many attempts. Please wait a few minutes before trying again.'
  return 'We couldn’t create your account. Please try again. If this continues, contact the app developer.'
}
