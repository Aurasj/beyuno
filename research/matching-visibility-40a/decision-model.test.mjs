import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { evaluate, accessible, explore } from './decision-model.mjs'
import { localBoundary, nextDate } from '../../scripts/matching-daily-expiration-model.mjs'

const trace = { target: -10, deadline: 0, expires: 100, preparedVisibleAt: -5,
  sampledAt: -1, markerVisibleAt: 1 }

test('A: precommitted timestamp alone permits late first access when preparation commits late', () => {
  const result = evaluate('time_only', { ...trace, preparedVisibleAt: 1 })
  assert.equal(result.first, 1)
  assert.equal(result.late, true)
})

test('A: gating every read at the deadline rejects legitimate continuing conversations', () => {
  const result = evaluate('window_only', trace)
  assert.equal(accessible(result, -1), true)
  assert.equal(accessible(result, 1), false)
  assert.equal(result.late, false)
})

test('A: an early prepared batch can first authorize late after a safety barrier rolls back', () => {
  const result = evaluate('time_only', { ...trace, gateFreeAt: 2 })
  assert.equal(result.first, 2)
  assert.equal(result.late, true)
})

test('B: an early observation with a late access-enabling certificate commit is insufficient', () => {
  const result = evaluate('certificate_gate', trace)
  assert.equal(result.first, 1)
  assert.equal(result.late, true)
})

test('B: the strict boundary excludes equality, not only later observations', () => {
  assert.equal(evaluate('certificate_gate', { ...trace, sampledAt: 0 }).first, null)
  assert.equal(evaluate('certificate_gate', { ...trace, markerVisibleAt: 0 }).late, true)
})

test('B: an early certificate does not establish that required access locks were available early', () => {
  const result = evaluate('certificate_gate', { ...trace, markerVisibleAt: -0.5, gateFreeAt: 2 })
  assert.equal(result.first, 2)
  assert.equal(result.late, true)
})

test('B: confirmed early availability can continue after the deadline until actual expiration', () => {
  const result = evaluate('certificate_gate', { ...trace, markerVisibleAt: -0.5 })
  assert.equal(result.late, false)
  assert.equal(accessible(result, 1), true)
  assert.equal(accessible(result, trace.expires), false)
})

test('crash before a committed certificate supplies no access or positive release evidence', () => {
  assert.equal(evaluate('certificate_gate', { ...trace, markerVisibleAt: null }).first, null)
})

test('worker absence and exact retries cannot change an already committed model snapshot', () => {
  const snapshot = Object.freeze({ ...trace, markerVisibleAt: -0.5 })
  assert.deepEqual(evaluate('certificate_gate', snapshot), evaluate('certificate_gate', snapshot))
  assert.equal(accessible(evaluate('certificate_gate', snapshot), 10), true)
})

test('a committed preavailability veto must deny the entire batch in every hypothesis', () => {
  for (const hypothesis of ['time_only', 'window_only', 'certificate_gate', 'admission_deadline']) {
    assert.equal(evaluate(hypothesis, { ...trace, vetoBeforeAvailability: true }).first, null)
  }
})

test('pragmatic alternative explicitly admits the late-commit risk and is not a strict solution', () => {
  const result = evaluate('admission_deadline', trace)
  assert.equal(result.first, 1)
  assert.equal(result.late, true)
  assert.equal(accessible(result, 10), true)
})

test('pragmatic alternative forbids fresh admission at or after the boundary', () => {
  for (const sampledAt of [0, 1]) {
    assert.equal(evaluate('admission_deadline', { ...trace, sampledAt }).first, null)
  }
})

test('an admission exactly at publication target is allowed, earlier is not', () => {
  const value = { ...trace, preparedVisibleAt: -20, markerVisibleAt: -9 }
  assert.equal(evaluate('admission_deadline', { ...value, sampledAt: -11 }).first, null)
  assert.equal(evaluate('admission_deadline', { ...value, sampledAt: -10 }).first, -9)
})

test('all modeled paths deny a release whose availability would first occur after expiration', () => {
  for (const hypothesis of ['time_only', 'certificate_gate', 'admission_deadline']) {
    assert.equal(evaluate(hypothesis, { ...trace, preparedVisibleAt: hypothesis === 'time_only' ? 101 : -5,
      markerVisibleAt: 101 }).first, null)
  }
})

test('80 finite histories expose counterexamples or the continuation failure, without claiming a DB proof', () => {
  const results = explore()
  assert.equal(results.reduce((n, r) => n + r.schedules, 0), 80)
  for (const name of ['time_only', 'certificate_gate', 'admission_deadline']) {
    assert.ok(results.find(r => r.hypothesis === name).late > 0)
  }
  const window = results.find(r => r.hypothesis === 'window_only')
  assert.equal(window.late, 0)
  assert.ok(window.continuationDenied > 0)
})

test('model rejects impossible observation ordering instead of fabricating a witness', () => {
  assert.throws(() => evaluate('certificate_gate', { ...trace, preparedVisibleAt: 2 }))
  assert.throws(() => evaluate('certificate_gate', { ...trace, markerVisibleAt: -2 }))
})

test('Bucharest target/deadline/next-day expiry retain the 23/25-hour DST calendar days', () => {
  for (const [date, hours] of [['2027-03-27', 23], ['2027-10-30', 25], ['2027-07-01', 24], ['2027-01-01', 24]]) {
    const target = localBoundary(date), deadline = target + 2 * 3600000
    const expires = localBoundary(nextDate(date))
    const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Bucharest', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    assert.equal(fmt.format(deadline), '22:00')
    assert.equal(fmt.format(expires), '20:00')
    assert.equal((expires - target) / 3600000, hours)
    assert.equal(evaluate('admission_deadline', { target, deadline, expires,
      preparedVisibleAt: target - 1, sampledAt: deadline - 1, markerVisibleAt: deadline + 1 }).late, true)
  }
})

test('research model has no database, process, network or production wiring', async () => {
  const source = await readFile(new URL('./decision-model.mjs', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /\bimport\b|child_process|fetch\(|psql\(|setTimeout\(|process\./)
})
