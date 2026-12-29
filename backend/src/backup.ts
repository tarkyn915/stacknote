import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  COLORS,
  PRIORITIES,
  RECURRING_CHANNELS,
  RECURRING_MODES,
  exportUserData,
  ownsLegacyUploads,
  restoreUserData,
  type BackupNote,
  type BackupReminder,
  type Color,
  type Column,
  type NoteGroup,
  type Priority,
  type RecurringChannel,
  type RecurringMode,
  type Tag,
} from './db'
import { normalizeFixedTimes, normalizeTimezone, normalizeWeekdays, parseHHMM } from './recurring'

const FORMAT = 'sticky-notes-backup'
const VERSION = 1
const MAX_NOTES = 100_000
const MAX_COLUMNS = 200
const MAX_TAGS = 1_000
const MAX_IMAGES = 10_000
const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const MAX_TOTAL_IMAGE_BYTES = 70 * 1024 * 1024
const MAX_BACKUP_BYTES = 100 * 1024 * 1024
const IMAGE_REFERENCE = /(^|[\s("'`<>\]])((?:\/api\/uploads\/(\d+)\/|\/uploads\/)([a-z\d_-]+\.(?:png|jpg|gif|webp)))(?=$|[\s)"'`<>\]?#])/gi
const IMAGE_SOURCE = /^(?:\/api\/uploads\/(\d+)\/|\/uploads\/)([a-z\d_-]+\.(?:png|jpg|gif|webp))$/i

export interface BackupImage {
  source: string
  data: string
}

export interface UserBackup {
  format: typeof FORMAT
  version: typeof VERSION
  exportedAt: string
  notes: BackupNote[]
  columns: Column[]
  tags: Tag[]
  groups: NoteGroup[]
  reminders?: BackupReminder[]
  images: BackupImage[]
}

export class BackupError extends Error {}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const isColor = (value: unknown): value is Color =>
  typeof value === 'string' && (COLORS as readonly string[]).includes(value)
const isDate = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 64 && !Number.isNaN(Date.parse(value))
const imageReferences = (content: string) => [...content.matchAll(new RegExp(IMAGE_REFERENCE.source, 'gi'))].map((match) => ({
  source: match[2],
  uid: match[3],
  filename: match[4],
}))

const validImage = (buffer: Buffer, ext: string) => {
  if (ext === 'png') return buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  if (ext === 'jpg') return buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255
  if (ext === 'gif') return /^GIF8[79]a$/.test(buffer.subarray(0, 6).toString('ascii'))
  return ext === 'webp' && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP'
}

export const createUserBackup = (uid: number, uploadDir: string): UserBackup => {
  const data = exportUserData(uid)
  const columnIds = new Set(data.columns.map((column) => column.id))
  const tagIds = new Set(data.tags.map((tag) => tag.id))
  for (const note of data.notes) {
    // Orphaned legacy references use the same fallback as the board UI.
    if (!columnIds.has(note.status)) note.status = data.columns[0].id
    if (note.tag !== null && !tagIds.has(note.tag)) note.tag = null
    if (!data.groups.some((group) => group.id === note.group_id && group.column_id === note.status)) note.group_id = null
  }
  const images = new Map<string, string>()
  let totalImageBytes = 0
  for (const note of data.notes) {
    for (const match of imageReferences(note.content)) {
      const source = match.source
      if (images.has(source)) continue
      const referencedUid = match.uid ? Number(match.uid) : uid
      if (referencedUid !== uid) throw new BackupError('有便签引用了其他账号的图片，无法完整导出')
      if (!match.uid && !ownsLegacyUploads(uid)) throw new BackupError('有便签引用了无权访问的历史图片，无法完整导出')
      const filename = match.filename
      const file = path.join(uploadDir, match.uid ? String(uid) : '', filename)
      if (!fs.existsSync(file)) throw new BackupError(`找不到便签图片：${filename}`)
      if (fs.statSync(file).size > MAX_IMAGE_BYTES) throw new BackupError(`便签图片超过 10MB：${filename}`)
      const buffer = fs.readFileSync(file)
      const ext = path.extname(filename).slice(1).toLowerCase()
      if (buffer.length > MAX_IMAGE_BYTES || !validImage(buffer, ext)) {
        throw new BackupError(`便签图片无法读取：${filename}`)
      }
      totalImageBytes += buffer.length
      if (totalImageBytes > MAX_TOTAL_IMAGE_BYTES) throw new BackupError('图片备份总量超过 70MB')
      images.set(source, buffer.toString('base64'))
    }
  }

  const backup = validateUserBackup({
    format: FORMAT,
    version: VERSION,
    exportedAt: new Date().toISOString(),
    ...data,
    images: [...images].map(([source, base64]) => ({ source, data: base64 })),
  })
  if (Buffer.byteLength(JSON.stringify(backup)) > MAX_BACKUP_BYTES - 1024) {
    throw new BackupError('备份文件超过 100MB，暂时无法导出')
  }
  return backup
}

export const validateUserBackup = (value: unknown): UserBackup => {
  if (!isRecord(value) || value.format !== FORMAT || value.version !== VERSION) {
    throw new BackupError('备份文件格式不受支持')
  }
  if (!isDate(value.exportedAt)) throw new BackupError('备份文件缺少有效的导出时间')
  if (!Array.isArray(value.columns) || value.columns.length < 1 || value.columns.length > MAX_COLUMNS) {
    throw new BackupError('备份文件中的列数据无效')
  }
  if (!Array.isArray(value.tags) || value.tags.length > MAX_TAGS) throw new BackupError('备份文件中的标签数据无效')
  if (!Array.isArray(value.notes) || value.notes.length > MAX_NOTES) throw new BackupError('备份文件中的便签数据无效')
  if (!Array.isArray(value.images) || value.images.length > MAX_IMAGES) throw new BackupError('备份文件中的图片数据无效')

  const columnIds = new Set<string>()
  const columns = value.columns.map((item): Column => {
    if (!isRecord(item) || typeof item.id !== 'string' || !/^[\w-]{1,128}$/.test(item.id) || columnIds.has(item.id) ||
      typeof item.name !== 'string' || !item.name.trim() || item.name.trim().length > 20 || !isColor(item.color)) {
      throw new BackupError('备份文件中的列数据无效')
    }
    columnIds.add(item.id)
    return { id: item.id, name: item.name.trim(), color: item.color }
  })

  const tagIds = new Set<string>()
  const tags = value.tags.map((item): Tag => {
    if (!isRecord(item) || typeof item.id !== 'string' || !/^[\w-]{1,128}$/.test(item.id) || tagIds.has(item.id) ||
      typeof item.name !== 'string' || !item.name.trim() || item.name.trim().length > 20 || !isColor(item.color) || item.color === 'auto') {
      throw new BackupError('备份文件中的标签数据无效')
    }
    tagIds.add(item.id)
    return { id: item.id, name: item.name.trim(), color: item.color }
  })

  if (value.groups !== undefined && (!Array.isArray(value.groups) || value.groups.length > 1000)) throw new BackupError('备份文件中的分组数据无效')
  const groupIds = new Set<string>()
  const groups = ((value.groups ?? []) as unknown[]).map((item): NoteGroup => {
    if (!isRecord(item) || typeof item.id !== 'string' || !/^[\w-]{1,128}$/.test(item.id) || groupIds.has(item.id) ||
      typeof item.column_id !== 'string' || !columnIds.has(item.column_id) ||
      typeof item.name !== 'string' || !item.name.trim() || item.name.trim().length > 20) {
      throw new BackupError('备份文件中的分组数据无效')
    }
    groupIds.add(item.id)
    return { id: item.id, column_id: item.column_id, name: item.name.trim() }
  })

  const notes = value.notes.map((item): BackupNote => {
    if (!isRecord(item) || typeof item.content !== 'string' || item.content.length > 1024 * 1024 ||
      !isColor(item.color) || typeof item.is_pinned !== 'boolean' || typeof item.is_archived !== 'boolean' ||
      typeof item.in_progress !== 'boolean' || typeof item.status !== 'string' || !columnIds.has(item.status) ||
      !(item.tag === null || (typeof item.tag === 'string' && tagIds.has(item.tag))) ||
      !(item.priority === undefined || item.priority === null || (typeof item.priority === 'string' && (PRIORITIES as readonly string[]).includes(item.priority))) ||
      !(item.group_id === undefined || item.group_id === null || groups.some((group) => group.id === item.group_id && group.column_id === item.status)) ||
      !(item.start_at === null || isDate(item.start_at)) || !(item.scheduled_at === null || isDate(item.scheduled_at)) ||
      !(item.completed_at === null || isDate(item.completed_at)) || !isDate(item.created_at) || !isDate(item.updated_at) ||
      !(item.sort_order === null || (Number.isSafeInteger(item.sort_order) && Number(item.sort_order) >= 0))) {
      throw new BackupError('备份文件中的便签数据无效，或便签引用了不存在的列/标签')
    }
    return {
      content: item.content,
      color: item.color,
      is_pinned: item.is_pinned,
      status: item.status,
      group_id: typeof item.group_id === 'string' ? item.group_id : null,
      tag: item.tag,
      priority: typeof item.priority === 'string' ? (item.priority as Priority) : null,
      start_at: item.start_at,
      scheduled_at: item.scheduled_at,
      sort_order: item.sort_order as number | null,
      is_archived: item.is_archived,
      completed_at: item.completed_at,
      in_progress: item.in_progress,
      created_at: item.created_at,
      updated_at: item.updated_at,
    }
  })

  const imageSources = new Set<string>()
  let totalImageBytes = 0
  const images = value.images.map((item): BackupImage => {
    if (!isRecord(item) || typeof item.source !== 'string' || typeof item.data !== 'string') {
      throw new BackupError('备份文件中的图片数据无效')
    }
    const match = IMAGE_SOURCE.exec(item.source)
    if (!match || imageSources.has(item.source)) throw new BackupError('备份文件中的图片路径无效')
    if (match[1] && (!Number.isSafeInteger(Number(match[1])) || Number(match[1]) < 1)) throw new BackupError('备份文件中的图片路径无效')
    const buffer = Buffer.from(item.data, 'base64')
    const ext = path.extname(match[2]).slice(1).toLowerCase()
    if (!item.data || buffer.length < 1 || buffer.length > MAX_IMAGE_BYTES || buffer.toString('base64') !== item.data || !validImage(buffer, ext)) {
      throw new BackupError('备份文件中的图片内容无效')
    }
    totalImageBytes += buffer.length
    if (totalImageBytes > MAX_TOTAL_IMAGE_BYTES) throw new BackupError('备份文件中的图片总量不能超过 70MB')
    imageSources.add(item.source)
    return { source: item.source, data: item.data }
  })

  for (const note of notes) {
    for (const match of imageReferences(note.content)) {
      if (!imageSources.has(match.source)) throw new BackupError(`备份文件缺少图片：${match.filename}`)
    }
  }

  if (value.reminders !== undefined && (!Array.isArray(value.reminders) || value.reminders.length > 200)) {
    throw new BackupError('备份文件中的定期提醒数据无效')
  }
  const reminders = value.reminders === undefined
    ? undefined
    : (value.reminders as unknown[]).map((item): BackupReminder => {
        if (
          !isRecord(item) ||
          typeof item.title !== 'string' || !item.title.trim() || item.title.trim().length > 40 ||
          typeof item.message !== 'string' || item.message.length > 200 ||
          typeof item.icon !== 'string' || item.icon.length > 16 ||
          typeof item.enabled !== 'boolean' ||
          typeof item.mode !== 'string' || !(RECURRING_MODES as readonly string[]).includes(item.mode) ||
          typeof item.interval_minutes !== 'number' || !Number.isFinite(item.interval_minutes) ||
          typeof item.active_start !== 'string' || parseHHMM(item.active_start) === null ||
          typeof item.active_end !== 'string' || parseHHMM(item.active_end) === null ||
          !(item.quiet_start === null || (typeof item.quiet_start === 'string' && parseHHMM(item.quiet_start) !== null)) ||
          !(item.quiet_end === null || (typeof item.quiet_end === 'string' && parseHHMM(item.quiet_end) !== null)) ||
          typeof item.channel !== 'string' || !(RECURRING_CHANNELS as readonly string[]).includes(item.channel) ||
          typeof item.pin_to_board !== 'boolean' ||
          !isDate(item.created_at) || !isDate(item.updated_at)
        ) {
          throw new BackupError('备份文件中的定期提醒数据无效')
        }
        return {
          title: item.title.trim(),
          message: item.message.trim(),
          icon: item.icon.trim() || '⏰',
          enabled: item.enabled,
          mode: item.mode as RecurringMode,
          interval_minutes: Math.max(1, Math.min(720, Math.round(item.interval_minutes))),
          fixed_times: normalizeFixedTimes(item.fixed_times),
          active_start: item.active_start,
          active_end: item.active_end,
          quiet_start: item.quiet_start,
          quiet_end: item.quiet_end,
          weekdays: normalizeWeekdays(item.weekdays),
          timezone: normalizeTimezone(item.timezone),
          channel: item.channel as RecurringChannel,
          pin_to_board: item.pin_to_board,
          created_at: item.created_at,
          updated_at: item.updated_at,
        }
      })

  return {
    format: FORMAT,
    version: VERSION,
    exportedAt: value.exportedAt,
    notes,
    columns,
    tags,
    groups,
    ...(reminders !== undefined ? { reminders } : {}),
    images,
  }
}

export const restoreUserBackup = (uid: number, backup: UserBackup, uploadDir: string) => {
  const userDir = path.join(uploadDir, String(uid))
  const oldFiles = fs.existsSync(userDir)
    ? fs.readdirSync(userDir, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name)
    : []
  fs.mkdirSync(userDir, { recursive: true })
  const newFiles: string[] = []
  const urlMap = new Map<string, string>()

  try {
    for (const image of backup.images) {
      const match = IMAGE_SOURCE.exec(image.source)!
      const ext = path.extname(match[2]).slice(1).toLowerCase()
      const filename = `${Date.now().toString(36)}${crypto.randomBytes(12).toString('hex')}.${ext}`
      fs.writeFileSync(path.join(userDir, filename), Buffer.from(image.data, 'base64'), { flag: 'wx' })
      newFiles.push(filename)
      urlMap.set(image.source, `/api/uploads/${uid}/${filename}`)
    }

    const notes = backup.notes.map((note) => ({
      ...note,
      content: note.content.replace(new RegExp(IMAGE_REFERENCE.source, 'gi'), (_match, prefix: string, source: string) => prefix + (urlMap.get(source) ?? source)),
    }))
    restoreUserData(uid, {
      notes,
      columns: backup.columns,
      tags: backup.tags,
      groups: backup.groups,
      ...(backup.reminders !== undefined ? { reminders: backup.reminders } : {}),
    })
  } catch (error) {
    for (const filename of newFiles) {
      try { fs.unlinkSync(path.join(userDir, filename)) } catch {}
    }
    throw error
  }

  const keep = new Set(newFiles)
  for (const filename of oldFiles) {
    if (keep.has(filename)) continue
    try { fs.unlinkSync(path.join(userDir, filename)) } catch {}
  }

  return { notes: backup.notes.length, images: backup.images.length }
}
