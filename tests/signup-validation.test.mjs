import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

// Compile the pure frontend helpers with the existing compiler; no backend calls.
const source = await readFile(new URL('../src/lib/signup.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2023 } })
const { validateSignup, allowsDevelopmentSignup, signupErrorMessage } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`)
const today = new Date(2026, 9, 9, 12)
const valid = { email: 'person@example.com', password: 'LongPassword123', birthDate: '2000-02-29', ageConfirmed: true, termsAccepted: true, privacyAcknowledged:true }

test('accepts a valid adult, trimmed email, and exact eighteenth birthday', () => {
  assert.deepEqual(validateSignup(valid, today), {})
  assert.deepEqual(validateSignup({ ...valid, email: ' person@example.com ', birthDate: '2008-10-09' }, today), {})
})
test('requires each registration field independently', () => {
  assert.deepEqual(Object.keys(validateSignup({ email: '', password: '', birthDate: '', ageConfirmed: false, termsAccepted: false, privacyAcknowledged:false }, today)), ['email', 'password', 'birthDate', 'ageConfirmed', 'termsAccepted', 'privacyAcknowledged'])
})
test('rejects malformed emails and each missing password requirement', () => {
  for (const email of ['person', 'person@', 'person@example', 'a b@example.com']) assert.ok(validateSignup({ ...valid, email }, today).email)
  for (const password of ['Short123', 'lowercase123456', 'UPPERCASE123456', 'NoNumbersHere']) assert.ok(validateSignup({ ...valid, password }, today).password)
})
test('rejects impossible, malformed, future, and underage dates', () => {
  for (const birthDate of ['2001-02-29', '2000-02-30', '2000-04-31', '2000-13-01', '2000-00-10', '2000-01-00', '0000-01-01', '01/01/2000', '2000-1-01', '2008-10-10', '2026-10-10', '2027-01-01']) {
    assert.ok(validateSignup({ ...valid, birthDate }, today).birthDate, birthDate)
  }
})
test('handles leap birthdays conservatively on February 28 and March 1', () => {
  const leapBirth = { ...valid, birthDate: '2008-02-29' }
  assert.ok(validateSignup(leapBirth, new Date(2026, 1, 28, 12)).birthDate)
  assert.deepEqual(validateSignup(leapBirth, new Date(2026, 2, 1, 12)), {})
})
test('only allows the two exact local Supabase origins in development', () => {
  assert.equal(allowsDevelopmentSignup('http://127.0.0.1:55321'), true)
  assert.equal(allowsDevelopmentSignup('http://127.0.0.1:55321/'), true)
  assert.equal(allowsDevelopmentSignup('http://127.0.0.1:56321'), true)
  assert.equal(allowsDevelopmentSignup('http://127.0.0.1:56321/'), true)
  for (const url of ['http://127.0.0.1:55321', 'http://127.0.0.1:56321']) assert.equal(allowsDevelopmentSignup(url, false), false)
  for (const url of ['http://localhost:56321', 'http://127.0.0.1:56322', 'http://127.0.0.1:56321@remote.invalid', 'http://127.0.0.1:56321/?x=1', 'http://127.0.0.1:56321/#x', 'http://127.0.0.1:056321', 'http://127.0.0.1:56321/rest/v1', 'http://[::1]:56321', 'http://127.0.0.2:56321', 'http://127.0.0.1:56321 ']) assert.equal(allowsDevelopmentSignup(url), false)
  for (const url of ['http://127.0.0.1:54321', 'http://127.0.0.1:54321/', undefined, '', 'https://example.supabase.co', 'http://localhost:55321', 'https://127.0.0.1:55321', 'http://127.0.0.1:55322', 'http://127.0.0.1:55321/rest/v1/', 'http://127.0.0.1:55321@evil.example', 'http://127.0.0.1:55321.evil.example', 'http://127.0.0.1:55321/?redirect=remote']) assert.equal(allowsDevelopmentSignup(url), false, url)
})
test('explains age, Terms, rate-limit and unknown server failures safely', () => {
  assert.match(signupErrorMessage({ message: 'You must be at least 18 years old' }), /age/)
  assert.match(signupErrorMessage({ message: 'Invalid terms version' }), /dev-0.1/)
  assert.match(signupErrorMessage({ message: 'Too many requests' }), /wait/)
  assert.doesNotMatch(signupErrorMessage({ message: 'internal database details' }), /internal database/)
})
