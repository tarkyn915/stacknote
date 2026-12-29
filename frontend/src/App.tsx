import { BellRing, ChevronDown, MoreHorizontal, Pin, Plus, Search, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { flushSync } from 'react-dom'
import { AccountModal, type AccountTab, type Preferences } from './components/AccountModal'
import { ArchiveModal } from './components/ArchiveModal'
import { TagsModal } from './components/TagsModal'
import { BoardColumn } from './components/BoardColumn'
import { HistoryGroup } from './components/HistoryGroup'
import { TaskGroup } from './components/TaskGroup'
import { Login } from './components/Login'
import { MobileBoardPager } from './components/MobileBoardPager'
import { NoteCard } from './components/NoteCard'
import { QuickCapture } from './components/QuickCapture'
import { ReminderAlertStack, type ActiveReminderAlert } from './components/ReminderAlert'
import { ReminderPopover } from './components/ReminderPopover'
import { RemindersModal } from './components/RemindersModal'
import { ToastBar } from './components/ToastBar'
import { Widget } from './components/Widget'
import { api, ApiError, getKey, setKey } from './lib/api'
import { boardColumns, type ColumnView } from './lib/board'
import { groupNotesByDay } from './lib/noteDays'
import { flipCards, snapshotCards } from './lib/flip'
import { consumeGhostDrop } from './lib/ghost'
import { consumeTouchDrop } from './lib/touchDrag'
import { checkForegroundRecurringReminders, checkForegroundReminders } from './lib/notify'
import { formatClockTime, formatCountdown, isPausedToday, listActiveRemindersSorted } from './lib/reminders'
import { subscribeToast, toast } from './lib/toast'
import { formatStackDay } from './lib/time'
import { useCanHover } from './lib/useCanHover'
import type { Column, Note, NoteGroup, NotePatch, NoteSchedule, NotificationSettings, Priority, RecurringReminder, RecurringReminderInput, SaveState, Tag, User } from './types'
import { COLUMN_MIME, COLORS, PRIORITIES, pickState } from './types'

type Phase = 'checking' | 'login' | 'ready' | 'offline'

const SAVE_DELAY = 500
const SYNC_INTERVAL = 5000
const RESTORED_KEY = 'sticky-notes:data-restored'
const preferenceKey = (id: number) => `preferences:${id}`
const readPreferences = (id: number): Preferences => {
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey(id)) ?? 'null') as Partial<Preferences> | null
    return {
      theme: saved?.theme === 'dark' || saved?.theme === 'light' ? saved.theme : 'system',
      shortcuts: saved?.shortcuts !== false,
    }
  } catch {
    return { theme: 'system', shortcuts: true }
  }
}
const upsert = (map: Record<number, SaveState>, id: number, state?: SaveState) => {
  const next = { ...map }
  if (state) next[id] = state
  else delete next[id]
  return next
}
const notePatch = (note: Note): NotePatch => ({
  ...pickState(note),
  content: note.content,
  color: note.color,
  start_at: note.start_at,
  scheduled_at: note.scheduled_at,
})

const useCanDrag = () => {
  const [can, setCan] = useState(() => matchMedia('(hover: hover) and (pointer: fine)').matches)
  useEffect(() => {
    const mq = matchMedia('(hover: hover) and (pointer: fine)')
    const onChange = () => setCan(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return can
}

export default function App() {
  const canDrag = useCanDrag()
  const canHover = useCanHover()
  const [mobileSearch, setMobileSearch] = useState(false)
  const mobileSearchRef = useRef<HTMLDivElement>(null)
  const [mobile, setMobile] = useState(() => matchMedia('(max-width: 768px)').matches)
  useEffect(() => {
    const mq = matchMedia('(max-width: 768px)')
    const onChange = () => setMobile(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  const [tab, setTab] = useState<string | null>(null)
  const [searchTab, setSearchTab] = useState<string | null>(null)
  const [phase, setPhase] = useState<Phase>(getKey() ? 'checking' : 'login')
  const [notes, setNotes] = useState<Note[]>([])
  const [columns, setColumns] = useState<Column[]>([])
  const [tags, setTags] = useState<Tag[]>([])
  const [groups, setGroups] = useState<NoteGroup[]>([])
  const [reminders, setReminders] = useState<RecurringReminder[]>([])
  const [reminderMenuOpen, setReminderMenuOpen] = useState(false)
  const [remindersOpen, setRemindersOpen] = useState(false)
  const [reminderEditId, setReminderEditId] = useState<number | null>(null)
  const [reminderAlerts, setReminderAlerts] = useState<ActiveReminderAlert[]>([])
  const [reminderNow, setReminderNow] = useState(() => Date.now())
  const [closedGroups, setClosedGroups] = useState<Set<string>>(() => new Set())
  const [searchClosedGroups, setSearchClosedGroups] = useState<Set<string>>(() => new Set())
  const [tagsOpen, setTagsOpen] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const [accountTab, setAccountTab] = useState<AccountTab>('account')
  const [preferences, setPreferences] = useState<Preferences>(() => {
    try {
      const saved = localStorage.getItem('app-theme')
      if (saved === 'dark' || saved === 'light') return { theme: saved, shortcuts: true }
    } catch {
      // Storage can be unavailable in restricted browser sessions.
    }
    return { theme: 'system', shortcuts: true }
  })
  const [user, setUser] = useState<User | null>(null)
  const [notifySettings, setNotifySettings] = useState<NotificationSettings | null>(null)
  const [moreOpen, setMoreOpen] = useState(false)
  const [userOpen, setUserOpen] = useState(false)
  const [toastState, setToastState] = useState<{ msg: string; undo?: () => void; key: number } | null>(null)
  useEffect(() => subscribeToast((msg, undo) => setToastState(msg ? { msg, undo, key: Date.now() } : null)), [])
  useEffect(() => {
    if (phase !== 'ready' || !user) return
    let live = true
    api.notificationSettings().then((res) => {
      if (live) setNotifySettings(res.settings)
    }).catch(() => {})
    return () => {
      live = false
    }
  }, [phase, user])

  useEffect(() => {
    if (phase !== 'ready' || !user || !notifySettings) return
    const run = () => checkForegroundReminders(user.id, notes, columns, notifySettings)
    run()
    const id = setInterval(run, 15_000)
    return () => clearInterval(id)
  }, [phase, user, notifySettings, notes, columns])

  useEffect(() => {
    if (phase !== 'ready' || !user) return
    const run = () => {
      setReminderNow(Date.now())
      checkForegroundRecurringReminders(user.id, reminders, (reminder, slotAt) => {
        const key = `${reminder.id}:${slotAt}`
        setReminderAlerts((list) => (list.some((item) => item.key === key) ? list : [...list.slice(-3), { key, reminder }]))
      })
    }
    run()
    const id = setInterval(run, 10_000)
    return () => clearInterval(id)
  }, [phase, user, reminders])

  useEffect(() => {
    if (phase !== 'ready') return
    try {
      const message = sessionStorage.getItem(RESTORED_KEY)
      if (!message) return
      sessionStorage.removeItem(RESTORED_KEY)
      toast(message)
    } catch {
      // Storage can be unavailable in restricted browser sessions.
    }
  }, [phase])
  const savedTags = useRef(new Map<string, Tag>())
  const savedTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>())
  const [saveStates, setSaveStates] = useState<Record<number, SaveState>>({})
  const [focusId, setFocusId] = useState<number | null>(null)
  const [notice, setNotice] = useState('')
  const [adding, setAdding] = useState(false)
  const [dragCol, setDragCol] = useState<string | null>(null)
  const [dragNote, setDragNote] = useState<{ id: number; from: string } | null>(null)
  const tabHoverTimer = useRef<ReturnType<typeof setTimeout>>()
  const tabHoverColumn = useRef<string | null>(null)
  const [dropTarget, setDropTarget] = useState<{ col: string; group: string | null; target?: number; before: boolean } | null>(null)
  const highlightedArea = dragNote && dropTarget?.target === undefined ? dropTarget : null
  const endDragNote = useCallback(() => {
    setDragNote(null)
    setDropTarget(null)
  }, [])
  useEffect(() => {
    const clear = () => endDragNote()
    window.addEventListener('dragend', clear, true)
    return () => window.removeEventListener('dragend', clear, true)
  }, [endDragNote])
  useEffect(() => () => clearTimeout(tabHoverTimer.current), [])
  const [archiveOpen, setArchiveOpen] = useState(false)
  const [captureOpen, setCaptureOpen] = useState(false)
  const [query, setQueryValue] = useState('')
  const q = query.trim().toLowerCase()
  const board = useMemo(() => boardColumns(columns, groups, notes, q), [columns, groups, notes, q])
  const [expandedDays, setExpandedDays] = useState<Set<string>>(() => new Set())
  const [searchClosedDays, setSearchClosedDays] = useState<Set<string>>(() => new Set())
  const [today, setToday] = useState(() => new Date().toDateString())
  const [searchFocus, setSearchFocus] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)

  const setQuery = (value: string) => {
    setQueryValue(value)
    setSearchTab(null)
    setSearchClosedDays(new Set())
    setSearchClosedGroups(new Set())
  }

  useEffect(() => {
    const update = () => setToday(new Date().toDateString())
    const timer = setInterval(update, 60000)
    window.addEventListener('focus', update)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', update)
    }
  }, [])

  useEffect(() => {
    if (!mobileSearch) return
    const onDown = (e: PointerEvent) => {
      if (mobileSearchRef.current?.contains(e.target as Node)) return
      mobileSearchRef.current?.querySelector('input')?.blur()
      if (!query) setMobileSearch(false)
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [mobileSearch, query])

  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>())
  const queued = useRef(new Map<number, NotePatch>())
  const inFlight = useRef(new Map<number, { keepalive: boolean }>())
  const deletedIds = useRef(new Set<number>())
  const writeVersion = useRef(0)
  const sessionVersion = useRef(0)
  const loggingOut = useRef(false)
  const syncRequest = useRef<AbortController | null>(null)
  const noticeTimer = useRef<ReturnType<typeof setTimeout>>()
  const mounted = useRef(false)
  const notesRef = useRef(notes)
  const columnsRef = useRef(columns)
  const tagsRef = useRef(tags)
  const groupsRef = useRef(groups)
  const remindersRef = useRef(reminders)
  const saveStatesRef = useRef(saveStates)
  useEffect(() => {
    notesRef.current = notes
    columnsRef.current = columns
    tagsRef.current = tags
    groupsRef.current = groups
    remindersRef.current = reminders
    saveStatesRef.current = saveStates
  })

  const load = useCallback(
    () =>
      api.me().then((user) => {
        setUser(user)
        setPreferences(readPreferences(user.id))
        try {
          const saved: unknown = JSON.parse(localStorage.getItem(`closed-groups:${user.id}`) ?? '[]')
          setClosedGroups(new Set(Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : []))
        } catch { setClosedGroups(new Set()) }
        return Promise.all([api.list(), api.columns(), api.tags(), api.groups(), api.reminders()])
      }).then(
        ([notes, columns, tags, groups, reminders]) => {
          setNotes(notes)
          setColumns(columns)
          setTags(tags)
          setGroups(groups)
          setReminders(reminders)
          savedTags.current = new Map(tags.map((t) => [t.id, t]))
          setPhase('ready')
        },
        (err: unknown) => {
          const unauthorized = err instanceof ApiError && err.status === 401
          if (unauthorized) setKey(null)
          setPhase(unauthorized ? 'login' : 'offline')
        },
      ),
    [],
  )

  useEffect(() => {
    if (phase === 'checking') void load()
  }, [phase, load])

  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const theme = preferences.theme === 'system' ? (media.matches ? 'dark' : 'light') : preferences.theme
      const background = phase === 'login' || location.pathname === '/widget' ? '#09090b' : theme === 'dark' ? '#3f3f46' : '#f3f4f6'
      document.documentElement.dataset.theme = theme
      document.documentElement.style.setProperty('--app-background', background)
      const colorScheme = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')
      if (colorScheme) colorScheme.content = theme
      document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((meta) => {
        meta.content = background
      })
      if (user) {
        try {
          localStorage.setItem('app-theme', preferences.theme)
        } catch {
          // Storage can be unavailable in restricted browser sessions.
        }
      }
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [preferences.theme, phase, user])

  const updatePreferences = (next: Preferences) => {
    setPreferences(next)
    if (user) localStorage.setItem(preferenceKey(user.id), JSON.stringify(next))
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!preferences.shortcuts || accountOpen || remindersOpen) return
      if (e.altKey && e.code === 'Space') {
        e.preventDefault()
        setCaptureOpen(true)
      }
      const el = document.activeElement as HTMLElement | null
      const typing = el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))
      if (!typing && (e.key === '/' || (e.ctrlKey && e.key.toLowerCase() === 'k'))) {
        e.preventDefault()
        searchRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [preferences.shortcuts, accountOpen, remindersOpen])

  const setSaveState = useCallback((id: number, state?: SaveState) => {
    saveStatesRef.current = upsert(saveStatesRef.current, id, state)
    setSaveStates(saveStatesRef.current)
  }, [])

  const send = useCallback(
    function sendPatch(id: number, patch: NotePatch, keepalive = false): void {
      if (deletedIds.current.has(id)) return
      writeVersion.current += 1
      clearTimeout(timers.current.get(id))
      timers.current.delete(id)
      clearTimeout(savedTimers.current.get(id))
      queued.current.set(id, { ...queued.current.get(id), ...patch })
      const active = inFlight.current.get(id)
      if (active) {
        active.keepalive ||= keepalive
        if (mounted.current) setSaveState(id, 'dirty')
        return
      }
      const body = queued.current.get(id)!
      queued.current.delete(id)
      const request = { keepalive }
      const session = sessionVersion.current
      inFlight.current.set(id, request)
      if (mounted.current) setSaveState(id, 'saving')
      api
        .update(id, body, keepalive)
        .then((updated) => {
          if (inFlight.current.get(id) !== request) return
          inFlight.current.delete(id)
          if (session !== sessionVersion.current || deletedIds.current.has(id)) return
          if (queued.current.has(id)) {
            if (!timers.current.has(id)) sendPatch(id, {}, request.keepalive)
            else if (mounted.current) setSaveState(id, 'dirty')
            return
          }
          if (!mounted.current) return
          setNotes((ns) => ns.map((n) => (n.id === id ? { ...n, updated_at: updated.updated_at } : n)))
          setSaveState(id, 'saved')
          const timer = setTimeout(() => {
            savedTimers.current.delete(id)
            if (saveStatesRef.current[id] === 'saved') setSaveState(id)
          }, 1500)
          savedTimers.current.set(id, timer)
        })
        .catch((error: unknown) => {
          if (inFlight.current.get(id) !== request) return
          inFlight.current.delete(id)
          if (session !== sessionVersion.current || deletedIds.current.has(id)) return
          if (error instanceof ApiError && error.status === 400 && body.group_id) {
            const retry = { ...body, ...queued.current.get(id) }
            if (retry.group_id === body.group_id) retry.group_id = null
            queued.current.set(id, retry)
            if (mounted.current) setNotes((items) => items.map((note) => note.id === id && note.group_id === body.group_id ? { ...note, group_id: null } : note))
            sendPatch(id, retry, request.keepalive)
            return
          }
          queued.current.set(id, { ...body, ...queued.current.get(id) })
          if (mounted.current) setSaveState(id, 'error')
        })
    },
    [setSaveState],
  )

  const queue = useCallback(
    (id: number, patch: NotePatch) => {
      writeVersion.current += 1
      clearTimeout(timers.current.get(id))
      queued.current.set(id, { ...queued.current.get(id), ...patch })
      timers.current.set(
        id,
        setTimeout(() => {
          timers.current.delete(id)
          send(id, {})
        }, SAVE_DELAY),
      )
      setSaveState(id, 'dirty')
    },
    [send, setSaveState],
  )

  const flush = useCallback(() => {
    timers.current.forEach(clearTimeout)
    timers.current.clear()
    for (const [id, patch] of [...queued.current]) send(id, patch, true)
    pendingDeletes.current.forEach((_, id) => commitDelete(id, true))
  }, [send])

  const sync = useCallback(async () => {
    if (phase !== 'ready' || location.pathname === '/widget' || loggingOut.current || !getKey() ||
      document.visibilityState !== 'visible' || !navigator.onLine || syncRequest.current) return
    for (const [id, patch] of [...queued.current]) {
      if (saveStatesRef.current[id] === 'error') send(id, patch)
    }
    const canSync = () => !tagsOpen && !captureOpen && !accountOpen && !remindersOpen && !adding && !dragCol && !dragNote &&
      !document.activeElement?.closest('.editor, .board-column input, .board-column textarea') &&
      !api.hasPendingWrites() &&
      !queued.current.size && !inFlight.current.size && !pendingDeletes.current.size &&
      !Object.values(saveStatesRef.current).some((s) => s === 'dirty' || s === 'saving' || s === 'error')
    if (!canSync()) return
    const controller = new AbortController()
    syncRequest.current = controller
    const timeout = setTimeout(() => controller.abort(), 15000)
    const version = writeVersion.current
    const apiVersion = api.writeVersion()
    const session = sessionVersion.current
    const key = getKey()
    const previous = notesRef.current
    const previousColumns = columnsRef.current
    const previousTags = tagsRef.current
    const previousGroups = groupsRef.current
    const previousReminders = remindersRef.current
    const current = () => mounted.current && !controller.signal.aborted && !loggingOut.current &&
      session === sessionVersion.current && key === getKey()
    try {
      const [fresh, freshColumns, freshTags, freshGroups, freshReminders] = await Promise.all([
        api.list(false, controller.signal), api.columns(controller.signal), api.tags(controller.signal), api.groups(controller.signal), api.reminders(controller.signal),
      ])
      if (!current() || !canSync() || version !== writeVersion.current || apiVersion !== api.writeVersion() ||
        previous !== notesRef.current || previousColumns !== columnsRef.current || previousTags !== tagsRef.current || previousGroups !== groupsRef.current || previousReminders !== remindersRef.current) return
      if (JSON.stringify(fresh) !== JSON.stringify(previous)) setNotes(fresh)
      if (JSON.stringify(freshColumns) !== JSON.stringify(previousColumns)) {
        setColumns(freshColumns)
        setTab((selected) => freshColumns.some((col) => col.id === selected) ? selected : null)
      }
      if (JSON.stringify(freshTags) !== JSON.stringify(previousTags)) {
        setTags(freshTags)
        savedTags.current = new Map(freshTags.map((tag) => [tag.id, tag]))
      }
      if (JSON.stringify(freshGroups) !== JSON.stringify(previousGroups)) setGroups(freshGroups)
      if (JSON.stringify(freshReminders) !== JSON.stringify(previousReminders)) setReminders(freshReminders)
    } catch (err) {
      if (current() && canSync() && version === writeVersion.current && apiVersion === api.writeVersion() &&
        previous === notesRef.current && previousColumns === columnsRef.current && previousTags === tagsRef.current && previousGroups === groupsRef.current &&
        err instanceof ApiError && err.status === 401) {
        sessionVersion.current += 1
        setKey(null)
        setUser(null)
        setNotes([])
        setColumns([])
        setTags([])
        setGroups([])
        setReminders([])
        setPhase('login')
      }
    } finally {
      clearTimeout(timeout)
      controller.abort()
      if (syncRequest.current === controller) syncRequest.current = null
    }
  }, [send, phase, tagsOpen, captureOpen, accountOpen, remindersOpen, adding, dragCol, dragNote])

  useEffect(() => {
    if (phase !== 'ready' || location.pathname === '/widget') return
    const timer = setInterval(() => void sync(), SYNC_INTERVAL)
    return () => {
      clearInterval(timer)
      syncRequest.current?.abort()
    }
  }, [phase, sync])

  useEffect(() => {
    const onVisibility = () => (document.visibilityState === 'visible' ? sync() : flush())
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!queued.current.size && !inFlight.current.size && !pendingDeletes.current.size &&
        !Object.values(saveStatesRef.current).some((state) => state === 'dirty' || state === 'saving' || state === 'error')) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('focus', sync)
    window.addEventListener('online', sync)
    window.addEventListener('beforeunload', onBeforeUnload)
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('focus', sync)
      window.removeEventListener('online', sync)
      window.removeEventListener('beforeunload', onBeforeUnload)
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [sync, flush])

  useEffect(() => () => {
    mounted.current = false
    flush()
    savedTimers.current.forEach(clearTimeout)
    savedTimers.current.clear()
    clearTimeout(noticeTimer.current)
  }, [flush])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const flash = (message: string) => {
    setNotice(message)
    clearTimeout(noticeTimer.current)
    noticeTimer.current = setTimeout(() => setNotice(''), 2000)
  }

  const create = async (status = columns[0]?.id, content = '', group_id: string | null = null, schedule?: NoteSchedule, priority?: Priority | null) => {
    try {
      const note = await api.create({
        status,
        content,
        group_id,
        ...(priority ? { priority } : {}),
        ...(schedule?.start_at ? { start_at: schedule.start_at } : {}),
        ...(schedule?.scheduled_at ? { scheduled_at: schedule.scheduled_at } : {}),
      })
      setNotes((ns) => {
        const at = ns.findIndex((n) => !n.is_pinned)
        const copy = [...ns]
        copy.splice(at < 0 ? ns.length : at, 0, note)
        return copy
      })
      if (!content) setFocusId(note.id)
      return true
    } catch (error) {
      toast(error instanceof ApiError ? error.message : '新建失败，请重试')
      return false
    }
  }

  const pendingDeletes = useRef(new Map<number, { note: Note; index: number; left: number }>())
  const [pendingNotes, setPendingNotes] = useState<{ id: number; note: Note; index: number; left: number }[]>([])
  const [pausedDelete, setPausedDelete] = useState<number | null>(null)

  useEffect(() => {
    if (!pendingNotes.length) return
    const id = setInterval(() => {
      for (const [key, p] of pendingDeletes.current) {
        if (key === pausedDelete) continue
        p.left -= 1
        if (p.left <= 0) commitDelete(key)
      }
      setPendingNotes([...pendingDeletes.current.entries()].map(([key, p]) => ({ id: key, ...p })))
    }, 1000)
    return () => clearInterval(id)
  }, [pendingNotes.length, pausedDelete])

  function dropPending(id: number) {
    pendingDeletes.current.delete(id)
    if (mounted.current) {
      setPendingNotes((list) => list.filter((item) => item.id !== id))
      setPausedDelete((p) => (p === id ? null : p))
    }
  }

  function commitDelete(id: number, keepalive = false) {
    if (!pendingDeletes.current.has(id)) return
    dropPending(id)
    api.remove(id, keepalive).catch(() => flash('删除失败'))
  }

  const undoDelete = (id: number) => {
    const p = pendingDeletes.current.get(id)
    if (!p) return
    dropPending(id)
    deletedIds.current.delete(id)
    send(id, notePatch(p.note))
    setNotes((list) => {
      const copy = [...list]
      copy.splice(Math.min(p.index, copy.length), 0, p.note)
      return copy
    })
  }

  const remove = (id: number) => {
    writeVersion.current += 1
    clearTimeout(timers.current.get(id))
    timers.current.delete(id)
    clearTimeout(savedTimers.current.get(id))
    savedTimers.current.delete(id)
    queued.current.delete(id)
    const ns = notesRef.current
    const index = ns.findIndex((n) => n.id === id)
    if (index < 0 || pendingDeletes.current.has(id)) return
    deletedIds.current.add(id)
    setSaveState(id)
    pendingDeletes.current.set(id, { note: ns[index], index, left: 5 })
    setPendingNotes((list) => [...list, { id, note: ns[index], index, left: 5 }])
    setNotes((list) => list.filter((n) => n.id !== id))
  }

  const toggleDone = (id: number) => {
    const doneCol = columns.find((c) => c.color === 'green') ?? columns.find((c) => /完成|done/i.test(c.name))
    const n = notesRef.current.find((x) => x.id === id)
    if (!n || !doneCol) return
    const to = columnOf(n) === doneCol.id ? (columns.find((c) => c.id !== doneCol.id) ?? doneCol) : doneCol
    patch(id, { status: to.id })
  }

  const withUndo = (label: string, ids: number[], mutate: () => void) => {
    const before = [...notesRef.current]
    mutate()
    const undo = () => {
      const restored = before.filter((n) => !pendingDeletes.current.has(n.id))
      const beforeCards = snapshotCards()
      flushSync(() => setNotes(restored))
      flipCards(beforeCards, null)
      const affectedCols = new Set<string>()
      for (const n of before) {
        if (ids.includes(n.id)) {
          send(n.id, pickState(n))
          const col = columnOf(n)
          if (col) affectedCols.add(col)
        }
      }
      for (const col of affectedCols) {
        const order = idsIn(restored, col)
        if (order.length) api.reorderNotes(order).catch(() => {})
      }
    }
    toast(label, undo)
  }

  const undoLabel = (b: NotePatch) => {
    if (b.group_id) return '已移至' + (groups.find((group) => group.id === b.group_id)?.name ?? '分组')
    if (b.group_id === null && !b.status) return '已移出分组'
    if (b.status) return '已移至' + (columns.find((c) => c.id === b.status)?.name ?? '')
    if (b.in_progress !== undefined) return b.in_progress ? '已标记进行中' : '已取消进行中'
    if (b.is_pinned !== undefined) return b.is_pinned ? '已置顶' : '已取消置顶'
    if (b.is_archived !== undefined) return b.is_archived ? '已归档' : '已恢复'
    if (b.priority !== undefined) return b.priority ? `已设为 ${PRIORITIES[b.priority].label}` : '已清除事件等级'
    if (b.tag !== undefined) return '已更新标签'
    return ''
  }

  const patch = (id: number, body: NotePatch) => {
    let optimistic = body
    if (body.status && body.status !== notesRef.current.find((n) => n.id === id)?.status) {
      const completed = columns.find((c) => c.id === body.status)?.color === 'green'
      optimistic = { ...body, group_id: body.group_id ?? null, ...(completed ? { in_progress: false, is_pinned: false } : {}) }
    }
    const apply = () => {
      const beforeCards = body.is_pinned !== undefined || body.priority !== undefined ? snapshotCards() : null
      let reorderedIds: number[] | null = null
      const commitState = () => {
        setNotes((ns) => {
          const index = ns.findIndex((n) => n.id === id)
          if (index < 0) return ns
          const next = ns.filter((n) => n.id !== id)
          const completed = optimistic.status ? columns.find((c) => c.id === optimistic.status)?.color === 'green' : undefined
          const statusChanged = optimistic.status !== undefined && optimistic.status !== ns[index].status
          const note = { ...ns[index], ...optimistic, ...(statusChanged && optimistic.completed_at === undefined ? { completed_at: completed ? new Date().toISOString() : null } : {}) }
          const at = body.is_pinned === undefined && body.status === undefined ? index : note.is_pinned ? 0 : next.findIndex((n) => !n.is_pinned)
          next.splice(at < 0 ? next.length : at, 0, note)
          if (body.is_pinned !== undefined) {
            const col = columnOf(note)
            if (col) reorderedIds = idsIn(next, col)
          }
          return next
        })
      }
      if (beforeCards) {
        flushSync(commitState)
        flipCards(beforeCards, null)
      } else {
        commitState()
      }
      send(id, body)
      if (reorderedIds) api.reorderNotes(reorderedIds).catch(() => {})
    }
    const label = undoLabel(body)
    if (label) withUndo(label, [id], apply)
    else apply()
  }

  const onContent = (id: number, content: string) => {
    setNotes((ns) => ns.map((n) => (n.id === id ? { ...n, content } : n)))
    queue(id, { content })
  }

  const moveColumn = (dragged: string, target: string, after: boolean) => {
    if (dragged === target) return
    setColumns((cs) => {
      if (!cs.some((c) => c.id === dragged)) return cs
      const next = cs.filter((c) => c.id !== dragged)
      const at = next.findIndex((c) => c.id === target)
      next.splice(at + (after ? 1 : 0), 0, cs.find((c) => c.id === dragged)!)
      return next
    })
  }

  const renameColumn = async (col: Column, patch: Partial<Pick<Column, 'name' | 'color'>>) => {
    const prev = columns
    const prevNotes = new Map(notes.filter((n) => n.status === col.id).map((n) => [n.id, n]))
    setColumns((cs) => cs.map((c) => (c.id === col.id ? { ...c, ...patch } : c)))
    if (patch.color !== undefined && patch.color !== col.color) {
      const completedAt = patch.color === 'green' ? new Date().toISOString() : null
      setNotes((ns) => ns.map((n) => n.status === col.id ? {
        ...n,
        completed_at: completedAt,
        ...(completedAt ? { is_pinned: false, in_progress: false } : {}),
      } : n))
    }
    api.updateColumn(col.id, patch).catch(() => {
      setColumns(prev)
      if (patch.color !== undefined && patch.color !== col.color) {
        setNotes((ns) => ns.map((n) => {
          const old = prevNotes.get(n.id)
          return old ? { ...n, completed_at: old.completed_at, is_pinned: old.is_pinned, in_progress: old.in_progress } : n
        }))
      }
      flash('修改失败')
    })
  }

  const archiveColumn = (col: Column) => {
    const ids = notesRef.current.filter((n) => columnOf(n) === col.id).map((n) => n.id)
    if (!ids.length) return
    withUndo(`已归档 ${ids.length} 张`, ids, () => {
      setNotes((ns) => ns.filter((n) => columnOf(n) !== col.id))
      api.archiveColumn(col.id).catch(() => flash('归档失败'))
    })
  }

  const deleteDayNotes = async (label: string, ids: number[]) => {
    if (!ids.length) return
    writeVersion.current += 1
    const idSet = new Set(ids)
    for (const id of ids) {
      clearTimeout(timers.current.get(id))
      timers.current.delete(id)
      clearTimeout(savedTimers.current.get(id))
      savedTimers.current.delete(id)
      queued.current.delete(id)
      setSaveState(id)
    }
    const snapshot = notesRef.current
    setNotes((list) => list.filter((n) => !idSet.has(n.id)))
    try {
      await api.batchDelete(ids)
      toast(`已删除 ${label} 的 ${ids.length} 项`)
    } catch {
      setNotes(snapshot)
      toast('删除失败，请重试')
    }
  }

  const restoreNote = (id: number) => api.update(id, { is_archived: false }).then((n) => setNotes((ns) => [...ns, n]), () => flash('恢复失败'))

  const addColumn = async (name: string) => {
    setAdding(false)
    api.addColumn(name).then((col) => setColumns((cs) => [...cs, col]), () => flash('新建列失败'))
  }

  const addGroup = async (column: Column, name: string) => {
    try {
      const group = await api.addGroup(column.id, name)
      setGroups((items) => [...items, group])
      return true
    } catch (error) {
      toast(error instanceof Error ? error.message : '新建分组失败')
      return false
    }
  }

  const renameGroup = async (group: NoteGroup, name: string) => {
    try {
      const updated = await api.renameGroup(group.id, name)
      setGroups((items) => items.map((item) => item.id === group.id ? updated : item))
    } catch { toast('重命名失败，请重试') }
  }

  const removeGroup = async (group: NoteGroup) => {
    try {
      await api.removeGroup(group.id)
      for (const [id, pending] of queued.current) if (pending.group_id === group.id) queued.current.set(id, { ...pending, group_id: null })
      for (const note of notesRef.current) {
        if (note.group_id === group.id && inFlight.current.has(note.id)) {
          queued.current.set(note.id, { ...queued.current.get(note.id), group_id: null })
        }
      }
      setGroups((items) => items.filter((item) => item.id !== group.id))
      setNotes((items) => items.map((note) => note.group_id === group.id ? { ...note, group_id: null } : note))
      for (const pending of pendingDeletes.current.values()) if (pending.note.group_id === group.id) pending.note = { ...pending.note, group_id: null }
      setPendingNotes([...pendingDeletes.current.entries()].map(([id, item]) => ({ id, ...item })))
      toast(`已删除“${group.name}”，便签已移回栏目`)
    } catch { toast('删除分组失败，请重试') }
  }

  const collapsed = q ? searchClosedGroups : closedGroups
  const setGroupsClosed = (ids: string[], close: boolean) => {
    const update = q ? setSearchClosedGroups : setClosedGroups
    update((current) => {
      const next = new Set(current)
      for (const id of ids) {
        if (close) next.add(id)
        else next.delete(id)
      }
      if (!q && user) try { localStorage.setItem(`closed-groups:${user.id}`, JSON.stringify([...next])) } catch {}
      return next
    })
  }

  const removeColumn = async (col: Column) => {
    const index = columns.findIndex((item) => item.id === col.id)
    setColumns((cs) => cs.filter((c) => c.id !== col.id))
    if (tab === col.id) setTab(columns.find((c) => c.id !== col.id)?.id ?? null)
    api.removeColumn(col.id).catch(() => {
      setColumns((cs) => {
        const next = [...cs]
        next.splice(Math.max(0, Math.min(index, next.length)), 0, col)
        return next
      })
      flash('删除列失败')
    })
  }

  const saveTags = (next: Tag[]) => {
    const prev = savedTags.current
    setTags(next)
    for (const t of next) {
      const old = prev.get(t.id)
      if (!old) {
        api.addTag({ name: t.name || '标签', color: t.color }).then((created) => {
          prev.set(created.id, created)
          setTags((ts) => ts.map((x) => (x.id === t.id ? created : x)))
          setNotes((ns) => ns.map((n) => (n.tag === t.id ? { ...n, tag: created.id } : n)))
        })
      } else if (old.name !== t.name || old.color !== t.color) {
        prev.set(t.id, t)
        if (t.name.trim()) api.updateTag(t.id, { name: t.name.trim(), color: t.color }).catch(() => {})
      }
    }
    for (const id of prev.keys()) {
      if (!next.some((t) => t.id === id)) {
        prev.delete(id)
        api.removeTag(id).catch(() => {})
      }
    }
  }

  const beforeBackup = async () => {
    const active = document.activeElement
    if (active instanceof HTMLElement && active.isContentEditable) active.blur()

    // Retry failed note edits with their complete current state before taking a snapshot.
    for (const [key, state] of Object.entries(saveStatesRef.current)) {
      if (state !== 'error') continue
      const id = Number(key)
      const note = notesRef.current.find((item) => item.id === id)
      if (!note) {
        setSaveState(id)
        continue
      }
      send(id, notePatch(note))
    }

    for (;;) {
      flush()
      await api.waitForWrites()
      // Let upload and mutation callbacks finish queuing any follow-up note saves.
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      if (!queued.current.size && !pendingDeletes.current.size && !api.hasPendingWrites()) break
    }
    if (Object.values(saveStatesRef.current).some((state) => state === 'error')) {
      throw new Error('有便签尚未保存，请检查网络后重试备份操作')
    }
  }

  const dataImported = async (message: string) => {
    sessionVersion.current += 1
    timers.current.forEach(clearTimeout)
    timers.current.clear()
    savedTimers.current.forEach(clearTimeout)
    savedTimers.current.clear()
    queued.current.clear()
    inFlight.current.clear()
    deletedIds.current.clear()
    pendingDeletes.current.clear()
    setPendingNotes([])
    setPausedDelete(null)
    saveStatesRef.current = {}
    setSaveStates({})
    toast('')
    try {
      sessionStorage.setItem(RESTORED_KEY, message)
    } catch {
      // Restored data is already saved even if this browser cannot retain the notice.
    }
    // Start fresh so old sync results, undo actions and mobile column selections cannot
    // be applied to the restored dataset.
    window.location.reload()
  }

  const logout = async () => {
    if (loggingOut.current) return
    loggingOut.current = true
    try {
      await beforeBackup()
    } catch (err) {
      loggingOut.current = false
      toast(err instanceof Error ? err.message : '有更改未能保存，请检查网络后重试退出')
      return
    }
    void api.logout().catch(() => {})
    sessionVersion.current += 1
    queued.current.clear()
    inFlight.current.clear()
    deletedIds.current.clear()
    saveStatesRef.current = {}
    setKey(null)
    setUser(null)
    setUserOpen(false)
    setMoreOpen(false)
    setAccountOpen(false)
    setReminderMenuOpen(false)
    setRemindersOpen(false)
    setReminderEditId(null)
    setReminderAlerts([])
    setNotes([])
    setColumns([])
    setTags([])
    setGroups([])
    setReminders([])
    setClosedGroups(new Set())
    setSaveStates({})
    setPhase('login')
    loggingOut.current = false
  }

  const openAccount = (next: AccountTab) => {
    setAccountTab(next)
    setAccountOpen(true)
    setUserOpen(false)
  }

  const openReminders = (editId: number | null = null) => {
    setReminderEditId(editId)
    setReminderMenuOpen(false)
    setRemindersOpen(true)
    setMoreOpen(false)
    setUserOpen(false)
  }

  const upsertReminder = (item: RecurringReminder) => {
    setReminders((list) => (list.some((r) => r.id === item.id) ? list.map((r) => (r.id === item.id ? item : r)) : [...list, item]))
  }

  const addReminderPreset = async (input: RecurringReminderInput) => {
    try {
      const created = await api.addReminder(input)
      upsertReminder(created)
      toast(`已启用「${created.title}」`)
    } catch (err) {
      toast(err instanceof Error ? err.message : '添加失败')
    }
  }

  const toggleReminder = async (reminder: RecurringReminder) => {
    try {
      const updated = await api.updateReminder(reminder.id, { enabled: !reminder.enabled })
      upsertReminder(updated)
      toast(updated.enabled ? `已开启「${updated.title}」` : `已关闭「${updated.title}」`)
    } catch (err) {
      toast(err instanceof Error ? err.message : '更新失败')
    }
  }

  const snoozeReminder = async (reminder: RecurringReminder, minutes = 10) => {
    try {
      const updated = await api.snoozeReminder(reminder.id, minutes)
      upsertReminder(updated)
      toast(`「${updated.title}」已延后 ${minutes} 分钟`)
    } catch (err) {
      toast(err instanceof Error ? err.message : '延后失败')
    }
  }

  const pauseTodayReminder = async (reminder: RecurringReminder, paused: boolean) => {
    try {
      const updated = await api.pauseTodayReminder(reminder.id, paused)
      upsertReminder(updated)
      toast(paused ? `「${updated.title}」今天已暂停` : `已恢复「${updated.title}」`)
    } catch (err) {
      toast(err instanceof Error ? err.message : '操作失败')
    }
  }

  const activeReminders = useMemo(() => listActiveRemindersSorted(reminders, reminderNow), [reminders, reminderNow])

  if (location.pathname === '/widget') return getKey() ? <Widget /> : <Login onLogin={() => location.reload()} />

  if (phase === 'login') return <Login onLogin={(u) => (setUser(u), setPhase('checking'))} />

  if (phase === 'checking') return <div className="min-h-dvh h-full bg-gray-100" />

  if (phase === 'offline') {
    return (
      <div className="flex min-h-dvh h-full flex-col items-center justify-center gap-4 bg-gray-100 text-gray-500">
        <p className="text-sm">无法连接服务器</p>
        <button onClick={() => setPhase('checking')} className="rounded bg-gray-800 px-4 py-2 text-sm text-white hover:bg-gray-700">
          重试
        </button>
      </div>
    )
  }

  const columnOf = (n: Note, cols = columns) => (cols.some((c) => c.id === n.status) ? n.status : cols[0]?.id)

  const idsIn = (ns: Note[], c: string) => ns.filter((n) => columnOf(n) === c).map((n) => n.id)

  const placeNote = (id: number, to: string, group: string | null, target?: number, before = true) => {
    const ns = notesRef.current
    const dragged = ns.find((n) => n.id === id)
    if (!dragged) return
    const from = columnOf(dragged)
    const src = idsIn(ns, from).filter((x) => x !== id)
    const dst = (from === to ? src : idsIn(ns, to)).filter((x) => x !== id)
    if (target !== undefined && !dst.includes(target)) return
    const completedTarget = columns.find((c) => c.id === to)?.color === 'green'
    const insertAt = target === undefined
      ? (dragged.is_pinned && !completedTarget ? 0 : dst.length)
      : dst.indexOf(target) + (before ? 0 : 1)
    dst.splice(insertAt, 0, id)
    const seqs: Record<string, number[]> = from === to ? { [to]: dst } : { [from]: src, [to]: dst }
    const byId = new Map(ns.map((n) => [n.id, n]))
    const done = new Set<string>()
    const place = (x: number) => {
      const note = byId.get(x)!
      if (x !== id) return note
      const completed = columns.find((c) => c.id === to)?.color === 'green'
      return {
        ...note,
        status: to,
        group_id: group,
        completed_at: from === to ? note.completed_at : completed ? new Date().toISOString() : null,
        is_pinned: completed ? false : note.is_pinned,
        in_progress: completed ? false : note.in_progress,
      }
    }
    const moved = ns.flatMap((n) => {
      const col = columnOf(n)!
      if (!seqs[col]) return [n]
      if (done.has(col)) return []
      done.add(col)
      return seqs[col].map(place)
    })
    for (const col of Object.keys(seqs)) {
      if (!done.has(col)) moved.push(...seqs[col].map(place))
    }
    const beforeCards = snapshotCards()
    const drop = consumeGhostDrop() ?? consumeTouchDrop()
    flushSync(() => setNotes(moved))
    flipCards(beforeCards, drop ? { id, ...drop } : null)
    if (from !== to || (dragged.group_id ?? null) !== group) send(id, { status: to, group_id: group })
    if (from !== to) {
      api.reorderNotes(src).catch(() => {})
    }
    api.reorderNotes(dst).catch(() => flash('排序失败'))
  }

  const dropIn = (column: Column, groupId?: string | null) => (e: DragEvent<HTMLElement>) => {
    if (e.dataTransfer.getData(COLUMN_MIME) || !dragNote) return
    const id = dragNote.id
    const to = columnOf({ status: column.id } as Note)
    if (!dropTarget || dropTarget.col !== to) return endDragNote()
    const group = column.color === 'green' ? null : groupId === undefined ? dropTarget.group : groupId
    placeNote(id, to, group, dropTarget.target, dropTarget.before)
    endDragNote()
  }

  const moveNote = (id: number, to: string, groupId: string | null, target?: number, before?: boolean) => {
    const dragged = notesRef.current.find((n) => n.id === id)
    if (!dragged) return
    const group = columns.find((c) => c.id === to)?.color === 'green' ? null : groupId
    const label = group
      ? '已移至' + (groups.find((g) => g.id === group)?.name ?? '分组')
      : columnOf(dragged) !== to
        ? '已移至' + (columns.find((c) => c.id === to)?.name ?? '')
        : '已移动'
    withUndo(label, [id], () => placeNote(id, to, group, target, before))
  }

  const setTarget = (col: string, target?: number, before = true, group: string | null = null) => {
    if (!dropTarget || dropTarget.col !== col || dropTarget.group !== group || dropTarget.target !== target || dropTarget.before !== before) {
      setDropTarget({ col, target, before, group })
    }
  }

  const card = (colId: string) => (note: Note) => (
    <div
      key={note.id}
      data-note-id={note.id}
      className={`relative ${dragNote && dropTarget?.col === colId && dropTarget.target === note.id ? (dropTarget.before ? 'drop-before' : 'drop-after') : ''}`}
      onDragOver={(e) => {
        if (!dragNote || dragNote.id === note.id) return
        const dragged = notesRef.current.find((x) => x.id === dragNote.id)
        if (!dragged) return
        const sameColumn = columnOf(dragged) === colId
        if (!dragged.is_pinned && note.is_pinned) return
        if (dragged.is_pinned && !note.is_pinned && sameColumn) return
        e.preventDefault()
        e.stopPropagation()
        const rect = e.currentTarget.getBoundingClientRect()
        const targetGroup = dragged.is_pinned && note.is_pinned && sameColumn
          ? (dragged.group_id ?? null)
          : (note.group_id ?? null)
        setTarget(colId, note.id, e.clientY < rect.top + rect.height / 2, targetGroup)
      }}
    >
      <NoteCard
        note={note}
        columns={columns}
        tags={tags}
        groups={groups}
        saveState={saveStates[note.id]}
        autoFocus={focusId === note.id}
        boardDrag={canDrag}
        touchDrag={!canDrag}
        muted={columns.find((c) => c.id === colId)?.color === 'green'}
        done={columns.find((c) => c.id === colId)?.color === 'green'}
        onToggleDone={toggleDone}
        onDelete={remove}
        onManageTags={() => setTagsOpen(true)}
        onPatch={patch}
        onContent={onContent}
        onMove={moveNote}
        allNotes={notes}
        onDragNote={(id) => {
          const n = notesRef.current.find((x) => x.id === id)
          if (n) setDragNote({ id: n.id, from: columnOf(n) })
          else endDragNote()
        }}
      />
    </div>
  )

  const matchCount = q ? board.reduce((sum, view) => sum + view.count, 0) : 0
  const normalColumn = board.find((view) => view.column.id === tab) ?? board[0]
  const hasResults = (view: ColumnView) => view.count > 0 || view.groups.length > 0
  const searchColumn = board.find((view) => view.column.id === searchTab)
  const suggestedColumn = normalColumn && hasResults(normalColumn) ? normalColumn : board.find(hasResults)
  const activeColumn = q ? searchColumn ?? suggestedColumn ?? normalColumn : normalColumn

  const desktopSlots = mobile ? 0 : board.length + (adding ? 1 : 0)
  const desktopMinWidth = desktopSlots > 0 ? desktopSlots * 300 + Math.max(0, desktopSlots - 1) * 16 + 40 : undefined
  const desktopMaxWidth = desktopSlots > 0 ? desktopSlots * 500 + Math.max(0, desktopSlots - 1) * 16 + 40 : undefined

  const renderColumn = (view: ColumnView) => {
    const { column: col, count } = view
    const ids = view.groups.map(({ group }) => group.id)
    const allClosed = ids.every((id) => collapsed.has(id))
    return (
        <BoardColumn
          key={col.id}
          column={col}
          count={count}
          placeholder={!q && !hasResults(view) && !pendingIn(col.id).length}
          removable={!q && columns.length > 1 && !count}
          draggable={canDrag}
          dragging={dragCol === col.id}
          highlightGap={highlightedArea?.col === col.id && highlightedArea.group === null}
          onHoverColumn={(after) => dragCol && moveColumn(dragCol, col.id, after)}
          onHoverGap={() => dragNote && setTarget(col.id)}
          onLeaveColumn={() => setDropTarget((current) => current?.col === col.id ? null : current)}
          onDragColumn={(id) => {
            setDragCol(id)
            if (id === null) api.reorderColumns(columns.map((c) => c.id)).catch(() => flash('调整失败'))
          }}
          onDrop={dropIn(col)}
          onRename={(name) => renameColumn(col, { name })}
          onColor={(color) => renameColumn(col, { color })}
          onRemove={() => removeColumn(col)}
          onArchive={() => archiveColumn(col)}
          done={col.color === 'green'}
          hideHeader={mobile}
          onAdd={(text, schedule, priority) => create(col.id, text, null, schedule, priority)}
          onAddGroup={(name) => addGroup(col, name)}
          allGroupsClosed={ids.length > 1 ? allClosed : undefined}
          onToggleGroups={() => setGroupsClosed(ids, !allClosed)}
        >
          {q && !hasResults(view) && <p className="py-6 text-center text-xs text-gray-400">本列无匹配结果</p>}
          {cardsIn(view)}
        </BoardColumn>
    )
  }

  const pendingIn = (colId: string) =>
    pendingNotes.filter((p) => columnOf(p.note) === colId)

  const cardsIn = ({ column, pinned: pinnedNotes, groups: customGroups, ungrouped: regularNotes, hasGroups }: ColumnView) => {
    const colId = column.id
    const renderNote = card(colId)
    const completed = column.color === 'green'
    const dayAccent = COLORS[column.color].hex
    const currentDay = new Date(today)
    const days = groupNotesByDay(regularNotes, completed, currentDay)
    const history = completed ? days : []
    const current = completed ? [] : days
    const isOpen = (key: string) => q ? !searchClosedDays.has(key) : expandedDays.has(key)
    const setDays = q ? setSearchClosedDays : setExpandedDays
    const items = [
      ...(pinnedNotes.length ? [
        <section key="pinned" className="day-section pinned-section">
          <h2 className="day-section-heading pinned-section-heading">
            <span className="pinned-section-title">
              <Pin size={11} fill="currentColor" aria-hidden="true" />
              已置顶
            </span>
            <span className="day-section-count">{pinnedNotes.length}项置顶</span>
          </h2>
          <div className="day-task-list">{pinnedNotes.map(renderNote)}</div>
        </section>,
      ] : []),
      ...customGroups.map(({ group, notes: groupedNotes }) => (
          <TaskGroup key={group.id} group={group} count={groupedNotes.length} open={!collapsed.has(group.id)} dragging={!!dragNote}
            highlighted={highlightedArea?.col === colId && highlightedArea.group === group.id}
            onToggle={() => setGroupsClosed([group.id], !collapsed.has(group.id))} onHover={() => setTarget(colId, undefined, true, group.id)} onDrop={dropIn(column, group.id)}
            onAdd={(text, schedule, priority) => create(colId, text, group.id, schedule, priority)} onRename={(name) => renameGroup(group, name)} onRemove={() => removeGroup(group)}>
            {groupedNotes.map(renderNote)}
          </TaskGroup>
      )),
      ...(hasGroups && (regularNotes.length || dragNote) ? [
        <div key="ungrouped" className="flex min-h-8 items-center justify-between rounded px-1 text-[11px] text-gray-400" onDragOver={(event) => {
          if (!dragNote) return
          event.preventDefault()
          event.stopPropagation()
          setTarget(colId)
        }} onDrop={(event) => { event.stopPropagation(); event.preventDefault(); dropIn(column, null)(event) }}>
          <span>默认分类</span><span>{regularNotes.length} 项</span>
        </div>,
      ] : []),
      ...current.map((group) => (
        <section key={group.key} className={`day-section ${group.key === today ? 'day-today' : ''}`} style={{ ['--day-accent' as string]: dayAccent }}>
          <h2 className="day-section-heading">
            <span className="day-section-date">{formatStackDay(group.date, currentDay)}</span>
            <span className="day-section-count">{group.notes.length}项{completed ? '已完成' : '待办'}</span>
          </h2>
          <div className="day-task-list">{group.notes.map(renderNote)}</div>
        </section>
      )),
      ...(history.length ? [
        <div key="history" className="history-days">
          {history.map((group) => {
            const key = `${colId}:${group.key}`
            return (
              <HistoryGroup
                key={key}
                label={formatStackDay(group.date, currentDay)}
                date={group.date}
                notes={group.notes}
                open={isOpen(key)}
                onToggle={() => setDays((days) => {
                  const next = new Set(days)
                  if (!next.delete(key)) next.add(key)
                  return next
                })}
                onDeleteDay={q ? undefined : () => deleteDayNotes(formatStackDay(group.date, currentDay), group.notes.map((n) => n.id))}
                renderNote={renderNote}
              />
            )
          })}
        </div>,
      ] : []),
    ]
    pendingIn(colId)
      .sort((a, b) => b.index - a.index)
      .forEach((p) =>
        items.splice(
          Math.min(p.index, items.length),
          0,
          <div
            key={`deleted-${p.note.id}`}
            className="relative flex items-center justify-between overflow-hidden rounded-lg border border-zinc-200 bg-white px-3 py-2 text-[11px] text-zinc-600 shadow-sm dark:border-zinc-700/80 dark:bg-zinc-800/95 dark:text-zinc-200"
            style={{ animationPlayState: pausedDelete === p.note.id ? 'paused' : 'running' }}
            onMouseEnter={() => setPausedDelete(p.note.id)}
            onMouseLeave={() => setPausedDelete(null)}
          >
            <span>已删除便签</span>
            <button className="font-medium text-orange-600 hover:text-orange-500 dark:text-amber-400 dark:hover:text-amber-300" onClick={() => undoDelete(p.note.id)}>
              撤回 <span className="opacity-60">{Math.max(0, Math.ceil(p.left))}s</span>
            </button>
            <div
              className="undo-bar absolute bottom-0 left-0 h-[2px] w-full bg-orange-400 shadow-[0_0_8px_rgba(251,191,36,0.5)] dark:bg-amber-400"
              style={{ animationPlayState: pausedDelete === p.note.id ? 'paused' : 'running' }}
            />
          </div>,
        ),
      )
    return items
  }

  return (
    <div className="notes-board fixed inset-0 flex w-full flex-col overflow-hidden bg-gray-100">
      <header className="relative flex shrink-0 items-center gap-2 px-4 py-3 pt-[max(env(safe-area-inset-top),0.75rem)] md:justify-between md:gap-4 md:px-5">
        <h1 className="flex items-center gap-2 text-xs font-medium tracking-normal text-gray-400 max-md:hidden">
          <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden="true">
            <path d="M4 2.5h12a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 16V4A1.5 1.5 0 0 1 4 2.5Z" fill="#FBBF24" />
            <path d="M6 6h8M6 9h8M6 12h5" stroke="#92400E" strokeLinecap="round" strokeWidth="1.2" />
          </svg>
          便利贴
        </h1>

        <div
          ref={mobileSearchRef}
          className={`flex h-9 flex-1 items-center gap-2 rounded-full px-3 text-gray-400 ring-1 transition-all duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] md:hidden ${
            mobileSearch ? 'bg-zinc-900 text-gray-300 shadow-2xl ring-white/15' : 'bg-zinc-900/60 ring-white/10'
          }`}
        >
          <Search size={14} className="shrink-0" />
          <input
            value={query}
            placeholder="搜索便签或分组…"
            className="w-full min-w-0 bg-transparent text-base text-gray-100 outline-none placeholder:text-gray-500"
            onChange={(e) => setQuery(e.target.value)}
            onFocus={() => setMobileSearch(true)}
            onKeyDown={(e) => e.key === 'Escape' && (setQuery(''), setMobileSearch(false), e.currentTarget.blur())}
          />
          {query && (
            <>
              <span className="shrink-0 text-xs tabular-nums text-gray-400">{matchCount} 条</span>
              <button aria-label="清除搜索" className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full hover:bg-white/10 hover:text-white" onClick={() => setQuery('')}>
                <X size={13} />
              </button>
            </>
          )}
          {mobileSearch && (
            <button className="shrink-0 text-sm text-amber-400" onClick={() => (setQuery(''), setMobileSearch(false), mobileSearchRef.current?.querySelector('input')?.blur())}>
              取消
            </button>
          )}
        </div>

        <label
          className={`absolute left-1/2 hidden -translate-x-1/2 items-center gap-2 rounded-full px-3 py-1.5 text-sm text-gray-400 ring-1 transition-all duration-300 ease-[cubic-bezier(0.34,1.3,0.64,1)] md:flex ${
            searchFocus || query ? 'w-[420px] bg-zinc-900 text-gray-300 shadow-2xl ring-white/15' : 'w-56 bg-zinc-900/60 shadow-sm ring-white/10'
          }`}
        >
          <Search size={14} className="shrink-0" />
          <input
            ref={searchRef}
            value={query}
            placeholder={searchFocus ? '搜索便签或分组…' : '搜索… （/ 或 Ctrl+K）'}
            className="w-full min-w-0 bg-transparent text-sm text-gray-100 outline-none placeholder:text-gray-500"
            onChange={(e) => setQuery(e.target.value)}
            onFocus={() => setSearchFocus(true)}
            onBlur={() => setSearchFocus(false)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setQuery('')
                e.currentTarget.blur()
              }
            }}
          />
          {query ? (
            <span className="flex shrink-0 items-center gap-1.5 text-xs">
              <span className="tabular-nums text-gray-400">{matchCount} 条</span>
              <button type="button" aria-label="清除搜索" className="rounded-full p-0.5 hover:bg-white/10 hover:text-white" onClick={() => (setQuery(''), searchRef.current?.focus())}>
                <X size={12} />
              </button>
            </span>
          ) : (
            searchFocus && <kbd className="shrink-0 rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-gray-500">Esc</kbd>
          )}
        </label>

        <div
          className={`flex items-center gap-2 transition-[max-width,opacity] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] md:gap-3 ${
            mobileSearch ? 'pointer-events-none opacity-0 md:pointer-events-auto md:opacity-100' : ''
          }`}
          style={{ maxWidth: mobileSearch ? 0 : undefined }}
        >
          {notice && <span className="text-xs text-red-500 max-md:hidden">{notice}</span>}
          <div className="relative">
            <button
              type="button"
              aria-expanded={reminderMenuOpen}
              onClick={(e) => {
                e.stopPropagation()
                setMoreOpen(false)
                setUserOpen(false)
                setReminderMenuOpen((v) => !v)
              }}
              title={
                activeReminders.length > 0
                  ? activeReminders
                      .map((r) => `${r.icon} ${r.title}（${isPausedToday(r, reminderNow) ? '今日暂停，下次 ' : ''}${formatClockTime(r.next_fire_at, reminderNow)}）`)
                      .join(' · ')
                  : '定期提醒（喝水、起立走两步等）'
              }
              className={
                activeReminders.length > 0
                  ? 'reminder-pill btn-press flex h-9 items-center gap-1.5 rounded-full px-2.5 text-xs transition'
                  : 'btn-press flex h-9 w-9 items-center justify-center rounded-full text-gray-400 hover:bg-black/5 hover:text-gray-700'
              }
            >
              {activeReminders.length === 0 ? (
                <BellRing size={16} />
              ) : activeReminders.length === 1 ? (
                (() => {
                  const r = activeReminders[0]
                  const paused = isPausedToday(r, reminderNow)
                  return (
                    <>
                      <span className={`text-sm leading-none ${paused ? 'opacity-55' : ''}`}>{r.icon}</span>
                      <span className={`hidden max-w-[92px] truncate font-medium lg:inline ${paused ? 'opacity-60' : ''}`}>{r.title}</span>
                      <span className="tabular-nums opacity-80">{paused ? '休' : formatCountdown(r.next_fire_at, reminderNow, true)}</span>
                      <ChevronDown size={12} className={`hidden opacity-70 transition-transform duration-200 sm:inline ${reminderMenuOpen ? 'rotate-180' : ''}`} />
                    </>
                  )
                })()
              ) : (
                <>
                  {activeReminders.slice(0, 3).map((r, idx) => {
                    const paused = isPausedToday(r, reminderNow)
                    const label = paused ? '休' : formatCountdown(r.next_fire_at, reminderNow, true)
                    return (
                      <span
                        key={r.id}
                        title={`${r.title} · ${paused ? '今日已暂停，下次 ' : '下次 '}${formatClockTime(r.next_fire_at, reminderNow)}`}
                        className={`items-center gap-1 ${idx === 0 ? 'inline-flex' : 'hidden sm:inline-flex'} ${paused ? 'opacity-55' : ''}`}
                      >
                        {idx > 0 && <span aria-hidden="true" className="mr-0.5 h-3 w-px bg-current opacity-20" />}
                        <span className="text-sm leading-none">{r.icon}</span>
                        <span className="tabular-nums font-medium">{label}</span>
                      </span>
                    )
                  })}
                  <span className="rounded-full bg-amber-500/15 px-1 text-[10px] font-medium tabular-nums sm:hidden">
                    +{activeReminders.length - 1}
                  </span>
                  {activeReminders.length > 3 && (
                    <span className="hidden rounded-full bg-amber-500/15 px-1 text-[10px] font-medium tabular-nums sm:inline">
                      +{activeReminders.length - 3}
                    </span>
                  )}
                  <ChevronDown size={12} className={`hidden opacity-70 transition-transform duration-200 sm:inline ${reminderMenuOpen ? 'rotate-180' : ''}`} />
                </>
              )}
            </button>
            {reminderMenuOpen && (
              <ReminderPopover
                reminders={reminders}
                onToggle={(r) => void toggleReminder(r)}
                onSnooze={(r, m) => void snoozeReminder(r, m)}
                onPauseToday={(r, paused) => void pauseTodayReminder(r, paused)}
                onAddPreset={(input) => void addReminderPreset(input)}
                onEdit={(r) => openReminders(r.id)}
                onOpenManage={() => openReminders(null)}
                onOpenNotifySettings={() => {
                  setReminderMenuOpen(false)
                  openAccount('notifications')
                }}
                onClose={() => setReminderMenuOpen(false)}
              />
            )}
          </div>
          {(moreOpen || userOpen) && !canHover && <div className="fixed inset-0 z-40" onClick={() => (setMoreOpen(false), setUserOpen(false))} />}
          <div className="relative" onMouseLeave={canHover ? () => setMoreOpen(false) : undefined}>
            <button onClick={(e) => (e.stopPropagation(), setMoreOpen((v) => !v))} title="更多" className="btn-press flex h-9 w-9 items-center justify-center rounded-full text-gray-400 hover:bg-black/5 hover:text-gray-700">
              <MoreHorizontal size={16} />
            </button>
            {moreOpen && (
              <div className="menu-pop-in absolute right-0 top-full z-50 flex w-36 flex-col gap-0.5 rounded-xl bg-white p-1.5 text-xs text-gray-700 shadow-lg ring-1 ring-black/5">
                {(
                  [
                    ['定期提醒', () => openReminders(null)],
                    ['新建列', () => setAdding(true)],
                    ['管理标签', () => setTagsOpen(true)],
                    ['归档记录', () => setArchiveOpen(true)],
                  ] as [string, () => void][]
                ).map(([label, fn]) => (
                  <button key={label} className="rounded px-2.5 py-2 text-left hover:bg-gray-100" onClick={() => (setMoreOpen(false), fn())}>
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            onClick={() => setCaptureOpen(true)}
            title="新建便签（Alt + Space）"
            className="btn-press hidden h-9 items-center gap-1 rounded-full bg-amber-400 px-3 text-xs text-amber-900 shadow hover:bg-amber-300 md:flex md:py-1.5"
          >
            <Plus size={16} />
            <span className="max-sm:hidden">新建便签</span>
            <kbd className="ml-1 hidden rounded bg-black/10 px-1 font-sans text-[10px] text-amber-900/60 max-lg:hidden">Alt+Space</kbd>
          </button>
          <div className="relative" onMouseLeave={canHover ? () => setUserOpen(false) : undefined}>
            <button onClick={(e) => (e.stopPropagation(), setUserOpen((v) => !v))} className="btn-press flex h-9 items-center gap-1 rounded-full bg-black/10 px-2 text-xs text-gray-600 hover:bg-black/15">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-amber-400 text-[10px] font-bold text-amber-900">
                {(user?.username ?? '?').slice(0, 1).toUpperCase()}
              </span>
              <span className="max-sm:hidden">{user?.username}</span>
              <ChevronDown size={12} className={`transition-transform duration-200 max-sm:hidden ${userOpen ? 'rotate-180' : ''}`} />
            </button>
            {userOpen && (
              <div className="menu-pop-in absolute right-0 top-full z-50 flex w-44 flex-col gap-0.5 rounded-xl bg-white p-1.5 text-xs text-gray-700 shadow-lg ring-1 ring-black/5">
                <button className="rounded px-2.5 py-2 text-left hover:bg-gray-100" onClick={() => openAccount('account')}>
                  账号设置
                </button>
                <button className="rounded px-2.5 py-2 text-left hover:bg-gray-100" onClick={() => openAccount('notifications')}>
                  通知提醒
                </button>
                <button className="rounded px-2.5 py-2 text-left hover:bg-gray-100" onClick={() => openAccount('api')}>
                  API 管理
                </button>
                {user?.role === 'admin' && <button className="rounded px-2.5 py-2 text-left hover:bg-gray-100" onClick={() => openAccount('users')}>
                  用户管理
                </button>}
                <div className="my-1 border-t border-gray-100" />
                <button className="rounded px-2.5 py-2 text-left text-red-500 hover:bg-red-50" onClick={logout}>
                  退出登录
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className={`min-h-0 flex-1 overflow-y-hidden pb-[max(calc(env(safe-area-inset-bottom)+0.5rem),1rem)] ${mobile ? 'overflow-x-hidden px-4' : 'board-scroll-x overflow-x-auto'}`}>
        <div
          className={`mx-auto h-full w-full ${mobile ? 'min-w-0' : ''}`}
          style={!mobile && desktopMinWidth ? { minWidth: `${desktopMinWidth}px`, maxWidth: desktopMaxWidth ? `${desktopMaxWidth}px` : undefined } : undefined}
        >
        {columns.length === 0 ? (
          <div className="flex flex-col items-center gap-5 pt-[18vh] text-gray-400">
            <div className="note h-20 w-20 rotate-3 rounded-[3px] bg-[#FEF3C7] shadow-md" />
            <p className="text-sm">还没有便签</p>
          </div>
        ) : mobile ? (
          <MobileBoardPager
            board={board}
            activeColumnId={activeColumn.column.id}
            draggingNote={!!dragNote}
            onSelectColumn={(id) => (q ? setSearchTab(id) : setTab(id))}
            onTabDragOver={(id) => {
              setTarget(id)
              if (tabHoverColumn.current === id) return
              clearTimeout(tabHoverTimer.current)
              tabHoverColumn.current = id
              tabHoverTimer.current = setTimeout(() => {
                if (q) setSearchTab(id)
                else setTab(id)
              }, 450)
            }}
            onTabDragLeave={(id) => {
              if (tabHoverColumn.current !== id) return
              clearTimeout(tabHoverTimer.current)
              tabHoverColumn.current = null
            }}
            onTabDrop={(c, e) => {
              clearTimeout(tabHoverTimer.current)
              tabHoverColumn.current = null
              dropIn(c)(e)
            }}
            renderColumn={renderColumn}
          />
        ) : (
          <div className="flex h-full w-full items-stretch gap-4 px-4 lg:px-5">
            {board.map(renderColumn)}
            {adding && (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  const name = new FormData(e.currentTarget).get('name')?.toString().trim()
                  if (name) void addColumn(name)
                }}
                className="composer-in flex h-full min-w-[300px] max-w-[500px] flex-1 flex-col gap-2 rounded-xl bg-white/40 p-3"
              >
                <input
                  autoFocus
                  name="name"
                  maxLength={20}
                  placeholder="列名称"
                  className="rounded-lg border-0 bg-white px-3 py-2 text-sm text-gray-700 shadow-sm outline-none ring-1 ring-gray-200 focus:ring-amber-400"
                  onKeyDown={(e) => e.key === 'Escape' && setAdding(false)}
                />
                <div className="flex gap-2">
                  <button type="submit" className="confirm-btn bg-amber-400 text-amber-900 hover:bg-amber-300">
                    确定
                  </button>
                  <button type="button" className="confirm-btn bg-black/5 text-gray-500 hover:bg-black/10" onClick={() => setAdding(false)}>
                    取消
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
        </div>
      </main>

      <button
        onClick={() => {
          if (q) {
            setTab(activeColumn?.column.id)
            setQuery('')
          }
          void create(activeColumn?.column.id)
        }}
        aria-label="新建便签"
        className="fixed bottom-[calc(env(safe-area-inset-bottom)+1.25rem)] right-5 z-10 flex h-14 w-14 items-center justify-center rounded-full bg-amber-400 text-amber-900 shadow-lg shadow-amber-500/30 transition hover:bg-amber-300 active:scale-95 md:hidden"
      >
        <Plus size={26} />
      </button>

      {archiveOpen && <ArchiveModal columns={columns} onClose={() => setArchiveOpen(false)} onRestore={restoreNote} />}
      {accountOpen && user && (
        <AccountModal key={accountTab} user={user} columns={columns} initialTab={accountTab} preferences={preferences} onPreferencesChange={updatePreferences} onNotifySettingsChange={setNotifySettings} beforeBackup={beforeBackup} onDataImported={dataImported} onClose={() => setAccountOpen(false)} />
      )}
      {remindersOpen && (
        <RemindersModal
          reminders={reminders}
          notifySettings={notifySettings}
          initialEditId={reminderEditId}
          onChange={setReminders}
          onOpenNotifySettings={() => {
            setRemindersOpen(false)
            setReminderEditId(null)
            openAccount('notifications')
          }}
          onClose={() => {
            setRemindersOpen(false)
            setReminderEditId(null)
          }}
        />
      )}

      <ReminderAlertStack
        alerts={reminderAlerts}
        onDismiss={(key) => setReminderAlerts((list) => list.filter((item) => item.key !== key))}
        onSnooze={(alert, minutes) => {
          setReminderAlerts((list) => list.filter((item) => item.key !== alert.key))
          void snoozeReminder(alert.reminder, minutes)
        }}
        onPauseToday={(alert) => {
          setReminderAlerts((list) => list.filter((item) => item.key !== alert.key))
          void pauseTodayReminder(alert.reminder, true)
        }}
      />

      {toastState && <ToastBar key={toastState.key} msg={toastState.msg} undo={toastState.undo} onDone={() => setToastState(null)} />}
      {tagsOpen && <TagsModal tags={tags} onChange={saveTags} onClose={() => setTagsOpen(false)} />}
      {captureOpen && (
        <QuickCapture columns={columns} groups={groups} initialColumn={mobile ? activeColumn?.column.id : undefined}
          onClose={() => setCaptureOpen(false)} onSubmit={create} />
      )}
    </div>
  )
}
