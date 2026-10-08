
import { createClient } from '@supabase/supabase-js'

const URL = 'http://127.0.0.1:54321'
const KEY = process.env.SUPABASE_LOCAL_ANON_KEY
const PASSWORD = process.env.TEST_USER_PASSWORD

if (!KEY || !PASSWORD) {
  throw new Error('Missing local anon key or test password')
}

const supabase = createClient(URL, KEY, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
})

const { data: login, error: loginError } =
  await supabase.auth.signInWithPassword({
    email: 'test1@example.com',
    password: PASSWORD,
  })

if (loginError) throw loginError

console.log('Autentificat ca:', login.user.email)

// Test 1: utilizator sub 18 ani
const under18 = await supabase
  .from('profiles')
  .update({ birth_date: '2010-01-01' })
  .eq('id', login.user.id)
  .select('birth_date')

console.log('Test 1 - Sub 18 ani:', {
  rejected: under18.error !== null,
  error: under18.error?.message ?? null,
})

// Test 2: utilizator adult
const adult = await supabase
  .from('profiles')
  .update({ birth_date: '2000-01-01' })
  .eq('id', login.user.id)
  .select('birth_date')

console.log('Test 2 - Adult:', {
  accepted: adult.error === null &&
    adult.data?.length === 1,
  error: adult.error?.message ?? null,
})

// Test 3: verificam ca data corecta a fost salvata
const profile = await supabase
  .from('profiles')
  .select('birth_date, onboarding_completed_at')
  .eq('id', login.user.id)
  .single()

console.log('Test 3 - Profil dupa salvare:', {
  birthDate: profile.data?.birth_date,
  onboardingCompleted: profile.data?.onboarding_completed_at,
  error: profile.error?.message ?? null,
})
