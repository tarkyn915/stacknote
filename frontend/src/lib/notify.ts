import { api } from './api'
import { parseTime } from './time'
import { toast } from './toast'
import type { Column, Note, NotificationSettings, RecurringReminder } from '../types'

const GRACE_MS = 15 * 60 * 1000
const RECURRING_RECENT_MS = 90 * 1000
const fgStorageKey = (uid: number) => `notified-fg:${uid}`

const urlBase64ToUint8Array = (base64String: string): Uint8Array<ArrayBuffer> => {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = window.atob(base64)
  const buffer = new ArrayBuffer(raw.length)
  const output = new Uint8Array(buffer)
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i)
  return output
}

export const getPushSupport = () => {
  const hasNotification = typeof window !== 'undefined' && 'Notification' in window
  const hasServiceWorker = typeof navigator !== 'undefined' && 'serviceWorker' in navigator
  const hasPushManager = typeof window !== 'undefined' && 'PushManager' in window
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
  const isIos = /iPhone|iPad|iPod/i.test(ua)
  const standalone = typeof window !== 'undefined' && (
    window.matchMedia('(display-mode: standalone)').matches ||
    Boolean((navigator as Navigator & { standalone?: boolean }).standalone)
  )
  return {
    hasNotification,
    hasPush: hasNotification && hasServiceWorker && hasPushManager && window.isSecureContext,
    isSecureContext: typeof window !== 'undefined' ? window.isSecureContext : false,
    permission: hasNotification ? Notification.permission : ('unsupported' as const),
    isIosNotStandalone: isIos && !standalone,
  }
}

const getServiceWorkerRegistration = async (): Promise<ServiceWorkerRegistration | null> => {
  if (!('serviceWorker' in navigator)) return null
  const existing = await navigator.serviceWorker.getRegistration()
  if (existing) return existing
  try {
    return await navigator.serviceWorker.register('/sw.js')
  } catch {
    return null
  }
}

export const getCurrentPushSubscription = async (): Promise<PushSubscription | null> => {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return null
  try {
    const reg = await navigator.serviceWorker.getRegistration()
    if (!reg) return null
    return await reg.pushManager.getSubscription()
  } catch {
    return null
  }
}

export const enableBrowserPush = async (vapidPublicKey: string): Promise<{ mode: 'push' | 'foreground'; subscriptionCount?: number }> => {
  if (!('Notification' in window)) throw new Error('当前浏览器不支持系统通知')
  const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
  if (permission !== 'granted') {
    throw new Error('通知权限未开启，请在浏览器地址栏权限设置中允许通知')
  }
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !window.isSecureContext) {
    return { mode: 'foreground' }
  }
  const reg = await getServiceWorkerRegistration()
  if (!reg) return { mode: 'foreground' }

  const readyReg = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<ServiceWorkerRegistration>((resolve) => setTimeout(() => resolve(reg), 4000)),
  ])
  let sub = await readyReg.pushManager.getSubscription()
  if (!sub) {
    sub = await readyReg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
    })
  }
  const json = sub.toJSON()
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    throw new Error('无法获取浏览器推送订阅凭据')
  }
  const res = await api.subscribePush({
    endpoint: json.endpoint,
    keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
  })
  return { mode: 'push', subscriptionCount: res.subscriptionCount }
}

export const disableBrowserPush = async (): Promise<{ subscriptionCount?: number }> => {
  const sub = await getCurrentPushSubscription()
  if (!sub) return {}
  const endpoint = sub.endpoint
  await sub.unsubscribe().catch(() => {})
  const res = await api.unsubscribePush(endpoint)
  return { subscriptionCount: res.subscriptionCount }
}

export const playReminderChime = () => {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const now = ctx.currentTime
    const notes = [880, 1318.5]
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      gain.gain.setValueAtTime(0.0001, now + i * 0.14)
      gain.gain.exponentialRampToValueAtTime(0.08, now + i * 0.14 + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.14 + 0.28)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now + i * 0.14)
      osc.stop(now + i * 0.14 + 0.3)
    })
    setTimeout(() => void ctx.close().catch(() => {}), 800)
  } catch {
    // Ignore audio autoplay restrictions
  }
}

const summarizeNote = (content: string): string => {
  const cleaned = content
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '[图片]')
    .replace(/^\s*-\s*\[[ xX]\]\s*/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return '（空白便签）'
  return cleaned.length > 100 ? `${cleaned.slice(0, 99)}…` : cleaned
}

const readSeen = (uid: number): string[] => {
  try {
    const raw = JSON.parse(localStorage.getItem(fgStorageKey(uid)) ?? '[]') as unknown
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

const writeSeen = (uid: number, list: string[]) => {
  try {
    localStorage.setItem(fgStorageKey(uid), JSON.stringify(list.slice(-200)))
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export const showLocalNotification = (title: string, body: string, tag: string) => {
  if ('Notification' in window && Notification.permission === 'granted') {
    try {
      const n = new Notification(title, { body, icon: '/icons/pwa-192.png', tag })
      n.onclick = () => {
        window.focus()
        n.close()
      }
      return true
    } catch {
      // Some mobile browsers require ServiceWorkerRegistration.showNotification
    }
  }
  return false
}

export const checkForegroundReminders = (
  uid: number,
  notes: Note[],
  columns: Column[],
  settings: NotificationSettings | null,
) => {
  if (!settings || (!settings.notify_start && !settings.notify_end)) return
  const doneIds = new Set(columns.filter((c) => c.color === 'green').map((c) => c.id))
  const nowMs = Date.now()
  const seenList = readSeen(uid)
  const seen = new Set(seenList)
  let changed = false

  for (const note of notes) {
    if (note.is_archived || doneIds.has(note.status)) continue
    const checks: { kind: 'start' | 'end'; at: string }[] = []
    if (settings.notify_start && note.start_at) checks.push({ kind: 'start', at: note.start_at })
    if (settings.notify_end && note.scheduled_at) checks.push({ kind: 'end', at: note.scheduled_at })

    for (const { kind, at } of checks) {
      const targetMs = parseTime(at).getTime()
      if (Number.isNaN(targetMs)) continue
      const fireAtMs = targetMs - settings.lead_minutes * 60_000
      if (nowMs < fireAtMs || nowMs - fireAtMs > GRACE_MS) continue

      const key = `${note.id}:${kind}:${at}:${settings.lead_minutes}`
      if (seen.has(key)) continue
      seen.add(key)
      seenList.push(key)
      changed = true

      const title = kind === 'start'
        ? (settings.lead_minutes > 0 ? `任务将在 ${settings.lead_minutes} 分钟后开始` : '任务开始提醒')
        : (settings.lead_minutes > 0 ? `任务将在 ${settings.lead_minutes} 分钟后结束` : '任务到期提醒')
      const body = summarizeNote(note.content)
      const tag = `stacknote-${note.id}-${kind}-${at}`

      toast(`${title}：${body}`)
      playReminderChime()
      showLocalNotification(title, body, tag)
    }
  }

  if (changed) writeSeen(uid, seenList)
}

export const checkForegroundRecurringReminders = (
  uid: number,
  reminders: RecurringReminder[],
  onTriggered?: (reminder: RecurringReminder, slotAt: string) => void,
) => {
  if (!reminders.length) return
  const nowMs = Date.now()
  const seenList = readSeen(uid)
  const seen = new Set(seenList)
  let changed = false

  for (const reminder of reminders) {
    if (!reminder.enabled || reminder.channel === 'webhook') continue

    let slotAt: string | null = null
    if (reminder.next_fire_at) {
      const nextMs = parseTime(reminder.next_fire_at).getTime()
      if (!Number.isNaN(nextMs) && nowMs >= nextMs && nowMs - nextMs <= GRACE_MS) {
        slotAt = reminder.next_fire_at
      }
    }
    if (!slotAt && reminder.last_fired_at) {
      const lastMs = parseTime(reminder.last_fired_at).getTime()
      if (!Number.isNaN(lastMs) && nowMs >= lastMs && nowMs - lastMs <= RECURRING_RECENT_MS) {
        slotAt = reminder.last_fired_at
      }
    }
    if (!slotAt) continue

    const key = `rec:${reminder.id}:${slotAt}`
    if (seen.has(key)) continue
    seen.add(key)
    seenList.push(key)
    changed = true

    const title = reminder.icon ? `${reminder.icon} ${reminder.title}` : reminder.title
    const body = reminder.message || '定期提醒时间到啦'
    const tag = `stacknote-recurring-${reminder.id}-${slotAt}`

    playReminderChime()
    showLocalNotification(title, body, tag)
    if (onTriggered) onTriggered(reminder, slotAt)
    else toast(`${title}：${body}`)
  }

  if (changed) writeSeen(uid, seenList)
}
