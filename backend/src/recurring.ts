export type RecurringMode = 'interval' | 'fixed_times'
export type RecurringChannel = 'all' | 'browser' | 'webhook'

export interface RecurringRule {
  enabled: boolean
  mode: RecurringMode
  interval_minutes: number
  fixed_times: string[]
  active_start: string
  active_end: string
  quiet_start: string | null
  quiet_end: string | null
  weekdays: number[]
  timezone: string
  paused_until: string | null
}

const WEEKDAY_MAP: Record<string, number> = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7,
}

export const DEFAULT_TIMEZONE = 'Asia/Shanghai'

export const isValidTimezone = (tz: string): boolean => {
  if (!tz || tz.length > 64) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date(0))
    return true
  } catch {
    return false
  }
}

export const normalizeTimezone = (tz: unknown): string =>
  typeof tz === 'string' && isValidTimezone(tz.trim()) ? tz.trim() : DEFAULT_TIMEZONE

export const parseHHMM = (value: string): number | null => {
  const m = /^(\d{2}):(\d{2})$/.exec(value)
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  if (h < 0 || h > 23 || min < 0 || min > 59) return null
  return h * 60 + min
}

export const normalizeFixedTimes = (times: unknown): string[] => {
  if (!Array.isArray(times)) return []
  const unique = new Set<string>()
  for (const item of times) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (parseHHMM(trimmed) !== null) unique.add(trimmed)
  }
  return [...unique].sort().slice(0, 24)
}

export const normalizeWeekdays = (days: unknown): number[] => {
  if (!Array.isArray(days)) return [1, 2, 3, 4, 5]
  const unique = new Set<number>()
  for (const item of days) {
    if (typeof item === 'number' && Number.isInteger(item) && item >= 1 && item <= 7) {
      unique.add(item)
    }
  }
  return [...unique].sort((a, b) => a - b)
}

interface LocalParts {
  year: number
  month: number
  day: number
  weekday: number
  hour: number
  minute: number
  second: number
}

const formatterCache = new Map<string, Intl.DateTimeFormat>()

const getFormatter = (timeZone: string) => {
  let fmt = formatterCache.get(timeZone)
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
    formatterCache.set(timeZone, fmt)
  }
  return fmt
}

export const getLocalParts = (date: Date, timeZone: string): LocalParts => {
  const parts = getFormatter(timeZone).formatToParts(date)
  let year = 1970
  let month = 1
  let day = 1
  let weekday = 1
  let hour = 0
  let minute = 0
  let second = 0
  for (const p of parts) {
    if (p.type === 'year') year = Number(p.value)
    else if (p.type === 'month') month = Number(p.value)
    else if (p.type === 'day') day = Number(p.value)
    else if (p.type === 'weekday') weekday = WEEKDAY_MAP[p.value] ?? 1
    else if (p.type === 'hour') hour = Number(p.value) === 24 ? 0 : Number(p.value)
    else if (p.type === 'minute') minute = Number(p.value)
    else if (p.type === 'second') second = Number(p.value)
  }
  return { year, month, day, weekday, hour, minute, second }
}

export const localWallClockToUtc = (
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date => {
  const targetUtcAsLocal = Date.UTC(year, month - 1, day, hour, minute, 0, 0)
  let guess = targetUtcAsLocal
  for (let i = 0; i < 3; i++) {
    const actual = getLocalParts(new Date(guess), timeZone)
    const actualAsUtc = Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, actual.second, 0)
    const diff = targetUtcAsLocal - actualAsUtc
    if (diff === 0) break
    guess += diff
  }
  return new Date(guess)
}

const addCalendarDays = (year: number, month: number, day: number, delta: number) => {
  const d = new Date(Date.UTC(year, month - 1, day + delta, 12, 0, 0))
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() }
}

const isQuietMinute = (minuteOfDay: number, quietStart: number | null, quietEnd: number | null): boolean =>
  quietStart !== null && quietEnd !== null && quietStart < quietEnd && minuteOfDay >= quietStart && minuteOfDay < quietEnd

export const computeEndOfLocalDayUtc = (timeZone: string, now = new Date()): string => {
  const tz = normalizeTimezone(timeZone)
  const local = getLocalParts(now, tz)
  const next = addCalendarDays(local.year, local.month, local.day, 1)
  return localWallClockToUtc(next.year, next.month, next.day, 0, 0, tz).toISOString()
}

export const computeNextFireAt = (rule: RecurringRule, after = new Date()): string | null => {
  if (!rule.enabled || !rule.weekdays.length) return null
  const tz = normalizeTimezone(rule.timezone)
  const weekdaySet = new Set(rule.weekdays)
  const pausedMs = rule.paused_until ? Date.parse(rule.paused_until) : Number.NaN
  const isPausedAhead = !Number.isNaN(pausedMs) && pausedMs > after.getTime()
  const baselineMs = isPausedAhead ? pausedMs : after.getTime()
  const baseline = new Date(baselineMs)

  if (rule.mode === 'fixed_times') {
    const times = normalizeFixedTimes(rule.fixed_times)
    if (!times.length) return null
    const baseLocal = getLocalParts(baseline, tz)
    for (let offset = 0; offset < 14; offset++) {
      const cal = addCalendarDays(baseLocal.year, baseLocal.month, baseLocal.day, offset)
      const probe = localWallClockToUtc(cal.year, cal.month, cal.day, 12, 0, tz)
      const wd = getLocalParts(probe, tz).weekday
      if (!weekdaySet.has(wd)) continue
      for (const hhmm of times) {
        const mins = parseHHMM(hhmm)
        if (mins === null) continue
        const slot = localWallClockToUtc(cal.year, cal.month, cal.day, Math.floor(mins / 60), mins % 60, tz)
        if (isPausedAhead ? slot.getTime() >= baselineMs : slot.getTime() > baselineMs) {
          return slot.toISOString()
        }
      }
    }
    return null
  }

  // mode === 'interval'
  const interval = Math.max(1, Math.min(720, Math.round(rule.interval_minutes || 60)))
  const startMin = parseHHMM(rule.active_start) ?? 9 * 60
  const endMin = parseHHMM(rule.active_end) ?? 18 * 60 + 30
  const effectiveEnd = Math.max(startMin, endMin)
  const quietStart = rule.quiet_start ? parseHHMM(rule.quiet_start) : null
  const quietEnd = rule.quiet_end ? parseHHMM(rule.quiet_end) : null
  const hasQuiet = quietStart !== null && quietEnd !== null && quietStart < quietEnd

  const firstMinuteForDay = (): number | null => {
    let m = startMin
    if (hasQuiet && isQuietMinute(m, quietStart, quietEnd)) m = quietEnd!
    return m <= effectiveEnd ? m : null
  }

  const startOfValidDay = firstMinuteForDay()
  if (startOfValidDay === null) return null

  const candidate = isPausedAhead
    ? baseline
    : new Date(baselineMs + interval * 60_000)

  const candLocal = getLocalParts(candidate, tz)
  const candMin = candLocal.hour * 60 + candLocal.minute

  // Check if baseline itself was before today's start on a valid weekday:
  // if so, the first trigger should happen right at today's active_start (not skipped by interval).
  const baseLocal = getLocalParts(baseline, tz)
  const baseMin = baseLocal.hour * 60 + baseLocal.minute
  if (weekdaySet.has(baseLocal.weekday) && baseMin < startOfValidDay) {
    const startSlot = localWallClockToUtc(
      baseLocal.year,
      baseLocal.month,
      baseLocal.day,
      Math.floor(startOfValidDay / 60),
      startOfValidDay % 60,
      tz,
    )
    if (startSlot.getTime() > after.getTime()) return startSlot.toISOString()
  }

  if (weekdaySet.has(candLocal.weekday) && candMin >= startMin && candMin <= effectiveEnd) {
    if (hasQuiet && isQuietMinute(candMin, quietStart, quietEnd)) {
      if (quietEnd! <= effectiveEnd) {
        const afterQuiet = localWallClockToUtc(
          candLocal.year,
          candLocal.month,
          candLocal.day,
          Math.floor(quietEnd! / 60),
          quietEnd! % 60,
          tz,
        )
        if (afterQuiet.getTime() > after.getTime()) return afterQuiet.toISOString()
      }
    } else if (candidate.getTime() > after.getTime()) {
      return candidate.toISOString()
    }
  }

  // Otherwise advance to the earliest valid weekday start slot strictly after `after`
  for (let offset = 0; offset < 14; offset++) {
    const cal = addCalendarDays(baseLocal.year, baseLocal.month, baseLocal.day, offset)
    const slot = localWallClockToUtc(
      cal.year,
      cal.month,
      cal.day,
      Math.floor(startOfValidDay / 60),
      startOfValidDay % 60,
      tz,
    )
    const wd = getLocalParts(slot, tz).weekday
    if (!weekdaySet.has(wd)) continue
    if (isPausedAhead ? slot.getTime() >= baselineMs : slot.getTime() > after.getTime()) {
      return slot.toISOString()
    }
  }

  return null
}
