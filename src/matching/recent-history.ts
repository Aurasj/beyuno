export const RECENT_WINDOW_DAYS = 7

export function validateDayIndex(dayIndex: number | undefined) {
  if (dayIndex !== undefined && (!Number.isSafeInteger(dayIndex) || dayIndex < 0)) throw new Error('Simulated day index must be a nonnegative safe integer.')
}

// Assignment days, not elapsed rounds, messages or connection decisions.
export function countRecentMatches(days: readonly number[] | undefined, dayIndex?: number): number {
  validateDayIndex(dayIndex)
  if (days === undefined) return 0
  if (!Array.isArray(days) || [...days].some(day => !Number.isSafeInteger(day) || day < 0) || new Set(days).size !== days.length) {
    throw new Error('Match assignment days must be unique nonnegative safe integers.')
  }
  if (days.length === 0) return 0
  if (dayIndex === undefined) throw new Error('A simulated day index is required for match history.')
  return days.filter(day => day >= dayIndex - RECENT_WINDOW_DAYS && day < dayIndex).length
}
