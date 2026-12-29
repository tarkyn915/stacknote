import webpush from 'web-push'
import {
  advanceRecurringReminderFire,
  claimNotificationLog,
  deletePushSubscriptionByEndpoint,
  getColumns,
  getNotificationSettings,
  listDueRecurringReminders,
  listPushSubscriptions,
  listScheduledActiveNotes,
  readMeta,
  writeMeta,
  type NotificationSettings,
  type PushSubscriptionRecord,
  type RecurringReminder,
  type WebhookKind,
} from './db'
import { computeNextFireAt } from './recurring'

export interface NotificationPayload {
  title: string
  body: string
  tag: string
  url: string
  event: 'start' | 'end' | 'recurring' | 'test'
  noteId?: number
  reminderId?: number
  targetAt?: string
}

export interface PushDispatchResult {
  total: number
  sent: number
  failed: number
  error?: string
}

export interface WebhookDispatchResult {
  configured: boolean
  ok: boolean
  status?: number
  error?: string
}

const GRACE_MS = 15 * 60 * 1000
let vapidConfigured = false
let checking = false

export const isValidHttpUrl = (value: string): boolean => {
  if (!value || value.length > 1024) return false
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

export const normalizeWebhookUrl = (raw: string, kind: WebhookKind): string => {
  const value = raw.trim()
  if (!value) return ''
  if (kind === 'serverchan') {
    const legacyWrapped = /^https?:\/\/sctapi\.ftqq\.com\/([^/?#]+)\.send$/i.exec(value)
    const key = legacyWrapped ? legacyWrapped[1] : (!/^https?:\/\//i.test(value) ? value : null)
    if (key) {
      const scx = /^scx-(\d+)-[a-zA-Z0-9_-]{4,128}$/.exec(key)
      if (scx) return `https://${scx[1]}.max.ft07.com/${key}.send`
      const sctp = /^sctp(\d+)t[a-zA-Z0-9_-]{4,128}$/i.exec(key)
      if (sctp) return `https://${sctp[1]}.push.ft07.com/send/${key}.send`
      if (!legacyWrapped && /^[a-zA-Z0-9_-]{8,128}$/.test(key)) return `https://sctapi.ftqq.com/${key}.send`
    }
  }
  return value
}

export const getVapidPublicKey = (): string => ensureVapid().publicKey

const ensureVapid = () => {
  let publicKey = process.env.VAPID_PUBLIC_KEY?.trim() || readMeta('vapid_public_key') || ''
  let privateKey = process.env.VAPID_PRIVATE_KEY?.trim() || readMeta('vapid_private_key') || ''
  if (!publicKey || !privateKey) {
    const generated = webpush.generateVAPIDKeys()
    publicKey = generated.publicKey
    privateKey = generated.privateKey
    writeMeta('vapid_public_key', publicKey)
    writeMeta('vapid_private_key', privateKey)
  }
  if (!vapidConfigured) {
    const subject = process.env.VAPID_SUBJECT?.trim() || 'mailto:admin@stacknote.local'
    webpush.setVapidDetails(subject, publicKey, privateKey)
    vapidConfigured = true
  }
  return { publicKey, privateKey }
}

const detectWebhookKind = (url: string, configured: WebhookKind): Exclude<WebhookKind, 'auto'> => {
  if (configured !== 'auto') return configured
  try {
    const host = new URL(url).hostname.toLowerCase()
    if (host.includes('ftqq.com') || host.endsWith('.ft07.com') || host === 'ft07.com') return 'serverchan'
    if (host.includes('feishu.cn') || host.includes('larksuite.com')) return 'feishu'
    if (host.includes('qyapi.weixin.qq.com')) return 'wecom'
    if (host.includes('oapi.dingtalk.com')) return 'dingtalk'
    if (host === 'api.day.app') return 'bark'
  } catch {
    // Fallback to generic payload
  }
  return 'generic'
}

const buildWebhookBody = (kind: Exclude<WebhookKind, 'auto'>, payload: NotificationPayload): Record<string, unknown> => {
  const combined = `${payload.title}\n${payload.body}`
  if (kind === 'bark') {
    return { title: payload.title, body: payload.body, group: 'Stacknote' }
  }
  if (kind === 'serverchan') {
    return { title: payload.title.slice(0, 32), desp: payload.body }
  }
  if (kind === 'feishu') {
    return { msg_type: 'text', content: { text: combined } }
  }
  if (kind === 'wecom' || kind === 'dingtalk') {
    return { msgtype: 'text', text: { content: combined } }
  }
  return {
    title: payload.title,
    body: payload.body,
    event: payload.event,
    note_id: payload.noteId ?? null,
    reminder_id: payload.reminderId ?? null,
    target_at: payload.targetAt ?? null,
    sent_at: new Date().toISOString(),
  }
}

export const sendWebhook = async (settings: NotificationSettings, payload: NotificationPayload): Promise<WebhookDispatchResult> => {
  const url = normalizeWebhookUrl(settings.webhook_url, settings.webhook_type)
  if (!settings.webhook_enabled || !isValidHttpUrl(url)) {
    return { configured: false, ok: false }
  }
  const kind = detectWebhookKind(url, settings.webhook_type)
  const body = buildWebhookBody(kind, payload)
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    })
    const text = await res.text().catch(() => '')
    const parsedError = (() => {
      try {
        const data = JSON.parse(text) as { code?: number; errcode?: number; message?: string; info?: string; msg?: string; errmsg?: string }
        return {
          code: data.code,
          errcode: data.errcode,
          text: data.message || data.info || data.msg || data.errmsg || '',
        }
      } catch {
        return null
      }
    })()
    if (!res.ok) {
      return { configured: true, ok: false, status: res.status, error: parsedError?.text || text.slice(0, 120) || `HTTP ${res.status}` }
    }
    if ((kind === 'serverchan' || kind === 'feishu' || kind === 'wecom' || kind === 'dingtalk') && parsedError) {
      if (typeof parsedError.code === 'number' && parsedError.code !== 0) {
        return { configured: true, ok: false, status: res.status, error: parsedError.text || `错误码 ${parsedError.code}` }
      }
      if (typeof parsedError.errcode === 'number' && parsedError.errcode !== 0) {
        return { configured: true, ok: false, status: res.status, error: parsedError.text || `错误码 ${parsedError.errcode}` }
      }
    }
    return { configured: true, ok: true, status: res.status }
  } catch (err) {
    return { configured: true, ok: false, error: err instanceof Error ? err.message : '网络请求失败' }
  }
}

export const sendWebPushToSubscriptions = async (
  subscriptions: PushSubscriptionRecord[],
  payload: NotificationPayload,
): Promise<PushDispatchResult> => {
  if (!subscriptions.length) return { total: 0, sent: 0, failed: 0 }
  ensureVapid()
  const serialized = JSON.stringify(payload)
  let sent = 0
  let failed = 0
  let lastError: string | undefined

  await Promise.all(
    subscriptions.map(async (sub) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          serialized,
          { TTL: 3600 },
        )
        sent += 1
      } catch (err) {
        failed += 1
        const statusCode = (err as { statusCode?: number })?.statusCode
        if (statusCode === 404 || statusCode === 410) {
          deletePushSubscriptionByEndpoint(sub.endpoint)
        }
        lastError = err instanceof Error ? err.message : '推送失败'
      }
    }),
  )

  return { total: subscriptions.length, sent, failed, ...(lastError ? { error: lastError } : {}) }
}

const summarizeContent = (content: string): string => {
  const cleaned = content
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '[图片]')
    .replace(/^\s*-\s*\[[ xX]\]\s*/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return '（空白便签）'
  return cleaned.length > 120 ? `${cleaned.slice(0, 119)}…` : cleaned
}

const buildNotePayload = (noteId: number, content: string, kind: 'start' | 'end', targetAt: string, leadMinutes: number): NotificationPayload => {
  const title = kind === 'start'
    ? (leadMinutes > 0 ? `任务将在 ${leadMinutes} 分钟后开始` : '任务开始提醒')
    : (leadMinutes > 0 ? `任务将在 ${leadMinutes} 分钟后结束` : '任务到期提醒')
  return {
    title,
    body: summarizeContent(content),
    tag: `stacknote-${noteId}-${kind}-${targetAt}`,
    url: '/',
    event: kind,
    noteId,
    targetAt,
  }
}

const buildRecurringPayload = (reminder: RecurringReminder, targetAt: string): NotificationPayload => ({
  title: reminder.icon ? `${reminder.icon} ${reminder.title}` : reminder.title,
  body: reminder.message || '定期提醒时间到啦',
  tag: `stacknote-recurring-${reminder.id}-${targetAt}`,
  url: '/',
  event: 'recurring',
  reminderId: reminder.id,
  targetAt,
})

export const checkDueNotifications = async (now = new Date()) => {
  if (checking) return
  checking = true
  try {
    const nowMs = now.getTime()
    const nowIso = now.toISOString()
    const notes = listScheduledActiveNotes()
    const dueReminders = listDueRecurringReminders(nowIso)
    if (!notes.length && !dueReminders.length) return

    const doneCache = new Map<number, Set<string>>()
    const settingsCache = new Map<number, NotificationSettings>()
    const subsCache = new Map<number, PushSubscriptionRecord[]>()

    const getDone = (uid: number) => {
      let set = doneCache.get(uid)
      if (!set) {
        set = new Set(getColumns(uid).filter((c) => c.color === 'green').map((c) => c.id))
        doneCache.set(uid, set)
      }
      return set
    }
    const getSettings = (uid: number) => {
      let s = settingsCache.get(uid)
      if (!s) {
        s = getNotificationSettings(uid)
        settingsCache.set(uid, s)
      }
      return s
    }
    const getSubs = (uid: number) => {
      let list = subsCache.get(uid)
      if (!list) {
        list = listPushSubscriptions(uid)
        subsCache.set(uid, list)
      }
      return list
    }

    const tasks: Promise<unknown>[] = []
    for (const note of notes) {
      if (getDone(note.user_id).has(note.status)) continue
      const settings = getSettings(note.user_id)
      const subs = getSubs(note.user_id)
      const hasWebhook = settings.webhook_enabled && isValidHttpUrl(normalizeWebhookUrl(settings.webhook_url, settings.webhook_type))
      if (!subs.length && !hasWebhook) continue

      const checks: { kind: 'start' | 'end'; at: string }[] = []
      if (settings.notify_start && note.start_at) checks.push({ kind: 'start', at: note.start_at })
      if (settings.notify_end && note.scheduled_at) checks.push({ kind: 'end', at: note.scheduled_at })

      for (const { kind, at } of checks) {
        const targetMs = Date.parse(at)
        if (Number.isNaN(targetMs)) continue
        const fireAtMs = targetMs - settings.lead_minutes * 60_000
        if (nowMs < fireAtMs || nowMs - fireAtMs > GRACE_MS) continue
        if (!claimNotificationLog(note.id, kind, at, settings.lead_minutes)) continue

        const payload = buildNotePayload(note.id, note.content, kind, at, settings.lead_minutes)
        if (subs.length) tasks.push(sendWebPushToSubscriptions(subs, payload))
        if (hasWebhook) tasks.push(sendWebhook(settings, payload))
      }
    }

    for (const reminder of dueReminders) {
      const fireAtIso = reminder.next_fire_at
      if (!fireAtIso) continue
      const fireAtMs = Date.parse(fireAtIso)
      const nextFireAt = computeNextFireAt(reminder, now)
      if (Number.isNaN(fireAtMs) || nowMs - fireAtMs > GRACE_MS) {
        advanceRecurringReminderFire(reminder.id, fireAtIso, nextFireAt, null)
        continue
      }
      if (!advanceRecurringReminderFire(reminder.id, fireAtIso, nextFireAt, fireAtIso)) continue

      const settings = getSettings(reminder.user_id)
      const subs = getSubs(reminder.user_id)
      const hasWebhook = settings.webhook_enabled && isValidHttpUrl(normalizeWebhookUrl(settings.webhook_url, settings.webhook_type))
      const payload = buildRecurringPayload(reminder, fireAtIso)

      if ((reminder.channel === 'all' || reminder.channel === 'browser') && subs.length) {
        tasks.push(sendWebPushToSubscriptions(subs, payload))
      }
      if ((reminder.channel === 'all' || reminder.channel === 'webhook') && hasWebhook) {
        tasks.push(sendWebhook(settings, payload))
      }
    }

    if (tasks.length) await Promise.allSettled(tasks)
  } finally {
    checking = false
  }
}

export const sendTestRecurringReminder = async (uid: number, reminder: RecurringReminder) => {
  const settings = getNotificationSettings(uid)
  const subs = listPushSubscriptions(uid)
  const payload: NotificationPayload = {
    title: reminder.icon ? `${reminder.icon} ${reminder.title}（测试）` : `${reminder.title}（测试）`,
    body: reminder.message || '定期提醒通道工作正常，到点后会像这样提醒你。',
    tag: `stacknote-recurring-test-${reminder.id}-${Date.now()}`,
    url: '/',
    event: 'recurring',
    reminderId: reminder.id,
  }
  const sendPush = reminder.channel === 'all' || reminder.channel === 'browser'
  const sendHook = reminder.channel === 'all' || reminder.channel === 'webhook'
  const [push, webhook] = await Promise.all([
    sendPush ? sendWebPushToSubscriptions(subs, payload) : Promise.resolve(null),
    sendHook ? sendWebhook(settings, payload) : Promise.resolve(null),
  ])
  return { push, webhook }
}

export const sendTestNotification = async (uid: number, channel: 'all' | 'push' | 'webhook' = 'all') => {
  const settings = getNotificationSettings(uid)
  const subs = listPushSubscriptions(uid)
  const payload: NotificationPayload = {
    title: '便利贴测试通知',
    body: '通知通道工作正常，任务到点后会像这样提醒你。',
    tag: `stacknote-test-${Date.now()}`,
    url: '/',
    event: 'test',
  }
  const [push, webhook] = await Promise.all([
    channel === 'webhook' ? Promise.resolve(null) : sendWebPushToSubscriptions(subs, payload),
    channel === 'push' ? Promise.resolve(null) : sendWebhook(settings, payload),
  ])
  return { push, webhook }
}

export const startNotificationScheduler = () => {
  const raw = Number(process.env.NOTIFY_INTERVAL_MS)
  const intervalMs = Number.isFinite(raw) && raw >= 500 ? raw : 30_000
  const timer = setInterval(() => {
    void checkDueNotifications()
  }, intervalMs)
  timer.unref()
  return timer
}
