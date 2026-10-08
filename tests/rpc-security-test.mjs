
import { createClient } from '@supabase/supabase-js'

const URL = 'http://127.0.0.1:54321'
const KEY = process.env.SUPABASE_LOCAL_ANON_KEY
const PASSWORD = process.env.TEST_USER_PASSWORD

if (!KEY || !PASSWORD) {
  throw new Error('Missing local test credentials')
}

const options = {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
}

// 1. Vizitator neautentificat
const anonymous = createClient(URL, KEY, options)

const anonResult = await anonymous.rpc('complete_onboarding')

console.log('Test 1 - RPC anonim:', {
  blocked: anonResult.error !== null,
  code: anonResult.error?.code ?? null,
  error: anonResult.error?.message ?? null,
})

// 2. Utilizator autentificat
const user = createClient(URL, KEY, options)

const { data: login, error: loginError } =
  await user.auth.signInWithPassword({
    email: 'test1@example.com',
    password: PASSWORD,
  })

if (loginError) throw loginError

// Incercam accesul explicit la schema private.
// Cererea trebuie respinsa deoarece schema nu este expusa.
const privateClient = createClient(URL, KEY, {
  ...options,
  db: { schema: 'private' },
})

const session = login.session

const privateResult = await fetch(
  `${URL}/rest/v1/rpc/finish_onboarding`,
  {
    method: 'POST',
    headers: {
      apikey: KEY,
      Authorization: `Bearer ${session.access_token}`,
      'Content-Type': 'application/json',
      'Accept-Profile': 'private',
      'Content-Profile': 'private',
    },
    body: '{}',
  }
)

const privateBody = await privateResult.json()
  .catch(() => null)

console.log('Test 2 - RPC schema private:', {
  blocked: !privateResult.ok,
  status: privateResult.status,
  code: privateBody?.code ?? null,
  error: privateBody?.message ?? null,
})
