import Database from 'better-sqlite3'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export type Color = 'auto' | 'yellow' | 'green' | 'blue' | 'pink' | 'purple' | 'teal' | 'orange' | 'red' | 'dark'
export type Priority = 'p0' | 'p1' | 'p2'

export interface Note {
  id: number
  user_id: number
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

export interface NoteInput {
  content?: string
  color?: string
  is_pinned?: boolean
  in_progress?: boolean
  status?: string
  group_id?: string | null
  tag?: string | null
  priority?: Priority | null
  start_at?: string | null
  scheduled_at?: string | null
  is_archived?: boolean
  completed_at?: string | null
}

export interface Column {
  id: string
  name: string
  color: Color
}

export interface Tag {
  id: string
  name: string
  color: Color
}

export interface NoteGroup {
  id: string
  column_id: string
  name: string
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

export interface PushSubscriptionRecord {
  id: number
  user_id: number
  endpoint: string
  p256dh: string
  auth: string
  user_agent: string
  created_at: string
}

export const WEBHOOK_KINDS: readonly WebhookKind[] = ['auto', 'bark', 'serverchan', 'feishu', 'wecom', 'dingtalk', 'generic']
export const LEAD_MINUTES_OPTIONS = [0, 5, 15, 30, 60] as const
export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  notify_start: true,
  notify_end: true,
  lead_minutes: 0,
  webhook_enabled: false,
  webhook_type: 'auto',
  webhook_url: '',
}

export type BackupNote = Omit<Note, 'id' | 'user_id'> & { sort_order: number | null }
export interface UserBackupData {
  notes: BackupNote[]
  columns: Column[]
  tags: Tag[]
  groups: NoteGroup[]
}

export interface User {
  id: number
  username: string
  role: 'admin' | 'user'
  api_token: string
  password_hash: string
  created_at: string
  auth_version: number
}

export const COLORS: readonly Color[] = ['auto', 'yellow', 'green', 'blue', 'pink', 'purple', 'teal', 'orange', 'red', 'dark']
export const PRIORITIES: readonly Priority[] = ['p0', 'p1', 'p2']
export const DEFAULT_TAGS: Tag[] = [
  { id: 'work', name: '工作', color: 'blue' },
  { id: 'life', name: '生活', color: 'pink' },
]
export const DEFAULT_COLUMNS: Column[] = [
  { id: 'todo', name: '工作待办', color: 'yellow' },
  { id: 'life', name: '日常待办', color: 'yellow' },
  { id: 'done', name: '已完成', color: 'green' },
]

type Row = Omit<Note, 'is_pinned' | 'is_archived' | 'in_progress'> & { is_pinned: number; is_archived: number; in_progress: number }

const dbPath = process.env.DB_PATH ?? path.resolve(__dirname, '..', 'data', 'notes.db')
fs.mkdirSync(path.dirname(dbPath), { recursive: true })

const db = new Database(dbPath)
db.pragma('journal_mode = WAL')
db.exec(`
  CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    content TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT 'yellow',
    is_pinned INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'todo',
    tag TEXT,
    priority TEXT,
    start_at DATETIME,
    scheduled_at DATETIME,
    sort_order INTEGER,
    is_archived INTEGER NOT NULL DEFAULT 0,
    completed_at DATETIME,
    in_progress INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    api_token TEXT NOT NULL UNIQUE,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    auth_version INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    user_agent TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON push_subscriptions (user_id);
  CREATE TABLE IF NOT EXISTS notification_logs (
    note_id INTEGER NOT NULL,
    kind TEXT NOT NULL,
    target_at TEXT NOT NULL,
    lead_minutes INTEGER NOT NULL,
    sent_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (note_id, kind, target_at, lead_minutes)
  );
`)

const userColumns = (db.prepare('PRAGMA table_info(users)').all() as { name: string }[]).map((c) => c.name)
if (!userColumns.includes('auth_version')) db.exec('ALTER TABLE users ADD COLUMN auth_version INTEGER NOT NULL DEFAULT 0')

const noteColumns = (db.prepare('PRAGMA table_info(notes)').all() as { name: string }[]).map((c) => c.name)
const legacyColors = !noteColumns.includes('user_id') && !!db.prepare('SELECT 1 FROM notes LIMIT 1').get()
const addColumn = (name: string, def: string) => !noteColumns.includes(name) && db.exec(`ALTER TABLE notes ADD COLUMN ${name} ${def}`)
addColumn('status', "TEXT NOT NULL DEFAULT 'todo'")
addColumn('scheduled_at', 'DATETIME')
addColumn('start_at', 'DATETIME')
addColumn('sort_order', 'INTEGER')
addColumn('is_archived', 'INTEGER NOT NULL DEFAULT 0')
addColumn('tag', 'TEXT')
addColumn('priority', 'TEXT')
addColumn('completed_at', 'DATETIME')
addColumn('in_progress', 'INTEGER NOT NULL DEFAULT 0')
addColumn('user_id', 'INTEGER')
addColumn('group_id', 'TEXT')
db.exec('CREATE INDEX IF NOT EXISTS notes_user_archive_order_idx ON notes (user_id, is_archived, is_pinned, sort_order)')
db.exec('CREATE INDEX IF NOT EXISTS notes_user_status_idx ON notes (user_id, status)')
if (!db.prepare('SELECT 1 FROM meta WHERE key = ?').get('migration:note-color-auto')) {
  db.transaction(() => {
    if (legacyColors) db.prepare("UPDATE notes SET color = 'auto' WHERE color = 'yellow'").run()
    db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('migration:note-color-auto', '1')
  })()
}
db.prepare("UPDATE notes SET status = 'todo' WHERE status IS NULL").run()

const toNote = (row: Row): Note => ({
  ...row,
  priority: row.priority && (PRIORITIES as readonly string[]).includes(row.priority) ? row.priority : null,
  is_pinned: !!row.is_pinned,
  is_archived: !!row.is_archived,
  in_progress: !!row.in_progress,
})
export const getNote = (uid: number, id: number) => {
  const row = db.prepare('SELECT * FROM notes WHERE id = ? AND user_id = ?').get(id, uid) as Row | undefined
  return row ? toNote(row) : undefined
}

export const listNotes = (uid: number, archived = false): Note[] => {
  const doneIds = getColumns(uid).filter((column) => column.color === 'green').map((column) => column.id)
  const doneStatus = doneIds.length ? `status IN (${doneIds.map(() => '?').join(',')})` : '0'
  const params = Array.from({ length: 6 }, () => doneIds).flat()
  return (
    db
      .prepare(`SELECT * FROM notes WHERE user_id = ? AND is_archived = ? ORDER BY CASE WHEN ${doneStatus} THEN 0 ELSE 1 END, CASE WHEN ${doneStatus} THEN julianday(completed_at) END DESC, CASE WHEN NOT (${doneStatus}) THEN is_pinned END DESC, CASE WHEN NOT (${doneStatus}) THEN sort_order IS NOT NULL END, CASE WHEN NOT (${doneStatus}) THEN sort_order END ASC, CASE WHEN NOT (${doneStatus}) THEN updated_at END DESC, id DESC`)
      .all(uid, archived ? 1 : 0, ...params) as Row[]
  ).map(toNote)
}

export const archiveColumn = (uid: number, status: string) =>
  db.prepare('UPDATE notes SET is_archived = 1, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND status = ?').run(uid, status).changes

export const setNoteOrder = (uid: number, ids: number[]) => {
  const update = db.prepare('UPDATE notes SET sort_order = ? WHERE id = ? AND user_id = ?')
  db.transaction(() => ids.forEach((id, index) => update.run(index, id, uid)))()
}

export const ownsNotes = (uid: number, ids: number[]) =>
  ids.length === 0 || (db.prepare(`SELECT COUNT(*) AS n FROM notes WHERE user_id = ? AND id IN (${ids.map(() => '?').join(',')})`).get(uid, ...ids) as { n: number }).n === ids.length

export const createNote = (uid: number, input: NoteInput): Note => {
  const done = !!input.status && getColumns(uid).find((c) => c.id === input.status)?.color === 'green'
  const status = input.status ?? 'todo'
  const group = getGroups(uid).find((g) => g.id === input.group_id && g.column_id === status)
  const info = db
    .prepare('INSERT INTO notes (user_id, content, color, status, tag, priority, start_at, scheduled_at, completed_at, group_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(
      uid,
      input.content ?? '',
      input.color ?? 'auto',
      status,
      input.tag ?? null,
      input.priority ?? null,
      input.start_at ?? null,
      input.scheduled_at ?? null,
      done ? new Date().toISOString() : null,
      group?.id ?? null,
    )
  return getNote(uid, Number(info.lastInsertRowid))!
}

export const updateNote = (uid: number, id: number, patch: NoteInput): Note | undefined => {
  const current = getNote(uid, id)
  if (!current) return undefined
  const sets: string[] = ['updated_at = CURRENT_TIMESTAMP']
  const values: (string | number | null)[] = []
  const statusChanged = patch.status !== undefined && patch.status !== current.status
  const done = getColumns(uid).find((c) => c.id === (patch.status ?? current.status))?.color === 'green'
  for (const key of ['content', 'color', 'status', 'priority', 'start_at', 'scheduled_at'] as const) {
    if (patch[key] !== undefined) {
      sets.push(`${key} = ?`)
      values.push(patch[key])
    }
  }
  if (patch.tag !== undefined) {
    sets.push('tag = ?')
    values.push(patch.tag)
  }
  if (statusChanged || patch.group_id !== undefined) {
    const group = getGroups(uid).find((g) => g.id === patch.group_id && g.column_id === (patch.status ?? current.status))
    sets.push('group_id = ?')
    values.push(group?.id ?? null)
  }
  if (statusChanged || patch.completed_at !== undefined) {
    sets.push('completed_at = ?')
    values.push(done ? patch.completed_at !== undefined ? patch.completed_at : new Date().toISOString() : null)
  }
  for (const key of ['is_pinned', 'is_archived', 'in_progress'] as const) {
    if (patch[key] !== undefined) {
      sets.push(`${key} = ?`)
      values.push(patch[key] ? 1 : 0)
    }
  }
  if (statusChanged && done) sets.push('is_pinned = 0, in_progress = 0')
  values.push(id, uid)
  db.prepare(`UPDATE notes SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`).run(...values)
  return getNote(uid, id)
}

export const deleteNote = (uid: number, id: number) => db.transaction(() => {
  const deleted = db.prepare('DELETE FROM notes WHERE id = ? AND user_id = ?').run(id, uid).changes > 0
  if (deleted) db.prepare('DELETE FROM notification_logs WHERE note_id = ?').run(id)
  return deleted
})()

export const deleteNotes = (uid: number, ids: number[]) => db.transaction(() => {
  if (!ids.length) return 0
  const marks = ids.map(() => '?').join(',')
  const owned = (db.prepare(`SELECT id FROM notes WHERE user_id = ? AND id IN (${marks})`).all(uid, ...ids) as { id: number }[]).map((row) => row.id)
  if (!owned.length) return 0
  const ownedMarks = owned.map(() => '?').join(',')
  db.prepare(`DELETE FROM notification_logs WHERE note_id IN (${ownedMarks})`).run(...owned)
  return db.prepare(`DELETE FROM notes WHERE user_id = ? AND id IN (${ownedMarks})`).run(uid, ...owned).changes
})()

export const getNotificationSettings = (uid: number): NotificationSettings => {
  const raw = parseMeta<unknown>(`notify_settings:${uid}`, DEFAULT_NOTIFICATION_SETTINGS)
  if (!isRecord(raw)) return { ...DEFAULT_NOTIFICATION_SETTINGS }
  const lead = typeof raw.lead_minutes === 'number' && (LEAD_MINUTES_OPTIONS as readonly number[]).includes(raw.lead_minutes)
    ? raw.lead_minutes
    : DEFAULT_NOTIFICATION_SETTINGS.lead_minutes
  const webhookType = typeof raw.webhook_type === 'string' && (WEBHOOK_KINDS as readonly string[]).includes(raw.webhook_type)
    ? (raw.webhook_type as WebhookKind)
    : DEFAULT_NOTIFICATION_SETTINGS.webhook_type
  return {
    notify_start: typeof raw.notify_start === 'boolean' ? raw.notify_start : DEFAULT_NOTIFICATION_SETTINGS.notify_start,
    notify_end: typeof raw.notify_end === 'boolean' ? raw.notify_end : DEFAULT_NOTIFICATION_SETTINGS.notify_end,
    lead_minutes: lead,
    webhook_enabled: typeof raw.webhook_enabled === 'boolean' ? raw.webhook_enabled : DEFAULT_NOTIFICATION_SETTINGS.webhook_enabled,
    webhook_type: webhookType,
    webhook_url: typeof raw.webhook_url === 'string' ? raw.webhook_url : '',
  }
}

export const saveNotificationSettings = (uid: number, settings: NotificationSettings) =>
  writeMeta(`notify_settings:${uid}`, JSON.stringify(settings))

export const listPushSubscriptions = (uid: number): PushSubscriptionRecord[] =>
  db.prepare('SELECT id, user_id, endpoint, p256dh, auth, user_agent, created_at FROM push_subscriptions WHERE user_id = ? ORDER BY id DESC')
    .all(uid) as PushSubscriptionRecord[]

export const upsertPushSubscription = (uid: number, sub: { endpoint: string; p256dh: string; auth: string; user_agent?: string }) => {
  db.prepare(`
    INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET
      user_id = excluded.user_id,
      p256dh = excluded.p256dh,
      auth = excluded.auth,
      user_agent = excluded.user_agent
  `).run(uid, sub.endpoint, sub.p256dh, sub.auth, (sub.user_agent ?? '').slice(0, 200))
}

export const deletePushSubscription = (uid: number, endpoint: string) =>
  db.prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?').run(uid, endpoint).changes > 0

export const deletePushSubscriptionByEndpoint = (endpoint: string) =>
  db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint).changes > 0

export const listScheduledActiveNotes = (): Note[] =>
  (db.prepare('SELECT * FROM notes WHERE user_id IS NOT NULL AND is_archived = 0 AND (start_at IS NOT NULL OR scheduled_at IS NOT NULL)').all() as Row[]).map(toNote)

export const claimNotificationLog = (noteId: number, kind: 'start' | 'end', targetAt: string, leadMinutes: number) =>
  db.prepare('INSERT OR IGNORE INTO notification_logs (note_id, kind, target_at, lead_minutes) VALUES (?, ?, ?, ?)')
    .run(noteId, kind, targetAt, leadMinutes).changes > 0

const getMeta = db.prepare('SELECT value FROM meta WHERE key = ?')
const setMeta = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
export const readMeta = (key: string) => (getMeta.get(key) as { value: string } | undefined)?.value
export const writeMeta = (key: string, value: string) => setMeta.run(key, value)

const parseMeta = <T>(key: string, fallback: T): T => {
  const raw = readMeta(key)
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const validColor = (value: unknown): value is Color => typeof value === 'string' && (COLORS as readonly string[]).includes(value)

export const getColumns = (uid: number): Column[] => {
  const raw = parseMeta<unknown>(`columns:${uid}`, DEFAULT_COLUMNS)
  if (!Array.isArray(raw)) return DEFAULT_COLUMNS.map((column) => ({ ...column }))
  const columns = raw.filter((item) => isRecord(item) && typeof item.id === 'string' && typeof item.name === 'string' && item.name.trim())
    .map((item) => {
      const column = item as unknown as Column
      return { ...column, color: validColor(column.color) ? column.color : /完成|done/i.test(column.name) ? 'green' : 'yellow' }
    })
  return columns.length ? columns : DEFAULT_COLUMNS.map((column) => ({ ...column }))
}

export const saveColumns = (uid: number, cols: Column[]) => writeMeta(`columns:${uid}`, JSON.stringify(cols))
export const getTags = (uid: number): Tag[] => {
  const raw = parseMeta<unknown>(`tags:${uid}`, DEFAULT_TAGS)
  if (!Array.isArray(raw)) return DEFAULT_TAGS.map((tag) => ({ ...tag }))
  const tags = raw.filter((item) => isRecord(item) && typeof item.id === 'string' && typeof item.name === 'string' && item.name.trim())
    .map((item) => {
      const tag = item as unknown as Tag
      return { ...tag, color: validColor(tag.color) && tag.color !== 'auto' ? tag.color : 'yellow' }
    })
  return tags.length || raw.length === 0 ? tags : DEFAULT_TAGS.map((tag) => ({ ...tag }))
}
export const saveTags = (uid: number, tags: Tag[]) => writeMeta(`tags:${uid}`, JSON.stringify(tags))

export const getGroups = (uid: number): NoteGroup[] => {
  const raw = parseMeta<unknown>(`groups:${uid}`, [])
  if (!Array.isArray(raw)) return []
  const columns = getColumns(uid)
  return raw.filter((item): item is unknown & NoteGroup => isRecord(item) && typeof item.id === 'string' &&
    typeof item.name === 'string' && !!item.name.trim() && typeof item.column_id === 'string' &&
    columns.some((column) => column.id === item.column_id))
    .map(({ id, column_id, name }) => ({ id, column_id, name }))
}
export const saveGroups = (uid: number, groups: NoteGroup[]) => writeMeta(`groups:${uid}`, JSON.stringify(groups))
export const removeGroup = (uid: number, id: string) => db.transaction(() => {
  saveGroups(uid, getGroups(uid).filter((group) => group.id !== id))
  db.prepare('UPDATE notes SET group_id = NULL WHERE user_id = ? AND group_id = ?').run(uid, id)
})()

export const exportUserData = (uid: number): UserBackupData => {
  const rows = db.prepare(`
    SELECT content, color, is_pinned, status, group_id, tag, priority, start_at, scheduled_at, sort_order,
      is_archived, completed_at, in_progress, created_at, updated_at
    FROM notes WHERE user_id = ? ORDER BY is_archived, sort_order IS NULL, sort_order, id
  `).all(uid) as (Omit<BackupNote, 'is_pinned' | 'is_archived' | 'in_progress'> & {
    is_pinned: number
    is_archived: number
    in_progress: number
  })[]
  return {
    notes: rows.map((row) => ({
      ...row,
      priority: row.priority && (PRIORITIES as readonly string[]).includes(row.priority) ? row.priority : null,
      is_pinned: !!row.is_pinned,
      is_archived: !!row.is_archived,
      in_progress: !!row.in_progress,
      sort_order: row.sort_order ?? null,
    })),
    columns: getColumns(uid),
    tags: getTags(uid),
    groups: getGroups(uid),
  }
}

export const restoreUserData = (uid: number, data: UserBackupData) => db.transaction(() => {
  db.prepare('DELETE FROM notes WHERE user_id = ?').run(uid)
  saveColumns(uid, data.columns)
  saveTags(uid, data.tags)
  saveGroups(uid, data.groups)
  const insert = db.prepare(`
    INSERT INTO notes (
      user_id, content, color, is_pinned, status, tag, priority, start_at, scheduled_at, sort_order,
      is_archived, completed_at, in_progress, created_at, updated_at, group_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  for (const note of data.notes) {
    insert.run(
      uid,
      note.content,
      note.color,
      note.is_pinned ? 1 : 0,
      note.status,
      note.tag,
      note.priority ?? null,
      note.start_at,
      note.scheduled_at,
      note.sort_order,
      note.is_archived ? 1 : 0,
      note.completed_at,
      note.in_progress ? 1 : 0,
      note.created_at,
      note.updated_at,
      note.group_id,
    )
  }
})()

export const clearTag = (uid: number, id: string) => db.prepare('UPDATE notes SET tag = NULL WHERE user_id = ? AND tag = ?').run(uid, id)

export const syncColumnCompletion = (uid: number, status: string, done: boolean) =>
  db.prepare('UPDATE notes SET completed_at = ?, is_pinned = CASE WHEN ? THEN 0 ELSE is_pinned END, in_progress = CASE WHEN ? THEN 0 ELSE in_progress END WHERE user_id = ? AND status = ?')
    .run(done ? new Date().toISOString() : null, done ? 1 : 0, done ? 1 : 0, uid, status)

export const removeColumn = (uid: number, id: string) => {
  const cols = getColumns(uid)
  const target = cols.find((c) => c.id === id)
  if (!target || cols.length <= 1) return false
  const next = cols.filter((c) => c.id !== id)
  const fallback = next[0]
  const groups = getGroups(uid)
  db.transaction(() => {
    db.prepare('UPDATE notes SET status = ?, completed_at = ?, is_pinned = CASE WHEN ? THEN 0 ELSE is_pinned END, in_progress = CASE WHEN ? THEN 0 ELSE in_progress END WHERE user_id = ? AND status = ?')
      .run(fallback.id, fallback.color === 'green' ? new Date().toISOString() : null, fallback.color === 'green' ? 1 : 0, fallback.color === 'green' ? 1 : 0, uid, id)
    saveColumns(uid, next)
    saveGroups(uid, groups.map((group) => group.column_id === id ? { ...group, column_id: fallback.id } : group))
  })()
  return true
}

export const hasUploadReference = (uid: number, name: string) =>
  !!db.prepare('SELECT 1 FROM notes WHERE user_id = ? AND instr(content, ?) > 0 LIMIT 1').get(uid, `/uploads/${name}`)

export const userCount = () => (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n
export const findUser = (username: string) => db.prepare('SELECT * FROM users WHERE username = ?').get(username) as User | undefined
export const findUserByToken = (token: string) => db.prepare('SELECT * FROM users WHERE api_token = ?').get(token) as User | undefined
export const getUser = (id: number) => db.prepare('SELECT * FROM users WHERE id = ?').get(id) as User | undefined
export const ownsLegacyUploads = (uid: number) => getUser(uid)?.role === 'admin'
export const listUsers = () => db.prepare('SELECT id, username, role, created_at FROM users ORDER BY id').all() as Omit<User, 'password_hash' | 'api_token'>[]
export const deleteUser = (id: number) => db.transaction(() => {
  db.prepare('DELETE FROM notification_logs WHERE note_id IN (SELECT id FROM notes WHERE user_id = ?)').run(id)
  db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').run(id)
  db.prepare('DELETE FROM notes WHERE user_id = ?').run(id)
  for (const key of [`columns:${id}`, `tags:${id}`, `groups:${id}`, `notify_settings:${id}`]) db.prepare('DELETE FROM meta WHERE key = ?').run(key)
  db.prepare('DELETE FROM users WHERE id = ?').run(id)
})()

export const createUser = (username: string, passwordHash: string): User => {
  return db.transaction(() => {
    const first = userCount() === 0
    const token = randomToken()
    const info = db
      .prepare('INSERT INTO users (username, password_hash, role, api_token) VALUES (?, ?, ?, ?)')
      .run(username, passwordHash, first ? 'admin' : 'user', token)
    const id = Number(info.lastInsertRowid)
    if (first) claimLegacy(id)
    return getUser(id)!
  })()
}

const claimLegacy = (uid: number) => {
  db.prepare('UPDATE notes SET user_id = ? WHERE user_id IS NULL').run(uid)
  for (const key of ['columns', 'tags']) {
    const raw = readMeta(key)
    if (raw) writeMeta(`${key}:${uid}`, raw)
  }
}

export const setPassword = (uid: number, passwordHash: string) =>
  db.prepare('UPDATE users SET password_hash = ?, auth_version = auth_version + 1 WHERE id = ?').run(passwordHash, uid)

export const rotateToken = (uid: number) => {
  const token = randomToken()
  db.prepare('UPDATE users SET api_token = ? WHERE id = ?').run(token, uid)
  return token
}

export const randomToken = () => crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '')

for (const { user_id: uid } of db.prepare('SELECT DISTINCT user_id FROM notes WHERE user_id IS NOT NULL').all() as { user_id: number }[]) {
  const cols = getColumns(uid)
  const doneIds = cols.filter((c) => c.color === 'green').map((c) => c.id)
  if (doneIds.length) {
    const marks = doneIds.map(() => '?').join(',')
    db.prepare(`UPDATE notes SET completed_at = COALESCE(updated_at, created_at) WHERE user_id = ? AND completed_at IS NULL AND status IN (${marks})`).run(uid, ...doneIds)
  }
}
