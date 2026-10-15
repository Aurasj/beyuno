
import { createClient } from '@supabase/supabase-js'

const URL = 'http://127.0.0.1:55321'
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

const userId = login.user.id

console.log('Autentificat ca:', login.user.email)

// Testam fiecare camp separat.
const protectedFields = [
  {
    name: 'onboarding_completed_at',
    value: new Date().toISOString(),
  },
  {
    name: 'created_at',
    value: '2020-01-01T00:00:00Z',
  },
  {
    name: 'updated_at',
    value: '2020-01-01T00:00:00Z',
  },
  {
    name: 'id',
    value: '00000000-0000-4000-8000-000000000001',
  },
]

for (const field of protectedFields) {
  const { data, error } = await supabase
    .from('profiles')
    .update({ [field.name]: field.value })
    .eq('id', userId)
    .select('id')

  console.log(`Test - ${field.name}:`, {
    blocked: error !== null,
    error: error?.message ?? null,
    updatedRows: data?.length ?? 0,
  })
}

// Verificam si ca modificarea unui camp permis functioneaza.
const allowed = await supabase
  .from('profiles')
  .update({ bio: 'Test de securitate local' })
  .eq('id', userId)
  .select('bio')
  .single()

console.log('Test - bio (camp permis):', {
  accepted: allowed.error === null,
  value: allowed.data?.bio,
  error: allowed.error?.message ?? null,
})
