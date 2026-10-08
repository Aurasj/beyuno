
import { createClient } from '@supabase/supabase-js'

const URL = 'http://127.0.0.1:54321'

// Pune aici cheia anon/publishable LOCALĂ din supabase status.
// NU pune service_role sau secret key.
const KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY

const client = createClient(URL, KEY, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
})

const email = 'test1@example.com'

// Introdu parola local
const password = process.env.TEST_USER_PASSWORD

if (!password) {
  throw new Error('Missing TEST_USER_PASSWORD')
}

const { data: login, error: loginError } =
  await client.auth.signInWithPassword({
    email,
    password,
  })

if (loginError) {
  throw loginError
}

console.log('Autentificat ca:', login.user.email)

const ownId = login.user.id

// Test 1: poate citi propriul profil
const own = await client
  .from('profiles')
  .select('id')
  .eq('id', ownId)

console.log('Test 1 - propriul profil:', {
  rows: own.data?.length,
  error: own.error?.message ?? null,
})

// Test 2: poate citi toate profilurile?
const all = await client
  .from('profiles')
  .select('id')

console.log('Test 2 - profiluri vizibile:', {
  rows: all.data?.length,
  ids: all.data?.map((row) => row.id),
  error: all.error?.message ?? null,
})

// Test 3: poate modifica alt profil?
const other = await client
  .from('profiles')
  .update({ bio: 'Unauthorized update test' })
  .neq('id', ownId)
  .select('id')

console.log('Test 3 - modificare alt profil:', {
  rows: other.data?.length,
  error: other.error?.message ?? null,
})

// Test 4: acces fara autentificare
const anonymous = createClient(URL, KEY, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
})

const anonResult = await anonymous
  .from('profiles')
  .select('id')

console.log('Test 4 - vizitator anonim:', {
  status: anonResult.status,
  rows: anonResult.data?.length,
  error: anonResult.error,
})
