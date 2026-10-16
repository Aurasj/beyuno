// RESEARCH ONLY. Symbolic, oracle-known visibility times, not SQL timestamps.
// No database, worker, timers, HTTP, identities or production imports.
// Each visible-at value assumes a complete committed batch and released locks.
export const hypotheses = ['time_only', 'window_only', 'certificate_gate', 'admission_deadline']

export function evaluate(hypothesis, trace) {
  if (!hypotheses.includes(hypothesis)) throw new Error('unknown_hypothesis')
  const { target, deadline, expires, preparedVisibleAt, sampledAt, markerVisibleAt,
    gateFreeAt = target, vetoBeforeAvailability = false } = trace
  if (![target, deadline, expires, gateFreeAt].every(Number.isFinite) ||
      !(target < deadline && deadline < expires)) throw new Error('invalid_model_window')
  const denied = { first: null, until: null, late: false }
  if (vetoBeforeAvailability || preparedVisibleAt === null) return denied
  if (!Number.isFinite(preparedVisibleAt)) throw new Error('invalid_preparation_time')
  let visible = preparedVisibleAt
  if (hypothesis === 'certificate_gate' || hypothesis === 'admission_deadline') {
    if (markerVisibleAt === null) return denied
    if (![sampledAt, markerVisibleAt].every(Number.isFinite) ||
        sampledAt < preparedVisibleAt || markerVisibleAt < sampledAt) throw new Error('noncausal_model_trace')
    if (sampledAt >= deadline || (hypothesis === 'admission_deadline' && sampledAt < target)) return denied
    visible = markerVisibleAt
  }
  const first = Math.max(target, visible, gateFreeAt)
  const until = hypothesis === 'window_only' ? deadline : expires
  if (first >= until) return denied
  return { first, until, late: first >= deadline }
}

export function accessible(result, time) {
  return result.first !== null && time >= result.first && time < result.until
}

// Small exhaustive family of causal histories, not concurrent PostgreSQL tests.
export function explore() {
  return hypotheses.map(hypothesis => {
    let schedules = 0, late = 0, denied = 0, continuationDenied = 0
    for (const sampledAt of [-3, -2, -1, 0, 1]) {
      for (const delay of [0, 1, 2, 4]) {
        const markerVisibleAt = sampledAt + delay
        const trace = { target: -10, deadline: 0, expires: 100, sampledAt, markerVisibleAt,
          preparedVisibleAt: hypothesis.endsWith('only') ? markerVisibleAt : -5 }
        const result = evaluate(hypothesis, trace)
        schedules++
        if (result.late) late++
        if (result.first === null) denied++
        if (result.first !== null && result.first < 0 && !accessible(result, 5)) continuationDenied++
      }
    }
    return { hypothesis, schedules, late, denied, continuationDenied }
  })
}
