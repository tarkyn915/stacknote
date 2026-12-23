import { ArrowRight, Calendar, ChevronLeft, ChevronRight, Clock, X } from 'lucide-react'
import { createPortal } from 'react-dom'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { formatRange, parseTime } from '../lib/time'
import { EMPTY_SCHEDULE, type NoteSchedule } from '../types'

type Slot = 'start' | 'end'

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']
const HOURS = Array.from({ length: 24 }, (_, i) => i)
const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5)

const pad = (n: number) => String(n).padStart(2, '0')

const toDate = (iso: string | null | undefined): Date | null => {
  if (!iso) return null
  const d = parseTime(iso)
  return Number.isNaN(d.getTime()) ? null : d
}

const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

const dayKey = (d: Date) => d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate()

const formatSlotValue = (d: Date, now: Date) => {
  const year = d.getFullYear() === now.getFullYear() ? '' : `${d.getFullYear()}-`
  return `${year}${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const defaultStartHM = (day: Date, now: Date): [number, number] => {
  if (!sameDay(day, now)) return [9, 0]
  const totalMin = now.getHours() * 60 + now.getMinutes()
  const rounded = Math.ceil((totalMin + 1) / 30) * 30
  if (rounded >= 24 * 60) return [23, 55]
  return [Math.floor(rounded / 60), rounded % 60]
}

const defaultEndHM = (day: Date, start: Date | null, now: Date): [number, number] => {
  if (start && sameDay(day, start)) {
    const totalMin = start.getHours() * 60 + start.getMinutes() + 60
    if (totalMin >= 24 * 60) return [23, 55]
    return [Math.floor(totalMin / 60), totalMin % 60]
  }
  if (!start && sameDay(day, now)) {
    const totalMin = now.getHours() * 60 + now.getMinutes() + 60
    const rounded = Math.ceil(totalMin / 30) * 30
    if (rounded >= 24 * 60) return [23, 55]
    return [Math.floor(rounded / 60), rounded % 60]
  }
  return [18, 0]
}

interface CalendarCell {
  date: Date
  inMonth: boolean
}

const buildMonthGrid = (year: number, month: number): CalendarCell[] => {
  const first = new Date(year, month, 1)
  const lead = (first.getDay() + 6) % 7 // Monday = 0
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const totalCells = Math.ceil((lead + daysInMonth) / 7) * 7
  const cells: CalendarCell[] = []
  for (let i = 0; i < totalCells; i++) {
    const date = new Date(year, month, 1 - lead + i)
    cells.push({ date, inMonth: date.getMonth() === month })
  }
  return cells
}

interface PopoverProps {
  anchorEl: HTMLElement | null
  value: NoteSchedule
  initialSlot?: Slot
  onApply: (next: NoteSchedule) => void
  onClose: () => void
}

export function SchedulePopover({ anchorEl, value, initialSlot, onApply, onClose }: PopoverProps) {
  const [now] = useState(() => new Date())
  const [start, setStart] = useState<Date | null>(() => toDate(value.start_at))
  const [end, setEnd] = useState<Date | null>(() => toDate(value.scheduled_at))
  const [active, setActive] = useState<Slot>(() => initialSlot ?? (value.start_at || !value.scheduled_at ? 'start' : 'end'))
  const seed = (active === 'start' ? start ?? end : end ?? start) ?? now
  const [view, setView] = useState(() => ({ year: seed.getFullYear(), month: seed.getMonth() }))
  const [narrow, setNarrow] = useState(() => window.innerWidth < 640)
  const [editingField, setEditingField] = useState<{ field: 'hour' | 'minute'; raw: string } | null>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const hourListRef = useRef<HTMLDivElement>(null)
  const minuteListRef = useRef<HTMLDivElement>(null)

  const current = active === 'start' ? start : end
  const hourInput = editingField?.field === 'hour' ? editingField.raw : current ? pad(current.getHours()) : ''
  const minuteInput = editingField?.field === 'minute' ? editingField.raw : current ? pad(current.getMinutes()) : ''

  useEffect(() => {
    const mq = matchMedia('(max-width: 639px)')
    const onChange = () => setNarrow(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  useLayoutEffect(() => {
    const el = popoverRef.current
    if (!el) return
    if (narrow) {
      el.style.left = ''
      el.style.top = ''
      el.style.visibility = ''
      return
    }
    const place = () => {
      const margin = 12
      const rect = el.getBoundingClientRect()
      const anchor = anchorEl?.getBoundingClientRect()
      if (!anchor) {
        el.style.left = `${Math.max(margin, (window.innerWidth - rect.width) / 2)}px`
        el.style.top = `${Math.max(margin, (window.innerHeight - rect.height) / 2)}px`
        el.style.visibility = 'visible'
        return
      }
      const spaceBelow = window.innerHeight - anchor.bottom - margin
      const spaceAbove = anchor.top - margin
      let top = anchor.bottom + 6
      if (spaceBelow < rect.height && spaceAbove > spaceBelow) {
        top = Math.max(margin, anchor.top - rect.height - 6)
      } else if (top + rect.height > window.innerHeight - margin) {
        top = Math.max(margin, window.innerHeight - rect.height - margin)
      }
      let left = anchor.left
      if (left + rect.width > window.innerWidth - margin) {
        left = window.innerWidth - rect.width - margin
      }
      left = Math.max(margin, left)
      el.style.left = `${left}px`
      el.style.top = `${top}px`
      el.style.visibility = 'visible'
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [anchorEl, narrow])

  useEffect(() => {
    const scrollToSelected = (container: HTMLDivElement | null, selector: string) => {
      if (!container) return
      const target = container.querySelector<HTMLElement>(selector)
      if (!target) return
      container.scrollTop = Math.max(0, target.offsetTop - (container.clientHeight - target.clientHeight) / 2)
    }
    const refDate = current ?? (active === 'end' && start ? new Date(start.getTime() + 3600000) : now)
    const h = refDate.getHours()
    const m = Math.floor(refDate.getMinutes() / 5) * 5
    scrollToSelected(hourListRef.current, `[data-hour="${h}"]`)
    scrollToSelected(minuteListRef.current, `[data-minute="${m}"]`)
  }, [active, narrow, current, start, now])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  const cells = useMemo(() => buildMonthGrid(view.year, view.month), [view.year, view.month])
  const invalid = !!(start && end && end.getTime() < start.getTime())
  const todayKey = dayKey(now)
  const startKey = start ? dayKey(start) : null
  const endKey = end ? dayKey(end) : null
  const rangeMin = startKey !== null && endKey !== null ? Math.min(startKey, endKey) : null
  const rangeMax = startKey !== null && endKey !== null ? Math.max(startKey, endKey) : null

  const switchSlot = (slot: Slot) => {
    setActive(slot)
    setEditingField(null)
    const focusDate = slot === 'start' ? start ?? end : end ?? start
    if (focusDate) setView({ year: focusDate.getFullYear(), month: focusDate.getMonth() })
  }

  const pickDay = (date: Date) => {
    if (active === 'start') {
      const [h, m] = start ? [start.getHours(), start.getMinutes()] : defaultStartHM(date, now)
      setStart(new Date(date.getFullYear(), date.getMonth(), date.getDate(), h, m, 0, 0))
    } else {
      const [h, m] = end ? [end.getHours(), end.getMinutes()] : defaultEndHM(date, start, now)
      setEnd(new Date(date.getFullYear(), date.getMonth(), date.getDate(), h, m, 0, 0))
    }
    if (date.getFullYear() !== view.year || date.getMonth() !== view.month) {
      setView({ year: date.getFullYear(), month: date.getMonth() })
    }
  }

  const setTimePart = (hour: number | null, minute: number | null) => {
    const update = (existing: Date | null, fallbackDay: Date, defaultHM: () => [number, number]) => {
      const base = existing ? dayStart(existing) : dayStart(fallbackDay)
      const [dh, dm] = existing ? [existing.getHours(), existing.getMinutes()] : defaultHM()
      const h = hour ?? dh
      const m = minute ?? (existing ? dm : 0)
      return new Date(base.getFullYear(), base.getMonth(), base.getDate(), h, m, 0, 0)
    }
    if (active === 'start') {
      const baseDay = end ? dayStart(end) : dayStart(now)
      setStart((prev) => update(prev, baseDay, () => defaultStartHM(baseDay, now)))
    } else {
      const baseDay = start ? dayStart(start) : dayStart(now)
      setEnd((prev) => update(prev, baseDay, () => defaultEndHM(baseDay, start, now)))
    }
  }

  const commitHourInput = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 2)
    setEditingField({ field: 'hour', raw: digits })
    if (!digits) return
    const n = Number(digits)
    if (n >= 0 && n <= 23) setTimePart(n, null)
  }

  const commitMinuteInput = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 2)
    setEditingField({ field: 'minute', raw: digits })
    if (!digits) return
    const n = Number(digits)
    if (n >= 0 && n <= 59) setTimePart(null, n)
  }

  const shiftMonth = (delta: number) => {
    setView(({ year, month }) => {
      const next = new Date(year, month + delta, 1)
      return { year: next.getFullYear(), month: next.getMonth() }
    })
  }

  const isCurrentMonth = view.year === now.getFullYear() && view.month === now.getMonth()

  const apply = () => {
    if (invalid) return
    onApply({
      start_at: start ? start.toISOString() : null,
      scheduled_at: end ? end.toISOString() : null,
    })
  }

  const clearAll = () => {
    onApply(EMPTY_SCHEDULE)
  }

  const alignEndAfterStart = () => {
    if (!start) return
    setEnd(new Date(start.getTime() + 60 * 60 * 1000))
  }

  return createPortal(
    <>
      <div
        className={`fixed inset-0 z-[75] ${narrow ? 'modal-backdrop-in bg-black/45 backdrop-blur-[2px]' : ''}`}
        onMouseDown={(e) => {
          e.preventDefault()
          e.stopPropagation()
          onClose()
        }}
      />
      <div
        ref={popoverRef}
        role="dialog"
        aria-label="选择任务时间"
        data-schedule-popover="true"
        style={narrow ? undefined : { visibility: 'hidden' }}
        className={
          narrow
            ? 'schedule-popover touch-sheet fixed inset-x-0 bottom-0 z-[80] flex max-h-[88dvh] flex-col rounded-t-2xl bg-white px-3 pb-[calc(env(safe-area-inset-bottom)+12px)] pt-2 text-gray-800 shadow-2xl ring-1 ring-black/10'
            : 'schedule-popover popover-in fixed z-[80] flex w-[388px] max-w-[calc(100vw-24px)] flex-col rounded-2xl bg-white p-3 text-gray-800 shadow-2xl ring-1 ring-black/10'
        }
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        {narrow && <div className="move-sheet-handle mb-2" />}

        {/* Top dual slots: Start -> End */}
        <div className="mb-2.5 flex items-center gap-1.5">
          {([
            { slot: 'start' as const, label: '开始', date: start, clear: () => setStart(null) },
            { slot: 'end' as const, label: '结束', date: end, clear: () => setEnd(null) },
          ]).map((item, idx) => (
            <div key={item.slot} className="contents">
              {idx === 1 && <ArrowRight size={13} className="shrink-0 text-gray-400" />}
              <div
                role="button"
                tabIndex={0}
                data-active={active === item.slot}
                className="schedule-slot flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-1 rounded-xl px-2.5 py-1.5 text-left transition-colors"
                onClick={() => switchSlot(item.slot)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    switchSlot(item.slot)
                  }
                }}
              >
                <div className="min-w-0 flex-1">
                  <div className="text-[10px] leading-tight text-gray-400">{item.label}</div>
                  <div className={`truncate text-xs font-medium tabular-nums ${item.date ? 'text-gray-800' : 'text-gray-400'}`}>
                    {item.date ? formatSlotValue(item.date, now) : '未设置'}
                  </div>
                </div>
                {item.date && (
                  <button
                    type="button"
                    aria-label={`清除${item.label}时间`}
                    className="schedule-slot-clear flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-gray-400 hover:text-gray-700"
                    onClick={(e) => {
                      e.stopPropagation()
                      item.clear()
                    }}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Body: Calendar + Time columns */}
        <div className={`flex min-h-0 flex-1 ${narrow ? 'flex-col gap-3 overflow-y-auto' : 'flex-row gap-3'}`}>
          {/* Calendar panel */}
          <div className="min-w-0 flex-1">
            <div className="mb-1.5 flex items-center justify-between px-0.5">
              <button
                type="button"
                aria-label="上个月"
                className="schedule-nav-btn flex h-7 w-7 items-center justify-center rounded-lg text-gray-500"
                onClick={() => shiftMonth(-1)}
              >
                <ChevronLeft size={15} />
              </button>
              <div className="flex items-center gap-1.5 text-xs font-medium text-gray-700">
                <span className="tabular-nums">{view.year}年 {view.month + 1}月</span>
                {!isCurrentMonth && (
                  <button
                    type="button"
                    className="schedule-today-jump rounded px-1.5 py-0.5 text-[10px] font-normal text-amber-600 hover:bg-amber-400/15"
                    onClick={() => setView({ year: now.getFullYear(), month: now.getMonth() })}
                  >
                    今天
                  </button>
                )}
              </div>
              <button
                type="button"
                aria-label="下个月"
                className="schedule-nav-btn flex h-7 w-7 items-center justify-center rounded-lg text-gray-500"
                onClick={() => shiftMonth(1)}
              >
                <ChevronRight size={15} />
              </button>
            </div>

            <div className="mb-1 grid grid-cols-7 text-center text-[10px] text-gray-400">
              {WEEKDAYS.map((w) => (
                <div key={w} className="py-0.5">{w}</div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-y-0.5">
              {cells.map(({ date, inMonth }) => {
                const k = dayKey(date)
                const isToday = k === todayKey
                const isStart = startKey === k
                const isEnd = endKey === k
                const isEdge = isStart || isEnd
                const inRange = rangeMin !== null && rangeMax !== null && k > rangeMin && k < rangeMax
                const rangeStartEdge = rangeMin !== null && rangeMax !== null && rangeMin !== rangeMax && k === rangeMin
                const rangeEndEdge = rangeMin !== null && rangeMax !== null && rangeMin !== rangeMax && k === rangeMax
                return (
                  <div
                    key={k}
                    className={`schedule-day-cell relative flex items-center justify-center py-0.5 ${
                      inRange ? 'is-in-range' : ''
                    } ${rangeStartEdge ? 'is-range-start' : ''} ${rangeEndEdge ? 'is-range-end' : ''}`}
                  >
                    <button
                      type="button"
                      data-selected={isEdge || undefined}
                      data-today={isToday || undefined}
                      data-outside={!inMonth || undefined}
                      className={`schedule-day relative z-[1] flex items-center justify-center rounded-lg text-xs tabular-nums transition-colors ${
                        narrow ? 'h-9 w-9' : 'h-7 w-7'
                      }`}
                      onClick={() => pickDay(date)}
                    >
                      {date.getDate()}
                    </button>
                  </div>
                )
              })}
            </div>
          </div>

          {/* Time columns */}
          <div className={`schedule-time-panel flex flex-col ${narrow ? 'border-t border-gray-100 pt-2.5' : 'w-[122px] shrink-0 border-l border-gray-100 pl-3'}`}>
            <div className="mb-1.5 flex items-center justify-between gap-1">
              <span className="flex items-center gap-1 text-[11px] text-gray-400">
                <Clock size={11} />
                {active === 'start' ? '开始' : '结束'}
              </span>
              <div className="flex items-center gap-0.5 text-xs tabular-nums">
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="小时"
                  maxLength={2}
                  placeholder="--"
                  value={hourInput}
                  className={`schedule-hm-input rounded px-0.5 py-0.5 text-center text-xs font-medium outline-none ${narrow ? 'w-8' : 'w-6'}`}
                  onFocus={(e) => {
                    setEditingField({ field: 'hour', raw: current ? pad(current.getHours()) : '' })
                    e.currentTarget.select()
                  }}
                  onChange={(e) => commitHourInput(e.target.value)}
                  onBlur={() => setEditingField(null)}
                />
                <span className="text-gray-400">:</span>
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="分钟"
                  maxLength={2}
                  placeholder="--"
                  value={minuteInput}
                  className={`schedule-hm-input rounded px-0.5 py-0.5 text-center text-xs font-medium outline-none ${narrow ? 'w-8' : 'w-6'}`}
                  onFocus={(e) => {
                    setEditingField({ field: 'minute', raw: current ? pad(current.getMinutes()) : '' })
                    e.currentTarget.select()
                  }}
                  onChange={(e) => commitMinuteInput(e.target.value)}
                  onBlur={() => setEditingField(null)}
                />
              </div>
            </div>

            <div className="mb-1 grid grid-cols-2 text-center text-[10px] text-gray-400">
              <span>时</span>
              <span>分</span>
            </div>

            <div className={`grid grid-cols-2 gap-1 ${narrow ? 'h-[132px]' : 'h-[184px]'}`}>
              <div ref={hourListRef} className="schedule-time-col flex flex-col gap-0.5 overflow-y-auto pr-0.5">
                {HOURS.map((h) => {
                  const selected = current?.getHours() === h
                  return (
                    <button
                      key={h}
                      type="button"
                      data-hour={h}
                      data-selected={selected || undefined}
                      className={`schedule-time-opt shrink-0 rounded-md py-1 text-center text-xs tabular-nums transition-colors ${
                        narrow ? 'py-1.5' : 'py-1'
                      }`}
                      onClick={() => setTimePart(h, null)}
                    >
                      {pad(h)}
                    </button>
                  )
                })}
              </div>
              <div ref={minuteListRef} className="schedule-time-col flex flex-col gap-0.5 overflow-y-auto pr-0.5">
                {MINUTES.map((m) => {
                  const selected = current?.getMinutes() === m
                  return (
                    <button
                      key={m}
                      type="button"
                      data-minute={m}
                      data-selected={selected || undefined}
                      className={`schedule-time-opt shrink-0 rounded-md text-center text-xs tabular-nums transition-colors ${
                        narrow ? 'py-1.5' : 'py-1'
                      }`}
                      onClick={() => setTimePart(null, m)}
                    >
                      {pad(m)}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Validation warning */}
        {invalid && (
          <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-500">
            <span>结束时间早于开始时间</span>
            <button
              type="button"
              className="shrink-0 font-medium underline underline-offset-2 hover:opacity-80"
              onClick={alignEndAfterStart}
            >
              顺延 1 小时
            </button>
          </div>
        )}

        {/* Footer */}
        <div className="mt-3 flex items-center justify-between gap-2 border-t border-gray-100 pt-2.5">
          <button
            type="button"
            disabled={!start && !end}
            className="rounded-lg px-2 py-1 text-xs text-gray-400 transition-colors hover:text-red-500 disabled:pointer-events-none disabled:opacity-40"
            onClick={clearAll}
          >
            清除
          </button>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              className="schedule-cancel-btn rounded-lg px-2.5 py-1.5 text-xs text-gray-500 transition-colors"
              onClick={onClose}
            >
              取消
            </button>
            <button
              type="button"
              disabled={invalid}
              className="btn-press rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-medium text-amber-950 hover:bg-amber-300 disabled:opacity-40"
              onClick={apply}
            >
              确定
            </button>
          </div>
        </div>
      </div>
    </>,
    document.body,
  )
}

interface ButtonProps {
  value: NoteSchedule
  onChange: (next: NoteSchedule) => void
  disabled?: boolean
  onOpenChange?: (open: boolean) => void
  onAfterClose?: () => void
}

export function ScheduleButton({ value, onChange, disabled, onOpenChange, onAfterClose }: ButtonProps) {
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null)
  const label = formatRange(value.start_at, value.scheduled_at)

  const close = () => {
    setAnchorEl(null)
    onOpenChange?.(false)
    onAfterClose?.()
  }

  return (
    <div className="inline-flex max-w-full items-center">
      <button
        type="button"
        disabled={disabled}
        data-active={!!label || !!anchorEl}
        title={label ? `时间：${label}` : '设置开始/结束时间'}
        className="schedule-trigger btn-press flex min-w-0 items-center gap-1 rounded-md px-2 py-1 text-xs disabled:opacity-50"
        onClick={(e) => {
          if (anchorEl) {
            close()
          } else {
            setAnchorEl(e.currentTarget)
            onOpenChange?.(true)
          }
        }}
      >
        <Calendar size={12} className="shrink-0" />
        <span className="truncate">{label || '时间'}</span>
      </button>
      {label && !disabled && (
        <button
          type="button"
          aria-label="清除时间"
          title="清除时间"
          className="schedule-trigger-clear -ml-0.5 flex h-6 w-5 shrink-0 items-center justify-center rounded-md text-gray-400 transition-colors hover:text-red-500"
          onClick={(e) => {
            e.stopPropagation()
            onChange(EMPTY_SCHEDULE)
          }}
        >
          <X size={11} />
        </button>
      )}
      {anchorEl && (
        <SchedulePopover
          anchorEl={anchorEl}
          value={value}
          onApply={(next) => {
            onChange(next)
            close()
          }}
          onClose={close}
        />
      )}
    </div>
  )
}
