import cors from 'cors'
import express, { type NextFunction, type Request, type Response } from 'express'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { BackupError, createUserBackup, restoreUserBackup, validateUserBackup } from './backup'
import { hashPassword, signJwt, verifyJwt, verifyPassword } from './auth'
import {
  COLORS,
  LEAD_MINUTES_OPTIONS,
  PRIORITIES,
  RECURRING_CHANNELS,
  RECURRING_MODES,
  WEBHOOK_KINDS,
  archiveColumn,
  createNote,
  createRecurringReminder,
  clearTag,
  createUser,
  deletePushSubscription,
  deleteRecurringReminder,
  deleteUser,
  deleteNote,
  deleteNotes,
  findUser,
  findUserByToken,
  getColumns,
  getGroups,
  getNote,
  getNotificationSettings,
  getRecurringReminder,
  getTags,
  getUser,
  hasUploadReference,
  listNotes,
  listPushSubscriptions,
  listRecurringReminders,
  listUsers,
  ownsLegacyUploads,
  ownsNotes,
  pauseTodayRecurringReminder,
  readMeta,
  removeColumn,
  removeGroup,
  rotateToken,
  saveColumns,
  saveGroups,
  saveNotificationSettings,
  saveTags,
  setNoteOrder,
  setPassword,
  snoozeRecurringReminder,
  syncColumnCompletion,
  updateNote,
  updateRecurringReminder,
  upsertPushSubscription,
  userCount,
  writeMeta,
  type Column,
  type NoteInput,
  type NoteGroup,
  type Priority,
  type RecurringChannel,
  type RecurringMode,
  type RecurringReminderInput,
  type Tag,
  type User,
  type WebhookKind,
} from './db'
import { getVapidPublicKey, isValidHttpUrl, normalizeWebhookUrl, sendTestNotification, sendTestRecurringReminder, startNotificationScheduler } from './notify'
import { isValidTimezone, normalizeFixedTimes, normalizeWeekdays, parseHHMM } from './recurring'

const PORT = Number(process.env.PORT) || 3000
const STATIC_DIR = process.env.STATIC_DIR ?? path.resolve(__dirname, '..', '..', 'frontend', 'dist')
const UPLOAD_DIR = path.join(path.dirname(process.env.DB_PATH ?? path.resolve(__dirname, '..', 'data', 'notes.db')), 'uploads')
const DEFAULT_ALLOW_REGISTER = process.env.ALLOW_REGISTER !== 'false'
const IMAGE_EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }
fs.mkdirSync(UPLOAD_DIR, { recursive: true })

const app = express()
app.disable('x-powered-by')
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  next()
})
app.use(cors())
app.use(express.json({ limit: '1mb' }))

declare global {
  namespace Express {
    interface Request {
      user: User
    }
  }
}

const publicUser = (u: User) => ({ id: u.id, username: u.username, role: u.role, created_at: u.created_at })
const registerEnabled = () => {
  const saved = readMeta('allow_register')
  return saved === undefined ? DEFAULT_ALLOW_REGISTER : saved === 'true'
}
const sessionCookie = (req: Request, res: Response, token: string) => {
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''
  res.append('Set-Cookie', `session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000${secure}`)
}
const cookieValue = (req: Request, name: string) =>
  req.headers.cookie?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1)

const requireUser = (req: Request, res: Response, next: NextFunction) => {
  const auth = req.headers.authorization ?? ''
  const apiToken = req.headers['x-api-token']
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : ''
  const cookie = cookieValue(req, 'session') ?? ''
  const user = apiToken
    ? findUserByToken(String(apiToken))
    : (() => {
        const token = bearer || cookie
        const payload = token ? verifyJwt(token) : null
        const found = payload ? getUser(Number(payload.sub)) : undefined
        if (found && payload?.ver !== found.auth_version) return undefined
        if (found && bearer) sessionCookie(req, res, bearer)
        return found
      })()
  if (!user) return res.status(401).json({ error: 'unauthorized' })
  req.user = user
  next()
}

const validCredentials = (username: unknown, password: unknown) =>
  typeof username === 'string' && /^[a-zA-Z0-9_\-\u4e00-\u9fa5]{2,24}$/.test(username) && typeof password === 'string' && password.length >= 6 && password.length <= 128

if (userCount() === 0 && process.env.INITIAL_ADMIN_PASSWORD) {
  const username = process.env.INITIAL_ADMIN_USERNAME || 'admin'
  const password = process.env.INITIAL_ADMIN_PASSWORD
  if (!validCredentials(username, password)) {
    throw new Error('初始管理员配置无效：INITIAL_ADMIN_USERNAME 需为 2-24 位字母、数字、下划线、连字符或中文，INITIAL_ADMIN_PASSWORD 需为 6-128 位')
  }
  createUser(username, hashPassword(password))
}

const userId = (value: string) => {
  const id = Number(value)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

const validImage = (buffer: Buffer, type: string) => {
  if (type === 'image/png') return buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  if (type === 'image/jpeg') return buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255
  if (type === 'image/gif') return buffer.subarray(0, 6).toString('ascii').match(/^GIF8[79]a$/) !== null
  return type === 'image/webp' && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP'
}

const validImageName = (name: string) => /^[a-z\d_-]+\.(png|jpg|gif|webp)$/i.test(name)

app.post('/api/auth/register', (req, res) => {
  const { username, password } = req.body ?? {}
  if (!validCredentials(username, password)) return res.status(400).json({ error: '用户名 2-24 位，密码至少 6 位' })
  if (!registerEnabled() && userCount() > 0) return res.status(403).json({ error: '未开放注册' })
  if (findUser(username)) return res.status(409).json({ error: '用户名已存在' })
  const user = createUser(username, hashPassword(password))
  const token = signJwt({ sub: user.id, ver: user.auth_version })
  sessionCookie(req, res, token)
  res.status(201).json({ token, user: publicUser(user) })
})

app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body ?? {}
  const user = typeof username === 'string' ? findUser(username) : undefined
  if (!user || typeof password !== 'string' || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: '用户名或密码错误' })
  }
  const token = signJwt({ sub: user.id, ver: user.auth_version })
  sessionCookie(req, res, token)
  res.json({ token, user: publicUser(user) })
})

app.post('/api/auth/logout', (_req, res) => {
  res.append('Set-Cookie', 'session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0')
  res.status(204).end()
})

app.get('/api/config', (_req, res) => res.json({ allowRegister: registerEnabled() || userCount() === 0 }))

app.get('/uploads/:name', requireUser, (req, res, next) => {
  const name = String(req.params.name)
  if (!validImageName(name) || !ownsLegacyUploads(req.user.id) || !hasUploadReference(req.user.id, name)) return res.status(404).end()
  const file = path.join(UPLOAD_DIR, name)
  if (!fs.existsSync(file)) return res.status(404).end()
  res.sendFile(file, (err) => err && next(err))
})

app.use('/api', requireUser)

app.get('/api/data/export', (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Disposition', 'attachment; filename="sticky-notes-backup.json"')
    res.json(createUserBackup(req.user.id, UPLOAD_DIR))
  } catch (error) {
    if (error instanceof BackupError) return res.status(409).json({ error: error.message })
    next(error)
  }
})

app.post('/api/data/import', express.raw({ type: 'application/octet-stream', limit: '100mb' }), (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store')
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: '请选择有效的备份文件' })
  let value: unknown
  try {
    value = JSON.parse(req.body.toString('utf8'))
  } catch {
    return res.status(400).json({ error: '备份文件不是有效的 JSON' })
  }
  try {
    const backup = validateUserBackup(value)
    const result = restoreUserBackup(req.user.id, backup, UPLOAD_DIR)
    res.json({ ok: true, ...result })
  } catch (error) {
    if (error instanceof BackupError) return res.status(400).json({ error: error.message })
    next(error)
  }
})

app.get('/api/me', (req, res) => res.json(publicUser(req.user)))
app.post('/api/me/password', (req, res) => {
  const { currentPassword, password } = req.body ?? {}
  if (typeof currentPassword !== 'string' || !verifyPassword(currentPassword, req.user.password_hash)) return res.status(400).json({ error: '当前密码不正确' })
  if (typeof password !== 'string' || password.length < 6 || password.length > 128) return res.status(400).json({ error: '新密码需为 6-128 位' })
  setPassword(req.user.id, hashPassword(password))
  res.json({ ok: true })
})
app.get('/api/me/token', (req, res) => res.set('Cache-Control', 'no-store').json({ api_token: req.user.api_token }))
app.post('/api/me/token', (req, res) => res.set('Cache-Control', 'no-store').json({ api_token: rotateToken(req.user.id) }))

app.get('/api/notifications/settings', (req, res) => {
  const subs = listPushSubscriptions(req.user.id)
  res.set('Cache-Control', 'no-store').json({
    settings: getNotificationSettings(req.user.id),
    vapidPublicKey: getVapidPublicKey(),
    subscriptionCount: subs.length,
    subscriptions: subs.map((s) => ({ id: s.id, endpoint: s.endpoint, user_agent: s.user_agent, created_at: s.created_at })),
  })
})

app.put('/api/notifications/settings', (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>
  const current = getNotificationSettings(req.user.id)
  const notify_start = typeof body.notify_start === 'boolean' ? body.notify_start : current.notify_start
  const notify_end = typeof body.notify_end === 'boolean' ? body.notify_end : current.notify_end
  const lead_minutes = body.lead_minutes !== undefined ? body.lead_minutes : current.lead_minutes
  if (typeof lead_minutes !== 'number' || !(LEAD_MINUTES_OPTIONS as readonly number[]).includes(lead_minutes)) {
    return res.status(400).json({ error: '提前提醒时间无效' })
  }
  const webhook_enabled = typeof body.webhook_enabled === 'boolean' ? body.webhook_enabled : current.webhook_enabled
  const webhook_type = body.webhook_type !== undefined ? body.webhook_type : current.webhook_type
  if (typeof webhook_type !== 'string' || !(WEBHOOK_KINDS as readonly string[]).includes(webhook_type)) {
    return res.status(400).json({ error: '推送通道类型无效' })
  }
  const rawUrl = typeof body.webhook_url === 'string' ? body.webhook_url.trim() : current.webhook_url
  const webhook_url = normalizeWebhookUrl(rawUrl, webhook_type as WebhookKind)
  if (webhook_url && !isValidHttpUrl(webhook_url)) {
    return res.status(400).json({ error: webhook_type === 'serverchan' ? '请填写有效的 Server酱 SendKey 或 .send 推送地址' : '推送地址必须是有效的 http(s) 链接' })
  }
  if (webhook_enabled && !webhook_url) {
    return res.status(400).json({ error: '启用外部推送前请先填写推送地址' })
  }
  const next = {
    notify_start,
    notify_end,
    lead_minutes,
    webhook_enabled,
    webhook_type: webhook_type as WebhookKind,
    webhook_url,
  }
  saveNotificationSettings(req.user.id, next)
  res.json({ settings: next })
})

app.post('/api/notifications/subscribe', (req, res) => {
  const { endpoint, keys } = (req.body ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }
  if (
    typeof endpoint !== 'string' || !isValidHttpUrl(endpoint) ||
    !keys || typeof keys.p256dh !== 'string' || !keys.p256dh || keys.p256dh.length > 512 ||
    typeof keys.auth !== 'string' || !keys.auth || keys.auth.length > 512
  ) {
    return res.status(400).json({ error: '推送订阅信息无效' })
  }
  upsertPushSubscription(req.user.id, {
    endpoint,
    p256dh: keys.p256dh,
    auth: keys.auth,
    user_agent: String(req.headers['user-agent'] ?? ''),
  })
  res.status(201).json({ ok: true, subscriptionCount: listPushSubscriptions(req.user.id).length })
})

app.post('/api/notifications/unsubscribe', (req, res) => {
  const { endpoint } = (req.body ?? {}) as { endpoint?: unknown }
  if (typeof endpoint !== 'string' || !endpoint) return res.status(400).json({ error: 'bad request' })
  deletePushSubscription(req.user.id, endpoint)
  res.json({ ok: true, subscriptionCount: listPushSubscriptions(req.user.id).length })
})

app.post('/api/notifications/test', async (req, res, next) => {
  try {
    const rawChannel = (req.body as { channel?: unknown } | undefined)?.channel
    const channel = rawChannel === 'push' || rawChannel === 'webhook' || rawChannel === 'all' ? rawChannel : 'all'
    const result = await sendTestNotification(req.user.id, channel)
    res.json(result)
  } catch (err) {
    next(err)
  }
})

const parseReminderBody = (body: unknown, partial: boolean): { ok: true; data: Partial<RecurringReminderInput> } | { ok: false; error: string } => {
  const src = (body ?? {}) as Record<string, unknown>
  const out: Partial<RecurringReminderInput> = {}

  if (!partial || src.title !== undefined) {
    if (typeof src.title !== 'string' || !src.title.trim() || src.title.trim().length > 40) {
      return { ok: false, error: '提醒标题需为 1-40 字' }
    }
    out.title = src.title.trim()
  }
  if (src.message !== undefined) {
    if (typeof src.message !== 'string' || src.message.length > 200) return { ok: false, error: '提醒内容不能超过 200 字' }
    out.message = src.message.trim()
  }
  if (src.icon !== undefined) {
    if (typeof src.icon !== 'string' || src.icon.length > 16) return { ok: false, error: '图标格式无效' }
    out.icon = src.icon.trim() || '⏰'
  }
  if (src.enabled !== undefined) {
    if (typeof src.enabled !== 'boolean') return { ok: false, error: '开关状态无效' }
    out.enabled = src.enabled
  }
  if (src.mode !== undefined) {
    if (typeof src.mode !== 'string' || !(RECURRING_MODES as readonly string[]).includes(src.mode)) {
      return { ok: false, error: '提醒模式无效' }
    }
    out.mode = src.mode as RecurringMode
  }
  if (src.interval_minutes !== undefined) {
    if (typeof src.interval_minutes !== 'number' || !Number.isFinite(src.interval_minutes) || src.interval_minutes < 1 || src.interval_minutes > 720) {
      return { ok: false, error: '提醒间隔需在 1-720 分钟之间' }
    }
    out.interval_minutes = Math.round(src.interval_minutes)
  }
  if (src.fixed_times !== undefined) {
    if (!Array.isArray(src.fixed_times)) return { ok: false, error: '固定提醒时刻格式无效' }
    const normalized = normalizeFixedTimes(src.fixed_times)
    if (src.fixed_times.length > 0 && normalized.length === 0) return { ok: false, error: '固定提醒时刻需为 HH:MM 格式' }
    out.fixed_times = normalized
  }
  if (src.active_start !== undefined) {
    if (typeof src.active_start !== 'string' || parseHHMM(src.active_start) === null) return { ok: false, error: '开始时段格式无效' }
    out.active_start = src.active_start
  }
  if (src.active_end !== undefined) {
    if (typeof src.active_end !== 'string' || parseHHMM(src.active_end) === null) return { ok: false, error: '结束时段格式无效' }
    out.active_end = src.active_end
  }
  if (src.quiet_start !== undefined) {
    if (src.quiet_start !== null && (typeof src.quiet_start !== 'string' || parseHHMM(src.quiet_start) === null)) {
      return { ok: false, error: '免打扰开始时间格式无效' }
    }
    out.quiet_start = src.quiet_start
  }
  if (src.quiet_end !== undefined) {
    if (src.quiet_end !== null && (typeof src.quiet_end !== 'string' || parseHHMM(src.quiet_end) === null)) {
      return { ok: false, error: '免打扰结束时间格式无效' }
    }
    out.quiet_end = src.quiet_end
  }
  if (src.weekdays !== undefined) {
    if (!Array.isArray(src.weekdays)) return { ok: false, error: '重复日期格式无效' }
    const days = normalizeWeekdays(src.weekdays)
    if (!days.length) return { ok: false, error: '请至少选择一天' }
    out.weekdays = days
  }
  if (src.timezone !== undefined) {
    if (typeof src.timezone !== 'string' || !isValidTimezone(src.timezone.trim())) return { ok: false, error: '时区无效' }
    out.timezone = src.timezone.trim()
  }
  if (src.channel !== undefined) {
    if (typeof src.channel !== 'string' || !(RECURRING_CHANNELS as readonly string[]).includes(src.channel)) {
      return { ok: false, error: '通知通道无效' }
    }
    out.channel = src.channel as RecurringChannel
  }
  if (src.pin_to_board !== undefined) {
    if (typeof src.pin_to_board !== 'boolean') return { ok: false, error: '看板固定状态无效' }
    out.pin_to_board = src.pin_to_board
  }
  if (src.next_fire_at !== undefined) {
    if (src.next_fire_at !== null && (typeof src.next_fire_at !== 'string' || Number.isNaN(Date.parse(src.next_fire_at)))) {
      return { ok: false, error: '下次提醒时间无效' }
    }
    out.next_fire_at = src.next_fire_at
  }
  return { ok: true, data: out }
}

const validateReminderConsistency = (
  mode: RecurringMode,
  fixedTimes: string[],
  activeStart: string,
  activeEnd: string,
  quietStart: string | null,
  quietEnd: string | null,
): string | null => {
  if (mode === 'fixed_times' && fixedTimes.length === 0) {
    return '固定时刻模式请至少添加一个时间点'
  }
  if (mode === 'interval') {
    const startMin = parseHHMM(activeStart)
    const endMin = parseHHMM(activeEnd)
    if (startMin === null || endMin === null || endMin <= startMin) {
      return '活跃结束时间需晚于开始时间'
    }
    if ((quietStart && !quietEnd) || (!quietStart && quietEnd)) {
      return '免打扰时段需同时填写开始和结束时间'
    }
    if (quietStart && quietEnd) {
      const qs = parseHHMM(quietStart)
      const qe = parseHHMM(quietEnd)
      if (qs === null || qe === null || qe <= qs) {
        return '免打扰结束时间需晚于开始时间'
      }
    }
  }
  return null
}

app.get('/api/reminders', (req, res) => {
  res.set('Cache-Control', 'no-store').json(listRecurringReminders(req.user.id))
})

app.post('/api/reminders', (req, res) => {
  if (listRecurringReminders(req.user.id).length >= 50) {
    return res.status(400).json({ error: '定期提醒最多创建 50 条' })
  }
  const parsed = parseReminderBody(req.body, false)
  if (!parsed.ok) return res.status(400).json({ error: parsed.error })
  const mode = parsed.data.mode ?? 'interval'
  const fixedTimes = parsed.data.fixed_times ?? []
  const activeStart = parsed.data.active_start ?? '09:00'
  const activeEnd = parsed.data.active_end ?? '18:30'
  const quietStart = parsed.data.quiet_start ?? null
  const quietEnd = parsed.data.quiet_end ?? null
  const err = validateReminderConsistency(mode, fixedTimes, activeStart, activeEnd, quietStart, quietEnd)
  if (err) return res.status(400).json({ error: err })
  const created = createRecurringReminder(req.user.id, parsed.data as RecurringReminderInput)
  res.status(201).json(created)
})

app.patch('/api/reminders/:id', (req, res) => {
  const id = userId(String(req.params.id))
  if (id === null) return res.status(400).json({ error: 'bad request' })
  const current = getRecurringReminder(req.user.id, id)
  if (!current) return res.status(404).json({ error: 'not found' })
  const parsed = parseReminderBody(req.body, true)
  if (!parsed.ok) return res.status(400).json({ error: parsed.error })
  const mode = parsed.data.mode ?? current.mode
  const fixedTimes = parsed.data.fixed_times ?? current.fixed_times
  const activeStart = parsed.data.active_start ?? current.active_start
  const activeEnd = parsed.data.active_end ?? current.active_end
  const quietStart = parsed.data.quiet_start !== undefined ? parsed.data.quiet_start : current.quiet_start
  const quietEnd = parsed.data.quiet_end !== undefined ? parsed.data.quiet_end : current.quiet_end
  const err = validateReminderConsistency(mode, fixedTimes, activeStart, activeEnd, quietStart, quietEnd)
  if (err) return res.status(400).json({ error: err })
  const updated = updateRecurringReminder(req.user.id, id, parsed.data)
  if (!updated) return res.status(404).json({ error: 'not found' })
  res.json(updated)
})

app.delete('/api/reminders/:id', (req, res) => {
  const id = userId(String(req.params.id))
  if (id === null) return res.status(400).json({ error: 'bad request' })
  if (!deleteRecurringReminder(req.user.id, id)) return res.status(404).json({ error: 'not found' })
  res.status(204).end()
})

app.post('/api/reminders/:id/snooze', (req, res) => {
  const id = userId(String(req.params.id))
  if (id === null) return res.status(400).json({ error: 'bad request' })
  const raw = (req.body as { minutes?: unknown } | undefined)?.minutes
  const minutes = raw === undefined ? 10 : Number(raw)
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > 180) {
    return res.status(400).json({ error: '延后时间需在 1-180 分钟之间' })
  }
  const updated = snoozeRecurringReminder(req.user.id, id, minutes)
  if (!updated) return res.status(404).json({ error: 'not found' })
  res.json(updated)
})

app.post('/api/reminders/:id/pause-today', (req, res) => {
  const id = userId(String(req.params.id))
  if (id === null) return res.status(400).json({ error: 'bad request' })
  const raw = (req.body as { paused?: unknown } | undefined)?.paused
  const paused = typeof raw === 'boolean' ? raw : true
  const updated = pauseTodayRecurringReminder(req.user.id, id, paused)
  if (!updated) return res.status(404).json({ error: 'not found' })
  res.json(updated)
})

app.post('/api/reminders/:id/test', async (req, res, next) => {
  try {
    const id = userId(String(req.params.id))
    if (id === null) return res.status(400).json({ error: 'bad request' })
    const reminder = getRecurringReminder(req.user.id, id)
    if (!reminder) return res.status(404).json({ error: 'not found' })
    const result = await sendTestRecurringReminder(req.user.id, reminder)
    res.json(result)
  } catch (err) {
    next(err)
  }
})

const requireAdmin = (req: Request, res: Response, next: NextFunction) => (req.user.role === 'admin' ? next() : res.status(403).json({ error: '需要管理员权限' }))

app.get('/api/admin/config', requireAdmin, (_req, res) => res.json({ allowRegister: registerEnabled() }))
app.put('/api/admin/config', requireAdmin, (req, res) => {
  const { allowRegister } = req.body ?? {}
  if (typeof allowRegister !== 'boolean') return res.status(400).json({ error: 'bad request' })
  writeMeta('allow_register', String(allowRegister))
  res.json({ allowRegister })
})

app.get('/api/users', requireAdmin, (_req, res) => res.json(listUsers()))
app.post('/api/users', requireAdmin, (req, res) => {
  const { username, password } = req.body ?? {}
  if (!validCredentials(username, password)) return res.status(400).json({ error: '用户名 2-24 位，密码至少 6 位' })
  if (findUser(username)) return res.status(409).json({ error: '用户名已存在' })
  const user = createUser(username, hashPassword(password))
  res.status(201).json({ id: user.id, username: user.username, role: user.role, created_at: user.created_at })
})
app.delete('/api/users/:id', requireAdmin, (req, res) => {
  const id = userId(String(req.params.id))
  if (id === null) return res.status(400).json({ error: 'bad request' })
  if (id === req.user.id) return res.status(400).json({ error: '不能删除当前登录的账号' })
  if (!getUser(id)) return res.status(404).json({ error: 'not found' })
  deleteUser(id)
  fs.rmSync(path.join(UPLOAD_DIR, String(id)), { recursive: true, force: true })
  res.status(204).end()
})
app.post('/api/users/:id/password', requireAdmin, (req, res) => {
  const { password } = req.body ?? {}
  const id = userId(String(req.params.id))
  if (typeof password !== 'string' || password.length < 6 || password.length > 128) return res.status(400).json({ error: '密码需为 6-128 位' })
  if (id === null || !setPassword(id, hashPassword(password)).changes) return res.status(404).json({ error: 'not found' })
  res.json({ ok: true })
})

const sanitize = (uid: number, body: unknown): NoteInput => {
  const src = (body ?? {}) as Record<string, unknown>
  const input: NoteInput = {}
  if (typeof src.content === 'string') input.content = src.content
  if (typeof src.color === 'string' && (COLORS as readonly string[]).includes(src.color)) input.color = src.color
  if (typeof src.is_pinned === 'boolean') input.is_pinned = src.is_pinned
  if (typeof src.is_archived === 'boolean') input.is_archived = src.is_archived
  if (typeof src.in_progress === 'boolean') input.in_progress = src.in_progress
  if (typeof src.status === 'string' && src.status.length <= 32) input.status = src.status
  if (src.group_id === null || typeof src.group_id === 'string') input.group_id = src.group_id
  if (src.tag === null || (typeof src.tag === 'string' && getTags(uid).some((t) => t.id === src.tag))) input.tag = src.tag as string | null
  if (src.priority === null || (typeof src.priority === 'string' && (PRIORITIES as readonly string[]).includes(src.priority))) {
    input.priority = src.priority as Priority | null
  }
  for (const key of ['start_at', 'scheduled_at', 'completed_at'] as const) {
    if (src[key] === null || (typeof src[key] === 'string' && !Number.isNaN(Date.parse(src[key])))) input[key] = src[key] as string | null
  }
  return input
}

app.get('/api/notes', (req, res) => res.json(listNotes(req.user.id, req.query.archived === '1')))

const validNoteGroup = (uid: number, input: NoteInput) => input.group_id === undefined || input.group_id === null ||
  getGroups(uid).some((group) => group.id === input.group_id && group.column_id === (input.status ?? 'todo'))

app.post('/api/notes', (req, res) => {
  const input = sanitize(req.user.id, req.body)
  if (!validNoteGroup(req.user.id, input)) return res.status(400).json({ error: '分组不存在或不属于此列' })
  res.status(201).json(createNote(req.user.id, input))
})

app.put('/api/notes/order', (req, res) => {
  const { ids } = (req.body ?? {}) as { ids?: unknown }
  if (
    !Array.isArray(ids) ||
    ids.length > 10000 ||
    !ids.every((id) => Number.isSafeInteger(id) && id > 0) ||
    new Set(ids).size !== ids.length ||
    !ownsNotes(req.user.id, ids)
  ) return res.status(400).json({ error: 'bad request' })
  setNoteOrder(req.user.id, ids)
  res.status(204).end()
})

app.patch('/api/notes/:id', (req, res) => {
  const current = getNote(req.user.id, Number(req.params.id))
  if (!current) return res.status(404).json({ error: 'not found' })
  const input = sanitize(req.user.id, req.body)
  if (!validNoteGroup(req.user.id, { ...input, status: input.status ?? current.status })) return res.status(400).json({ error: '分组不存在或不属于此列' })
  const note = updateNote(req.user.id, current.id, input)
  if (!note) return res.status(404).json({ error: 'not found' })
  res.json(note)
})

app.post('/api/notes/batch-delete', (req, res) => {
  const { ids } = (req.body ?? {}) as { ids?: unknown }
  if (
    !Array.isArray(ids) ||
    ids.length === 0 ||
    ids.length > 1000 ||
    !ids.every((id) => Number.isSafeInteger(id) && id > 0)
  ) {
    return res.status(400).json({ error: 'bad request' })
  }
  const unique = [...new Set(ids as number[])]
  const deleted = deleteNotes(req.user.id, unique)
  res.json({ deleted })
})

app.delete('/api/notes/:id', (req, res) => {
  if (!deleteNote(req.user.id, Number(req.params.id))) return res.status(404).json({ error: 'not found' })
  res.status(204).end()
})

const NAME_MAX = 20
const isName = (name: unknown): name is string => typeof name === 'string' && name.trim().length > 0 && name.trim().length <= NAME_MAX
const isColor = (c: unknown): c is Column['color'] => typeof c === 'string' && (COLORS as readonly string[]).includes(c)

app.get('/api/groups', (req, res) => res.json(getGroups(req.user.id)))

app.post('/api/groups', (req, res) => {
  const { name, column_id } = req.body ?? {}
  const column = getColumns(req.user.id).find((item) => item.id === column_id)
  if (!isName(name) || !column || column.color === 'green') return res.status(400).json({ error: '请选择待办列，并填写 1-20 字的分组名称' })
  const groups = getGroups(req.user.id)
  if (groups.length >= 1000) return res.status(400).json({ error: '分组数量已达上限' })
  const group: NoteGroup = { id: `g${crypto.randomBytes(12).toString('hex')}`, column_id, name: name.trim() }
  saveGroups(req.user.id, [...groups, group])
  res.status(201).json(group)
})

app.patch('/api/groups/:id', (req, res) => {
  const groups = getGroups(req.user.id)
  const group = groups.find((item) => item.id === req.params.id)
  if (!group) return res.status(404).json({ error: 'not found' })
  if (!isName(req.body?.name)) return res.status(400).json({ error: '分组名称需为 1-20 字' })
  group.name = req.body.name.trim()
  saveGroups(req.user.id, groups)
  res.json(group)
})

app.delete('/api/groups/:id', (req, res) => {
  if (!getGroups(req.user.id).some((group) => group.id === req.params.id)) return res.status(404).json({ error: 'not found' })
  removeGroup(req.user.id, req.params.id)
  res.status(204).end()
})

app.get('/api/columns', (req, res) => res.json(getColumns(req.user.id)))

app.put('/api/columns', (req, res) => {
  const { ids } = (req.body ?? {}) as { ids?: unknown }
  const cols = getColumns(req.user.id)
  if (!Array.isArray(ids) || ids.length !== cols.length || new Set(ids).size !== ids.length || !ids.every((id) => cols.some((c) => c.id === id))) {
    return res.status(400).json({ error: 'bad request' })
  }
  const sorted = ids.map((id) => cols.find((c) => c.id === id)!)
  saveColumns(req.user.id, sorted)
  res.json(sorted)
})

app.post('/api/columns', (req, res) => {
  const { name } = (req.body ?? {}) as { name?: unknown }
  if (!isName(name)) return res.status(400).json({ error: 'bad request' })
  const col: Column = { id: `c${crypto.randomBytes(12).toString('hex')}`, name: name.trim(), color: 'yellow' }
  saveColumns(req.user.id, [...getColumns(req.user.id), col])
  res.status(201).json(col)
})

app.post('/api/columns/:id/archive', (req, res) => res.json({ count: archiveColumn(req.user.id, req.params.id) }))

app.patch('/api/columns/:id', (req, res) => {
  const { name, color } = (req.body ?? {}) as { name?: unknown; color?: unknown }
  const cols = getColumns(req.user.id)
  const col = cols.find((c) => c.id === req.params.id)
  if (!col) return res.status(404).json({ error: 'not found' })
  if (name !== undefined) {
    if (!isName(name)) return res.status(400).json({ error: 'bad request' })
    col.name = name.trim()
  }
  if (color !== undefined) {
    if (!isColor(color) || color === 'auto') return res.status(400).json({ error: 'bad request' })
    col.color = color
  }
  saveColumns(req.user.id, cols)
  if (color !== undefined) syncColumnCompletion(req.user.id, col.id, col.color === 'green')
  res.json(col)
})

app.delete('/api/columns/:id', (req, res) => {
  const cols = getColumns(req.user.id)
  if (cols.length <= 1) return res.status(400).json({ error: 'bad request' })
  if (!cols.some((c) => c.id === req.params.id)) return res.status(404).json({ error: 'not found' })
  removeColumn(req.user.id, req.params.id)
  res.status(204).end()
})

app.get('/api/tags', (req, res) => res.json(getTags(req.user.id)))

app.post('/api/tags', (req, res) => {
  const { name, color } = (req.body ?? {}) as { name?: unknown; color?: unknown }
  if (!isName(name) || !isColor(color) || color === 'auto') return res.status(400).json({ error: 'bad request' })
  const tag: Tag = { id: `t${crypto.randomBytes(12).toString('hex')}`, name: name.trim(), color }
  saveTags(req.user.id, [...getTags(req.user.id), tag])
  res.status(201).json(tag)
})

app.patch('/api/tags/:id', (req, res) => {
  const { name, color } = (req.body ?? {}) as { name?: unknown; color?: unknown }
  const tags = getTags(req.user.id)
  const tag = tags.find((t) => t.id === req.params.id)
  if (!tag) return res.status(404).json({ error: 'not found' })
  if (name !== undefined) {
    if (!isName(name)) return res.status(400).json({ error: 'bad request' })
    tag.name = name.trim()
  }
  if (color !== undefined) {
    if (!isColor(color) || color === 'auto') return res.status(400).json({ error: 'bad request' })
    tag.color = color
  }
  saveTags(req.user.id, tags)
  res.json(tag)
})

app.delete('/api/tags/:id', (req, res) => {
  const tags = getTags(req.user.id)
  if (!tags.some((t) => t.id === req.params.id)) return res.status(404).json({ error: 'not found' })
  saveTags(req.user.id, tags.filter((t) => t.id !== req.params.id))
  clearTag(req.user.id, req.params.id)
  res.status(204).end()
})

app.get('/api/uploads/:uid/:name', (req, res, next) => {
  const uid = userId(String(req.params.uid))
  const name = String(req.params.name)
  if (uid !== req.user.id || !validImageName(name)) return res.status(404).end()
  const file = path.join(UPLOAD_DIR, String(uid), name)
  if (!fs.existsSync(file)) return res.status(404).end()
  res.sendFile(file, (err) => err && next(err))
})

app.post('/api/upload', express.raw({ type: 'image/*', limit: '10mb' }), (req, res) => {
  const type = req.headers['content-type'] ?? ''
  const ext = IMAGE_EXT[type]
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)
  if (!ext || !body.length || !validImage(body, type)) return res.status(400).json({ error: '图片格式无效' })
  const name = `${Date.now().toString(36)}${crypto.randomBytes(12).toString('hex')}.${ext}`
  const userDir = path.join(UPLOAD_DIR, String(req.user.id))
  fs.mkdirSync(userDir, { recursive: true })
  fs.writeFileSync(path.join(userDir, name), body)
  res.status(201).json({ url: `/api/uploads/${req.user.id}/${name}` })
})

app.use('/api', (_req, res) => res.status(404).json({ error: 'not found' }))

if (fs.existsSync(STATIC_DIR)) {
  app.use(express.static(STATIC_DIR))
  app.use((req, res, next) =>
    req.method === 'GET' && !req.path.startsWith('/api') ? res.sendFile(path.join(STATIC_DIR, 'index.html')) : next(),
  )
}

app.use((err: Err, req: Request, res: Response, _next: NextFunction) => {
  const status = err.status ?? 500
  const message = status === 413
    ? (req.path === '/api/data/import' ? '备份文件不能超过 100MB' : '请求数据过大')
    : status === 400 ? 'bad request' : 'server error'
  res.status(status).json({ error: message })
})
type Err = Error & { status?: number }

startNotificationScheduler()

app.listen(PORT, () => console.info(`notes server listening on http://localhost:${PORT}`))
