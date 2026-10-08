
import { createClient } from '@supabase/supabase-js'

const URL = 'http://127.0.0.1:54321'
const KEY = process.env.SUPABASE_LOCAL_ANON_KEY
const PASSWORD = process.env.TEST_USER_PASSWORD

if (!KEY || !PASSWORD) {
  throw new Error('Missing test credentials')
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

// 1. Incercam finalizarea profilului incomplet.
const incomplete = await supabase.rpc('complete_onboarding')

console.log('Test 1 - Profil incomplet:', {
  rejected: incomplete.error !== null,
  error: incomplete.error?.message ?? null,
})

// 2. Completam campurile obligatorii.
const saved = await supabase
  .from('profiles')
  .update({
    first_name: 'Test',
    birth_date: '2000-01-01',
    gender: 'man',
    city: 'Bucuresti',
  })
  .eq('id', login.user.id)
  .select('onboarding_completed_at')
  .single()

if (saved.error) throw saved.error

console.log('Test 2 - Salvat fara finalizare:', {
  stillIncomplete: saved.data.onboarding_completed_at === null,
})

// 3. Finalizam explicit.
const completed = await supabase.rpc('complete_onboarding')

console.log('Test 3 - Finalizare explicita:', {
  success: completed.error === null,
  error: completed.error?.message ?? null,
})

// 4. Verificam starea din DB.
const finalProfile = await supabase
  .from('profiles')
  .select('onboarding_completed_at')
  .eq('id', login.user.id)
  .single()

console.log('Test 4 - Verificare finala:', {
  completed: Boolean(finalProfile.data?.onboarding_completed_at),
  error: finalProfile.error?.message ?? null,
})
