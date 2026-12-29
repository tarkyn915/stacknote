import type { Column, Note, NoteGroup, NotePatch, NotificationSettings, NotificationSettingsResponse, NotificationTestResult, RecurringReminder, RecurringReminderInput, Tag, User } from '../types'

const STORAGE_KEY = 'token'
const pendingWrites = new Set<Promise<unknown>>()
let writeVersion = 0

const trackWrite = <T>(promise: Promise<T>): Promise<T> => {
  writeVersion += 1
  pendingWrites.add(promise)
  void promise.then(
    () => pendingWrites.delete(promise),
    () => pendingWrites.delete(promise),
  )
  return promise
}

const waitForWrites = async () => {
  let failed = false
  while (pendingWrites.size) {
    const results = await Promise.allSettled([...pendingWrites])
    if (results.some((result) => result.status === 'rejected')) failed = true
  }
  if (failed) throw new Error('有更改未能保存，请检查网络后重试备份操作')
}

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export const getKey = () => localStorage.getItem(STORAGE_KEY)

export const setKey = (key: string | null) =>
  key ? localStorage.setItem(STORAGE_KEY, key) : localStorage.removeItem(STORAGE_KEY)

const responseError = async (res: Response) => {
  const err = await res.json().catch(() => null)
  return new ApiError(res.status, err?.error ?? res.statusText)
}

function request<T>(path: string, method = 'GET', body?: unknown, keepalive = false, signal?: AbortSignal): Promise<T> {
  const operation = (async () => {
    const res = await fetch(path, {
      method,
      keepalive,
      signal,
      cache: method === 'GET' ? 'no-store' : undefined,
      headers: {
        Authorization: `Bearer ${getKey() ?? ''}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (!res.ok) throw await responseError(res)
    return res.status === 204 ? (undefined as T) : ((await res.json()) as T)
  })()
  return method === 'GET' ? operation : trackWrite(operation)
}

const auth = async (path: string, body: { username: string; password: string }) => {
  const res = await fetch(`/api/auth/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(res.status, data?.error ?? '请求失败')
  return data as { token: string; user: User }
}

export const api = {
  waitForWrites,
  hasPendingWrites: () => pendingWrites.size > 0,
  writeVersion: () => writeVersion,
  exportData: () => request<Record<string, unknown>>('/api/data/export'),
  importData: (backup: unknown) => trackWrite((async () => {
    const res = await fetch('/api/data/import', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${getKey() ?? ''}`,
        'Content-Type': 'application/octet-stream',
      },
      body: new Blob([JSON.stringify(backup)], { type: 'application/octet-stream' }),
    })
    if (!res.ok) throw await responseError(res)
    return (await res.json()) as { ok: true; notes: number; images: number }
  })()),
  config: async () => {
    const res = await fetch('/api/config')
    return res.ok ? ((await res.json()) as { allowRegister: boolean }) : { allowRegister: true }
  },
  login: (body: { username: string; password: string }) => auth('login', body),
  register: (body: { username: string; password: string }) => auth('register', body),
  me: () => request<User>('/api/me'),
  changePassword: (currentPassword: string, password: string) => request<{ ok: true }>('/api/me/password', 'POST', { currentPassword, password }),
  token: () => request<{ api_token: string }>('/api/me/token'),
  rotateToken: () => request<{ api_token: string }>('/api/me/token', 'POST', {}),
  notificationSettings: () => request<NotificationSettingsResponse>('/api/notifications/settings'),
  saveNotificationSettings: (body: Partial<NotificationSettings>) =>
    request<{ settings: NotificationSettings }>('/api/notifications/settings', 'PUT', body),
  subscribePush: (sub: { endpoint: string; keys: { p256dh: string; auth: string } }) =>
    request<{ ok: true; subscriptionCount: number }>('/api/notifications/subscribe', 'POST', sub),
  unsubscribePush: (endpoint: string) =>
    request<{ ok: true; subscriptionCount: number }>('/api/notifications/unsubscribe', 'POST', { endpoint }),
  testNotification: (channel: 'all' | 'push' | 'webhook' = 'all') =>
    request<NotificationTestResult>('/api/notifications/test', 'POST', { channel }),
  reminders: async (signal?: AbortSignal) => {
    try { return await request<RecurringReminder[]>('/api/reminders', 'GET', undefined, false, signal) }
    catch (error) {
      if (error instanceof ApiError && error.status === 404) return []
      throw error
    }
  },
  addReminder: (body: RecurringReminderInput) => request<RecurringReminder>('/api/reminders', 'POST', body),
  updateReminder: (id: number, patch: Partial<RecurringReminderInput>) =>
    request<RecurringReminder>(`/api/reminders/${id}`, 'PATCH', patch),
  removeReminder: (id: number) => request<void>(`/api/reminders/${id}`, 'DELETE'),
  snoozeReminder: (id: number, minutes = 10) =>
    request<RecurringReminder>(`/api/reminders/${id}/snooze`, 'POST', { minutes }),
  pauseTodayReminder: (id: number, paused = true) =>
    request<RecurringReminder>(`/api/reminders/${id}/pause-today`, 'POST', { paused }),
  testReminder: (id: number) => request<NotificationTestResult>(`/api/reminders/${id}/test`, 'POST', {}),
  users: () => request<{ id: number; username: string; role: string; created_at: string }[]>('/api/users'),
  addUser: (body: { username: string; password: string }) => request<{ id: number; username: string; role: string; created_at: string }>('/api/users', 'POST', body),
  deleteUser: (id: number) => request<void>(`/api/users/${id}`, 'DELETE'),
  setUserPassword: (id: number, password: string) => request<{ ok: true }>(`/api/users/${id}/password`, 'POST', { password }),
  adminConfig: () => request<{ allowRegister: boolean }>('/api/admin/config'),
  setRegisterOpen: (allowRegister: boolean) => request<{ allowRegister: boolean }>('/api/admin/config', 'PUT', { allowRegister }),
  logout: () => request<void>('/api/auth/logout', 'POST', {}),
  upload: (file: Blob) => trackWrite((async () => {
    const res = await fetch('/api/upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${getKey() ?? ''}`, 'Content-Type': file.type },
      body: file,
    })
    if (!res.ok) {
      const err = await res.json().catch(() => null)
      throw new ApiError(res.status, err?.error ?? res.statusText)
    }
    return (await res.json()) as { url: string }
  })()),

  list: (archived = false, signal?: AbortSignal) => request<Note[]>(`/api/notes${archived ? '?archived=1' : ''}`, 'GET', undefined, false, signal),
  create: (body: NotePatch = {}) => request<Note>('/api/notes', 'POST', body),
  update: (id: number, patch: NotePatch, keepalive = false) =>
    request<Note>(`/api/notes/${id}`, 'PATCH', patch, keepalive),
  remove: (id: number, keepalive = false) => request<void>(`/api/notes/${id}`, 'DELETE', undefined, keepalive),
  batchDelete: (ids: number[]) => request<{ deleted: number }>('/api/notes/batch-delete', 'POST', { ids }),
  reorderNotes: (ids: number[]) => request<void>('/api/notes/order', 'PUT', { ids }),
  groups: async (signal?: AbortSignal) => {
    try { return await request<NoteGroup[]>('/api/groups', 'GET', undefined, false, signal) }
    catch (error) {
      if (error instanceof ApiError && error.status === 404) return []
      throw error
    }
  },
  addGroup: async (column_id: string, name: string) => {
    try { return await request<NoteGroup>('/api/groups', 'POST', { column_id, name }) }
    catch (error) {
      if (error instanceof ApiError && error.status === 404) throw new Error('请先重启本机服务，再使用新建分组')
      throw error
    }
  },
  renameGroup: (id: string, name: string) => request<NoteGroup>(`/api/groups/${id}`, 'PATCH', { name }),
  removeGroup: (id: string) => request<void>(`/api/groups/${id}`, 'DELETE'),
  columns: (signal?: AbortSignal) => request<Column[]>('/api/columns', 'GET', undefined, false, signal),
  addColumn: (name: string) => request<Column>('/api/columns', 'POST', { name }),
  removeColumn: (id: string) => request<void>(`/api/columns/${id}`, 'DELETE'),
  archiveColumn: (id: string) => request<{ count: number }>(`/api/columns/${id}/archive`, 'POST'),
  updateColumn: (id: string, patch: Partial<Pick<Column, 'name' | 'color'>>) =>
    request<Column>(`/api/columns/${id}`, 'PATCH', patch),
  reorderColumns: (ids: string[]) => request<Column[]>('/api/columns', 'PUT', { ids }),
  tags: (signal?: AbortSignal) => request<Tag[]>('/api/tags', 'GET', undefined, false, signal),
  addTag: (body: { name: string; color: string }) => request<Tag>('/api/tags', 'POST', body),
  updateTag: (id: string, patch: Partial<Pick<Tag, 'name' | 'color'>>) => request<Tag>(`/api/tags/${id}`, 'PATCH', patch),
  removeTag: (id: string) => request<void>(`/api/tags/${id}`, 'DELETE'),
}
