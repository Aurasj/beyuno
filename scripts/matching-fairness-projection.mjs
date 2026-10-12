// SYNTHETIC contract only: no database, no persistence, no publication authority.
// The future real adapter must prove completeness and verified release evidence.
export function calendarDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Invalid round date')
  const instant = Date.parse(`${value}T00:00:00Z`)
  if (!Number.isFinite(instant) || new Date(instant).toISOString().slice(0, 10) !== value) throw new Error('Invalid round date')
  return instant / 86400000 // encoding of a calendar date, not publication elapsed time
}

export function projectSyntheticFairness({ baselineDate, roundDate, initialWaitingDays, priorPublishedRoundDates, verifiedComplete, rows }) {
  const from = calendarDay(baselineDate), day = calendarDay(roundDate)
  if (verifiedComplete !== true || from > day || !Number.isSafeInteger(initialWaitingDays) || initialWaitingDays < 0 || !Array.isArray(rows) || !Array.isArray(priorPublishedRoundDates)) {
    throw new Error('Missing or invalid ledger integrity')
  }
  // Baseline waiting alone cannot prove that the earlier seven-day window was
  // empty. Require explicit, complete pre-baseline publication evidence too.
  const priorDays = [...priorPublishedRoundDates].map(calendarDay)
  if (priorDays.some(index => index >= from) || new Set(priorDays).size !== priorDays.length) throw new Error('Invalid baseline publication history')
  const byDay = new Map()
  const frozen = new Set(['paused', 'not_enrolled', 'ineligible', 'withdrawn', 'active_overlap'])
  for (const row of rows) {
    const index = calendarDay(row.roundDate)
    if (index < from || index >= day || byDay.has(index)) throw new Error('Duplicate or out-of-window outcome')
    if (!['completed', 'failed', 'cancelled'].includes(row.roundState)) throw new Error('Nonfinal round outcome')
    if (!['eligible_unmatched', 'published', ...frozen].includes(row.outcome)) throw new Error('Unknown outcome')
    if (row.outcome === 'published' && (row.roundState !== 'completed' || typeof row.confirmedRelease !== 'string' || !row.confirmedRelease)) {
      throw new Error('Published outcome requires confirmed release')
    }
    if (row.outcome !== 'published' && row.confirmedRelease != null) throw new Error('Unexpected release evidence')
    byDay.set(index, row)
  }
  if (byDay.size !== day - from) throw new Error('Missing calendar-round history')
  let waitingDays = initialWaitingDays
  const dailyMatchDays = [...priorDays].sort((a,b) => a-b)
  for (let index = from; index < day; index++) {
    const row = byDay.get(index)
    if (!row) throw new Error('Missing calendar-round history')
    if (row.roundState !== 'completed') continue
    if (row.outcome === 'published') {
      waitingDays = 0
      dailyMatchDays.push(index)
    } else if (row.outcome === 'eligible_unmatched') {
      waitingDays++
      if (!Number.isSafeInteger(waitingDays)) throw new Error('Waiting counter overflow')
    }
  }
  return {
    waitingDays,
    recentAssignments: dailyMatchDays.filter(index => index >= day - 7 && index < day).length,
    dailyMatchDays,
    suggestFlexibility: waitingDays >= 2,
  }
}
