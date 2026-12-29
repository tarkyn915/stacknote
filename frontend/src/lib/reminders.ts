import { parseTime } from './time'
import type { RecurringChannel, RecurringReminder, RecurringReminderInput } from '../types'

const pad = (n: number) => String(n).padStart(2, '0')
const WEEKDAY_NAMES: Record<number, string> = { 1: '一', 2: '二', 3: '三', 4: '四', 5: '五', 6: '六', 7: '日' }

export const ICON_OPTIONS = ['💧', '🚶', '👀', '🧘', '💊', '☀️', '🍎', '⏰'] as const
export const INTERVAL_PRESETS = [20, 30, 45, 60, 90, 120] as const

export const CHANNEL_META: Record<RecurringChannel, { label: string; short: string; desc: string }> = {
  all: { label: '全部通道', short: '全通道', desc: '网页弹窗 + 浏览器后台推送 + 外部推送（如 Server酱）' },
  browser: { label: '仅浏览器', short: '仅浏览器', desc: '仅网页提醒与浏览器推送，不发外部 Webhook' },
  webhook: { label: '仅外部推送', short: '仅外部', desc: '仅通过 Server酱 / Bark 等外部通道发送，不在网页弹窗' },
}

export const browserTimezone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai'
  } catch {
    return 'Asia/Shanghai'
  }
}

export interface ReminderPreset {
  id: string
  label: string
  hint: string
  input: () => RecurringReminderInput
}

export const REMINDER_PRESETS: ReminderPreset[] = [
  {
    id: 'water',
    label: '喝水提醒',
    hint: '每 60 分钟',
    input: () => ({
      icon: '💧',
      title: '喝水提醒',
      message: '喝几口温水，补充一下水分吧',
      enabled: true,
      mode: 'interval',
      interval_minutes: 60,
      active_start: '09:00',
      active_end: '18:30',
      quiet_start: '12:00',
      quiet_end: '13:30',
      weekdays: [1, 2, 3, 4, 5],
      timezone: browserTimezone(),
      channel: 'all',
      pin_to_board: true,
    }),
  },
  {
    id: 'stand',
    label: '起立走两步',
    hint: '每 45 分钟',
    input: () => ({
      icon: '🚶',
      title: '起立走两步',
      message: '久坐伤身，起身拉伸、走动 2 分钟吧',
      enabled: true,
      mode: 'interval',
      interval_minutes: 45,
      active_start: '09:00',
      active_end: '18:30',
      quiet_start: '12:00',
      quiet_end: '13:30',
      weekdays: [1, 2, 3, 4, 5],
      timezone: browserTimezone(),
      channel: 'all',
      pin_to_board: true,
    }),
  },
  {
    id: 'eyes',
    label: '远眺护眼',
    hint: '每 30 分钟',
    input: () => ({
      icon: '👀',
      title: '远眺护眼',
      message: '离开屏幕看远处 20 秒，眨眨眼放松一下',
      enabled: true,
      mode: 'interval',
      interval_minutes: 30,
      active_start: '09:00',
      active_end: '18:30',
      quiet_start: '12:00',
      quiet_end: '13:30',
      weekdays: [1, 2, 3, 4, 5],
      timezone: browserTimezone(),
      channel: 'browser',
      pin_to_board: false,
    }),
  },
]

export const isPausedToday = (reminder: RecurringReminder, nowMs = Date.now()): boolean => {
  if (!reminder.paused_until) return false
  const ms = parseTime(reminder.paused_until).getTime()
  return !Number.isNaN(ms) && ms > nowMs
}

export const formatWeekdays = (days: number[]): string => {
  const sorted = [...new Set(days)].sort((a, b) => a - b)
  if (sorted.length === 7) return '每天'
  if (sorted.length === 5 && sorted.join(',') === '1,2,3,4,5') return '工作日'
  if (sorted.length === 2 && sorted.join(',') === '6,7') return '周末'
  return sorted.map((d) => `周${WEEKDAY_NAMES[d] ?? d}`).join('、')
}

export const formatScheduleSummary = (r: RecurringReminder): string => {
  const days = formatWeekdays(r.weekdays)
  if (r.mode === 'fixed_times') {
    const times = r.fixed_times.length > 3
      ? `${r.fixed_times.slice(0, 3).join('、')} 等 ${r.fixed_times.length} 次`
      : r.fixed_times.join('、') || '未设时刻'
    return `${days} · ${times}`
  }
  const quiet = r.quiet_start && r.quiet_end ? ` · 午休免打扰` : ''
  return `每 ${r.interval_minutes} 分钟 · ${r.active_start}–${r.active_end} · ${days}${quiet}`
}

const sameCalendarDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

const dayDiff = (target: Date, now: Date) => {
  const a = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime()
  const b = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  return Math.round((a - b) / 86_400_000)
}

export const formatClockTime = (iso: string | null, nowMs = Date.now()): string => {
  if (!iso) return '未排期'
  const d = parseTime(iso)
  if (Number.isNaN(d.getTime())) return '未排期'
  const now = new Date(nowMs)
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  if (sameCalendarDay(d, now)) return hm
  const diff = dayDiff(d, now)
  if (diff === 1) return `明天 ${hm}`
  const wd = WEEKDAY_NAMES[d.getDay() === 0 ? 7 : d.getDay()]
  return `周${wd} ${hm}`
}

export const formatCountdown = (iso: string | null, nowMs = Date.now(), compact = false): string => {
  if (!iso) return ''
  const d = parseTime(iso)
  if (Number.isNaN(d.getTime())) return ''
  const diffMs = d.getTime() - nowMs
  if (diffMs <= 60_000) return compact ? '<1m' : '即将提醒'
  const totalMin = Math.ceil(diffMs / 60_000)
  if (totalMin < 60) return compact ? `${totalMin}m` : `${totalMin} 分钟后`
  const hours = Math.floor(totalMin / 60)
  const mins = totalMin % 60
  if (hours < 12) {
    if (compact) return mins > 0 ? `${hours}h${mins}m` : `${hours}h`
    return mins > 0 ? `${hours} 小时 ${mins} 分后` : `${hours} 小时后`
  }
  return formatClockTime(iso, nowMs)
}

export const listActiveRemindersSorted = (reminders: RecurringReminder[], nowMs = Date.now()): RecurringReminder[] =>
  reminders
    .filter((r) => {
      if (!r.enabled || !r.next_fire_at) return false
      const ms = parseTime(r.next_fire_at).getTime()
      return !Number.isNaN(ms) && ms >= nowMs - 60_000
    })
    .sort((a, b) => parseTime(a.next_fire_at!).getTime() - parseTime(b.next_fire_at!).getTime())

export const findNextActiveReminder = (reminders: RecurringReminder[], nowMs = Date.now()): RecurringReminder | null =>
  listActiveRemindersSorted(reminders, nowMs)[0] ?? null
