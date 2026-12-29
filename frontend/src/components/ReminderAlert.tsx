import { Clock, Pause, X } from 'lucide-react'
import type { RecurringReminder } from '../types'

export interface ActiveReminderAlert {
  key: string
  reminder: RecurringReminder
}

interface Props {
  alerts: ActiveReminderAlert[]
  onDismiss: (key: string) => void
  onSnooze: (alert: ActiveReminderAlert, minutes: number) => void
  onPauseToday: (alert: ActiveReminderAlert) => void
}

export function ReminderAlertStack({ alerts, onDismiss, onSnooze, onPauseToday }: Props) {
  if (!alerts.length) return null

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed bottom-[calc(env(safe-area-inset-bottom)+5.25rem)] right-4 z-[65] flex w-[min(340px,calc(100vw-2rem))] flex-col gap-2 md:bottom-5 md:right-5"
    >
      {alerts.map((alert) => {
        const { reminder } = alert
        return (
          <div
            key={alert.key}
            className="reminder-alert popover-in pointer-events-auto rounded-2xl bg-white p-3.5 text-gray-800 shadow-2xl ring-1 ring-amber-400/50"
          >
            <div className="flex items-start gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-400/20 text-lg">
                {reminder.icon}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-sm font-semibold text-gray-800">{reminder.title}</p>
                  <button
                    type="button"
                    aria-label="关闭提醒"
                    onClick={() => onDismiss(alert.key)}
                    className="rounded-md p-0.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                  >
                    <X size={14} />
                  </button>
                </div>
                <p className="mt-0.5 text-xs leading-relaxed text-gray-500">
                  {reminder.message || '定期提醒时间到啦'}
                </p>
              </div>
            </div>

            <div className="mt-3 flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => onPauseToday(alert)}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] text-gray-500 hover:bg-gray-100"
              >
                <Pause size={11} />今日暂停
              </button>
              <button
                type="button"
                onClick={() => onSnooze(alert, 10)}
                className="inline-flex items-center gap-1 rounded-lg bg-gray-100 px-2.5 py-1.5 text-[11px] font-medium text-gray-700 hover:bg-gray-200"
              >
                <Clock size={11} />10 分钟后
              </button>
              <button
                type="button"
                onClick={() => onDismiss(alert.key)}
                className="btn-press rounded-lg bg-amber-400 px-3 py-1.5 text-[11px] font-medium text-amber-950 hover:bg-amber-300"
              >
                知道了
              </button>
            </div>
          </div>
        )
      })}
    </div>
  )
}
