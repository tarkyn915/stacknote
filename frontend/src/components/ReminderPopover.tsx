import { BellOff, Clock, ExternalLink, Pause, Pencil, Play, Plus, SlidersHorizontal } from 'lucide-react'
import { useEffect, useState } from 'react'
import { REMINDER_PRESETS, formatClockTime, formatCountdown, isPausedToday } from '../lib/reminders'
import type { RecurringReminder, RecurringReminderInput } from '../types'

interface Props {
  reminders: RecurringReminder[]
  onToggle: (reminder: RecurringReminder) => void
  onSnooze: (reminder: RecurringReminder, minutes?: number) => void
  onPauseToday: (reminder: RecurringReminder, paused: boolean) => void
  onAddPreset: (input: RecurringReminderInput) => void
  onEdit: (reminder: RecurringReminder) => void
  onOpenManage: () => void
  onOpenNotifySettings: () => void
  onClose: () => void
}

export function ReminderPopover({
  reminders,
  onToggle,
  onSnooze,
  onPauseToday,
  onAddPreset,
  onEdit,
  onOpenManage,
  onOpenNotifySettings,
  onClose,
}: Props) {
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const enabledCount = reminders.filter((r) => r.enabled).length

  return (
    <>
      <div className="fixed inset-0 z-40" onMouseDown={onClose} />
      <div
        role="dialog"
        aria-label="定期提醒快捷面板"
        className="reminder-popover menu-pop-in fixed inset-x-3 top-[calc(env(safe-area-inset-top)+3.5rem)] z-50 flex max-h-[min(70dvh,480px)] flex-col overflow-hidden rounded-2xl bg-white text-xs text-gray-700 shadow-2xl ring-1 ring-black/10 md:absolute md:inset-x-auto md:right-0 md:top-full md:mt-2 md:w-[340px]"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-gray-100 px-3.5 py-2.5">
          <div className="flex items-center gap-2">
            <span className="font-medium text-gray-800">定期提醒</span>
            {reminders.length > 0 && (
              <span className="rounded-full bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-amber-700 dark:text-amber-300">
                {enabledCount}/{reminders.length} 开启
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onOpenManage}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-amber-600 hover:bg-amber-400/15"
          >
            <SlidersHorizontal size={11} />管理全部
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
          {reminders.length === 0 ? (
            <div className="space-y-2.5 px-1 py-2">
              <p className="text-[11px] text-gray-400">一键启用常用健康提醒，支持桌面弹窗与 Server酱 推送：</p>
              <div className="grid grid-cols-3 gap-1.5">
                {REMINDER_PRESETS.map((preset) => {
                  const sample = preset.input()
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => onAddPreset(sample)}
                      className="reminder-preset-btn flex flex-col items-start gap-1 rounded-xl bg-gray-50 p-2 text-left ring-1 ring-black/5 transition hover:ring-amber-400"
                    >
                      <span className="text-base leading-none">{sample.icon}</span>
                      <span className="font-medium text-gray-800">{preset.label}</span>
                      <span className="text-[10px] text-gray-400">{preset.hint}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          ) : (
            <div className="space-y-1.5">
              {reminders.map((r) => {
                const paused = isPausedToday(r, nowMs)
                return (
                  <div
                    key={r.id}
                    className={`reminder-pop-item rounded-xl px-2.5 py-2 transition ${
                      r.enabled ? 'bg-gray-50' : 'bg-gray-50/60 opacity-65'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onEdit(r)}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        title="点击编辑规则"
                      >
                        <span className="shrink-0 text-base leading-none">{r.icon}</span>
                        <span className="truncate font-medium text-gray-800">{r.title}</span>
                      </button>
                      <button
                        type="button"
                        aria-label={r.enabled ? `关闭${r.title}` : `开启${r.title}`}
                        onClick={() => onToggle(r)}
                        className={`relative h-4 w-7 shrink-0 rounded-full transition-colors ${
                          r.enabled ? 'bg-amber-400' : 'bg-gray-300'
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 h-3 w-3 rounded-full bg-white shadow transition-transform ${
                            r.enabled ? 'left-[14px]' : 'left-0.5'
                          }`}
                        />
                      </button>
                    </div>

                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px]">
                      <span className="inline-flex min-w-0 items-center gap-1 truncate tabular-nums text-gray-500">
                        {!r.enabled ? (
                          <>
                            <BellOff size={11} className="shrink-0" />
                            已关闭
                          </>
                        ) : paused ? (
                          <>
                            <Pause size={11} className="shrink-0 text-amber-500" />
                            今日暂停 · {formatClockTime(r.next_fire_at, nowMs)}
                          </>
                        ) : (
                          <>
                            <Clock size={11} className="shrink-0 text-amber-500" />
                            {formatClockTime(r.next_fire_at, nowMs)} · {formatCountdown(r.next_fire_at, nowMs)}
                          </>
                        )}
                      </span>

                      <div className="flex shrink-0 items-center gap-0.5">
                        {r.enabled && (
                          <>
                            <button
                              type="button"
                              onClick={() => onSnooze(r, 10)}
                              title="延后 10 分钟"
                              className="reminder-pop-action rounded px-1.5 py-0.5 text-[10px] font-medium"
                            >
                              +10m
                            </button>
                            <button
                              type="button"
                              onClick={() => onPauseToday(r, !paused)}
                              title={paused ? '恢复今日提醒' : '今天暂停'}
                              className="reminder-pop-action flex h-5 w-5 items-center justify-center rounded"
                            >
                              {paused ? <Play size={10} /> : <Pause size={10} />}
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => onEdit(r)}
                          title="编辑规则"
                          className="reminder-pop-action flex h-5 w-5 items-center justify-center rounded"
                        >
                          <Pencil size={10} />
                        </button>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-gray-100 px-3 py-2 text-[11px]">
          <button
            type="button"
            onClick={onOpenNotifySettings}
            className="inline-flex items-center gap-1 text-gray-400 hover:text-gray-700"
          >
            通知通道<ExternalLink size={10} />
          </button>
          <button
            type="button"
            onClick={onOpenManage}
            className="inline-flex items-center gap-1 rounded-lg bg-amber-400 px-2.5 py-1 font-medium text-amber-950 hover:bg-amber-300"
          >
            <Plus size={12} />新建 / 管理
          </button>
        </div>
      </div>
    </>
  )
}
