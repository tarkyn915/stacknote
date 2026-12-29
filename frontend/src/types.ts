export type Color = 'auto' | 'yellow' | 'green' | 'blue' | 'pink' | 'purple' | 'teal' | 'orange' | 'red' | 'dark'
export type Paint = Exclude<Color, 'auto'>
export type Priority = 'p0' | 'p1' | 'p2'

export const PRIORITIES: Record<Priority, { label: string; name: string; color: string; bg: string; rank: number }> = {
  p0: { label: 'P0', name: '紧急', color: '#EF4444', bg: '#DC2626', rank: 0 },
  p1: { label: 'P1', name: '高优', color: '#F97316', bg: '#EA580C', rank: 1 },
  p2: { label: 'P2', name: '普通', color: '#3B82F6', bg: '#2563EB', rank: 2 },
}

export const PRIORITY_LIST: Priority[] = ['p0', 'p1', 'p2']

export const priorityRank = (priority: Priority | null | undefined) =>
  priority && priority in PRIORITIES ? PRIORITIES[priority].rank : 99

export interface Note {
  id: number
  content: string
  color: Color
  is_pinned: boolean
  status: string
  group_id: string | null
  tag: string | null
  priority: Priority | null
  start_at: string | null
  scheduled_at: string | null
  is_archived: boolean
  completed_at: string | null
  in_progress: boolean
  created_at: string
  updated_at: string
}

export type NotePatch = Partial<
  Pick<Note, 'content' | 'color' | 'is_pinned' | 'status' | 'group_id' | 'tag' | 'priority' | 'start_at' | 'scheduled_at' | 'is_archived' | 'in_progress' | 'completed_at'>
>

export interface NoteSchedule {
  start_at: string | null
  scheduled_at: string | null
}

export const EMPTY_SCHEDULE: NoteSchedule = { start_at: null, scheduled_at: null }

export interface Column {
  id: string
  name: string
  color: Paint
}

export interface Tag {
  id: string
  name: string
  color: Paint
}

export interface NoteGroup {
  id: string
  column_id: string
  name: string
}

export interface User {
  id: number
  username: string
  role: 'admin' | 'user'
  created_at: string
}

export type WebhookKind = 'auto' | 'bark' | 'serverchan' | 'feishu' | 'wecom' | 'dingtalk' | 'generic'

export interface NotificationSettings {
  notify_start: boolean
  notify_end: boolean
  lead_minutes: number
  webhook_enabled: boolean
  webhook_type: WebhookKind
  webhook_url: string
}

export interface NotificationSettingsResponse {
  settings: NotificationSettings
  vapidPublicKey: string
  subscriptionCount: number
  subscriptions: { id: number; endpoint: string; user_agent: string; created_at: string }[]
}

export interface NotificationTestResult {
  push: { total: number; sent: number; failed: number; error?: string } | null
  webhook: { configured: boolean; ok: boolean; status?: number; error?: string } | null
}

export type RecurringMode = 'interval' | 'fixed_times'
export type RecurringChannel = 'all' | 'browser' | 'webhook'

export interface RecurringReminder {
  id: number
  title: string
  message: string
  icon: string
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
  channel: RecurringChannel
  pin_to_board: boolean
  next_fire_at: string | null
  paused_until: string | null
  last_fired_at: string | null
  created_at: string
  updated_at: string
}

export interface RecurringReminderInput {
  title: string
  message?: string
  icon?: string
  enabled?: boolean
  mode?: RecurringMode
  interval_minutes?: number
  fixed_times?: string[]
  active_start?: string
  active_end?: string
  quiet_start?: string | null
  quiet_end?: string | null
  weekdays?: number[]
  timezone?: string
  channel?: RecurringChannel
  pin_to_board?: boolean
}

export type SaveState = 'dirty' | 'saving' | 'saved' | 'error'

export const COLUMN_MIME = 'application/x-column'

export const COLORS: Record<Paint, { hex: string; ink: string }> = {
  yellow: { hex: '#EAB308', ink: '#1C1917' },
  green: { hex: '#6B9E78', ink: '#10240F' },
  blue: { hex: '#7CC4E8', ink: '#0F2537' },
  pink: { hex: '#F0A8C8', ink: '#3B0A22' },
  purple: { hex: '#B9A3F5', ink: '#2A1859' },
  teal: { hex: '#6FCFC3', ink: '#0B3B36' },
  orange: { hex: '#F6A65B', ink: '#3D1C00' },
  red: { hex: '#F08C8C', ink: '#3F0A0A' },
  dark: { hex: '#374151', ink: '#F3F4F6' },
}

export const COLOR_LIST = Object.keys(COLORS) as Paint[]

export const pickState = (n: Note): NotePatch => ({
  status: n.status,
  group_id: n.group_id,
  completed_at: n.completed_at,
  is_pinned: n.is_pinned,
  in_progress: n.in_progress,
  is_archived: n.is_archived,
  tag: n.tag,
  priority: n.priority,
})

export const noteColors = (note: Note, columns: Column[], tags: Tag[]) => {
  const tag = tags.find((t) => t.id === note.tag)
  const col = columns.find((c) => c.id === note.status)
  const c = tag ? tag.color : note.color === 'auto' ? col?.color ?? 'yellow' : (note.color as Paint)
  return COLORS[c] ?? COLORS.yellow
}
