import { Bell, BellOff, Clock, ExternalLink, Pause, Play, Plus, Send, Trash2, X } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { api } from '../lib/api'
import { playReminderChime, showLocalNotification } from '../lib/notify'
import {
  CHANNEL_META,
  ICON_OPTIONS,
  INTERVAL_PRESETS,
  REMINDER_PRESETS,
  browserTimezone,
  formatClockTime,
  formatCountdown,
  formatScheduleSummary,
  isPausedToday,
} from '../lib/reminders'
import { toast } from '../lib/toast'
import type { NotificationSettings, RecurringChannel, RecurringMode, RecurringReminder, RecurringReminderInput } from '../types'
import { Modal } from './Modal'

interface Props {
  reminders: RecurringReminder[]
  notifySettings: NotificationSettings | null
  initialEditId?: number | null
  onChange: (next: RecurringReminder[]) => void
  onOpenNotifySettings: () => void
  onClose: () => void
}

interface Draft {
  id: number | null
  icon: string
  title: string
  message: string
  enabled: boolean
  mode: RecurringMode
  interval_minutes: number
  fixed_times: string[]
  newTime: string
  active_start: string
  active_end: string
  useQuiet: boolean
  quiet_start: string
  quiet_end: string
  weekdays: number[]
  channel: RecurringChannel
  pin_to_board: boolean
}

const WEEKDAYS = [
  { value: 1, label: '一' },
  { value: 2, label: '二' },
  { value: 3, label: '三' },
  { value: 4, label: '四' },
  { value: 5, label: '五' },
  { value: 6, label: '六' },
  { value: 7, label: '日' },
]

const emptyDraft = (): Draft => ({
  id: null,
  icon: '💧',
  title: '',
  message: '',
  enabled: true,
  mode: 'interval',
  interval_minutes: 60,
  fixed_times: ['10:00', '15:00'],
  newTime: '11:00',
  active_start: '09:00',
  active_end: '18:30',
  useQuiet: true,
  quiet_start: '12:00',
  quiet_end: '13:30',
  weekdays: [1, 2, 3, 4, 5],
  channel: 'all',
  pin_to_board: true,
})

const draftFromReminder = (r: RecurringReminder): Draft => ({
  id: r.id,
  icon: r.icon || '⏰',
  title: r.title,
  message: r.message,
  enabled: r.enabled,
  mode: r.mode,
  interval_minutes: r.interval_minutes,
  fixed_times: r.fixed_times.length ? [...r.fixed_times] : ['10:00', '15:00'],
  newTime: '15:00',
  active_start: r.active_start,
  active_end: r.active_end,
  useQuiet: !!(r.quiet_start && r.quiet_end),
  quiet_start: r.quiet_start || '12:00',
  quiet_end: r.quiet_end || '13:30',
  weekdays: [...r.weekdays],
  channel: r.channel,
  pin_to_board: r.pin_to_board,
})

const field = 'w-full rounded-lg border-0 bg-gray-100 px-3 py-2 text-xs text-gray-800 outline-none ring-1 ring-transparent focus:ring-amber-400'
const submitBtn = 'btn-press rounded-lg bg-amber-400 px-3.5 py-2 text-xs font-medium text-amber-950 hover:bg-amber-300 disabled:opacity-50'

export function RemindersModal({ reminders, notifySettings, initialEditId, onChange, onOpenNotifySettings, onClose }: Props) {
  const [draft, setDraft] = useState<Draft | null>(() => {
    if (!initialEditId) return null
    const found = reminders.find((r) => r.id === initialEditId)
    return found ? draftFromReminder(found) : null
  })
  const [busyId, setBusyId] = useState<number | 'preset' | 'save' | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [])

  const upsertLocal = (item: RecurringReminder) => {
    const exists = reminders.some((r) => r.id === item.id)
    onChange(exists ? reminders.map((r) => (r.id === item.id ? item : r)) : [...reminders, item])
  }

  const addPreset = async (input: RecurringReminderInput) => {
    setBusyId('preset')
    try {
      const created = await api.addReminder(input)
      upsertLocal(created)
      toast(`已启用「${created.title}」`)
    } catch (err) {
      toast(err instanceof Error ? err.message : '添加失败')
    } finally {
      setBusyId(null)
    }
  }

  const toggleEnabled = async (r: RecurringReminder) => {
    setBusyId(r.id)
    try {
      const updated = await api.updateReminder(r.id, { enabled: !r.enabled })
      upsertLocal(updated)
      toast(updated.enabled ? `已开启「${updated.title}」` : `已关闭「${updated.title}」`)
    } catch (err) {
      toast(err instanceof Error ? err.message : '更新失败')
    } finally {
      setBusyId(null)
    }
  }

  const snooze = async (r: RecurringReminder, minutes = 10) => {
    setBusyId(r.id)
    try {
      const updated = await api.snoozeReminder(r.id, minutes)
      upsertLocal(updated)
      toast(`「${updated.title}」已延后 ${minutes} 分钟`)
    } catch (err) {
      toast(err instanceof Error ? err.message : '延后失败')
    } finally {
      setBusyId(null)
    }
  }

  const togglePauseToday = async (r: RecurringReminder) => {
    const paused = !isPausedToday(r, nowMs)
    setBusyId(r.id)
    try {
      const updated = await api.pauseTodayReminder(r.id, paused)
      upsertLocal(updated)
      toast(paused ? `「${updated.title}」今天已暂停，明天自动恢复` : `已恢复「${updated.title}」`)
    } catch (err) {
      toast(err instanceof Error ? err.message : '操作失败')
    } finally {
      setBusyId(null)
    }
  }

  const sendTest = async (r: RecurringReminder) => {
    setBusyId(r.id)
    try {
      if (r.channel !== 'webhook') {
        playReminderChime()
        showLocalNotification(`${r.icon} ${r.title}（测试）`, r.message || '定期提醒工作正常', `stacknote-recurring-local-test-${r.id}-${Date.now()}`)
      }
      const res = await api.testReminder(r.id)
      const parts: string[] = []
      if (r.channel !== 'webhook') parts.push('浏览器提醒已触发')
      if (res.webhook) {
        if (res.webhook.ok) parts.push('外部推送已送达')
        else if (!res.webhook.configured) parts.push('外部推送未配置')
        else parts.push(`外部推送失败：${res.webhook.error ?? '请检查配置'}`)
      }
      toast(parts.join(' · ') || '测试已发送')
    } catch (err) {
      toast(err instanceof Error ? err.message : '测试失败')
    } finally {
      setBusyId(null)
    }
  }

  const remove = async (r: RecurringReminder) => {
    if (!window.confirm(`删除定期提醒「${r.title}」？`)) return
    setBusyId(r.id)
    try {
      await api.removeReminder(r.id)
      onChange(reminders.filter((item) => item.id !== r.id))
      toast(`已删除「${r.title}」`)
    } catch (err) {
      toast(err instanceof Error ? err.message : '删除失败')
    } finally {
      setBusyId(null)
    }
  }

  const saveDraft = async (e: FormEvent) => {
    e.preventDefault()
    if (!draft) return
    const title = draft.title.trim()
    if (!title) return toast('请填写提醒标题')
    if (!draft.weekdays.length) return toast('请至少选择一天')
    if (draft.mode === 'fixed_times' && !draft.fixed_times.length) return toast('请至少添加一个提醒时间点')

    const payload: RecurringReminderInput = {
      icon: draft.icon,
      title,
      message: draft.message.trim(),
      enabled: draft.enabled,
      mode: draft.mode,
      interval_minutes: Math.max(1, Math.min(720, Math.round(draft.interval_minutes || 60))),
      fixed_times: draft.fixed_times,
      active_start: draft.active_start,
      active_end: draft.active_end,
      quiet_start: draft.mode === 'interval' && draft.useQuiet ? draft.quiet_start : null,
      quiet_end: draft.mode === 'interval' && draft.useQuiet ? draft.quiet_end : null,
      weekdays: draft.weekdays,
      timezone: browserTimezone(),
      channel: draft.channel,
      pin_to_board: draft.pin_to_board,
    }

    setBusyId('save')
    try {
      const saved = draft.id
        ? await api.updateReminder(draft.id, payload)
        : await api.addReminder(payload)
      upsertLocal(saved)
      setDraft(null)
      toast(draft.id ? '定期提醒已更新' : `已创建「${saved.title}」`)
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存失败')
    } finally {
      setBusyId(null)
    }
  }

  const webhookActive = !!(notifySettings?.webhook_enabled && notifySettings?.webhook_url)

  return (
    <Modal title={draft ? (draft.id ? '编辑定期提醒' : '新建定期提醒') : '定期提醒'} onClose={onClose}>
      {draft ? (
        <form onSubmit={saveDraft} className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-xs text-gray-600">
          <div className="space-y-2">
            <span className="block font-medium text-gray-800">图标与名称</span>
            <div className="flex flex-wrap gap-1.5">
              {ICON_OPTIONS.map((ic) => (
                <button
                  key={ic}
                  type="button"
                  onClick={() => setDraft((d) => (d ? { ...d, icon: ic } : d))}
                  className={`flex h-8 w-8 items-center justify-center rounded-lg text-base transition-colors ${
                    draft.icon === ic ? 'bg-amber-400/25 ring-1 ring-amber-400' : 'bg-gray-100 hover:bg-gray-200'
                  }`}
                >
                  {ic}
                </button>
              ))}
            </div>
            <input
              className={field}
              required
              maxLength={40}
              placeholder="例如：喝水提醒、起立走两步"
              value={draft.title}
              onChange={(e) => setDraft((d) => (d ? { ...d, title: e.target.value } : d))}
            />
            <input
              className={field}
              maxLength={200}
              placeholder="提示文案（可选，例如：喝一杯温水，放松一下眼睛）"
              value={draft.message}
              onChange={(e) => setDraft((d) => (d ? { ...d, message: e.target.value } : d))}
            />
          </div>

          <div className="space-y-2.5 border-t border-gray-100 pt-3.5">
            <span className="block font-medium text-gray-800">提醒方式</span>
            <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-gray-100 p-1">
              {([
                ['interval', '按间隔循环（推荐）'],
                ['fixed_times', '固定时间点'],
              ] as [RecurringMode, string][]).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setDraft((d) => (d ? { ...d, mode } : d))}
                  className={`rounded-lg py-1.5 text-xs font-medium transition-colors ${
                    draft.mode === mode ? 'bg-white text-gray-800 shadow-sm' : 'text-gray-500 hover:text-gray-700'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {draft.mode === 'interval' ? (
              <div className="space-y-3 pt-1">
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span>提醒间隔</span>
                    <span className="text-[11px] font-medium text-amber-600">每 {draft.interval_minutes} 分钟</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {INTERVAL_PRESETS.map((mins) => (
                      <button
                        key={mins}
                        type="button"
                        onClick={() => setDraft((d) => (d ? { ...d, interval_minutes: mins } : d))}
                        className={`rounded-lg px-2.5 py-1 text-[11px] transition-colors ${
                          draft.interval_minutes === mins
                            ? 'bg-amber-400 font-medium text-amber-950'
                            : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                        }`}
                      >
                        {mins} 分钟
                      </button>
                    ))}
                    <label className="flex items-center gap-1 rounded-lg bg-gray-100 px-2 py-1 text-[11px]">
                      <span>自定义</span>
                      <input
                        type="number"
                        min={1}
                        max={720}
                        value={draft.interval_minutes}
                        onChange={(e) => setDraft((d) => (d ? { ...d, interval_minutes: Number(e.target.value) || 1 } : d))}
                        className="w-11 bg-transparent text-center font-medium text-gray-800 outline-none"
                      />
                      <span>分</span>
                    </label>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="block text-[11px] text-gray-500">每日开始时间</span>
                    <input
                      type="time"
                      className={field}
                      value={draft.active_start}
                      onChange={(e) => setDraft((d) => (d ? { ...d, active_start: e.target.value } : d))}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[11px] text-gray-500">每日结束时间</span>
                    <input
                      type="time"
                      className={field}
                      value={draft.active_end}
                      onChange={(e) => setDraft((d) => (d ? { ...d, active_end: e.target.value } : d))}
                    />
                  </label>
                </div>

                <div className="space-y-2 rounded-xl bg-gray-50 p-2.5">
                  <label className="flex cursor-pointer items-center justify-between">
                    <span className="font-medium text-gray-700">午休免打扰</span>
                    <input
                      type="checkbox"
                      checked={draft.useQuiet}
                      onChange={(e) => setDraft((d) => (d ? { ...d, useQuiet: e.target.checked } : d))}
                      className="h-4 w-4 accent-amber-500"
                    />
                  </label>
                  {draft.useQuiet && (
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="time"
                        aria-label="免打扰开始"
                        className={field}
                        value={draft.quiet_start}
                        onChange={(e) => setDraft((d) => (d ? { ...d, quiet_start: e.target.value } : d))}
                      />
                      <input
                        type="time"
                        aria-label="免打扰结束"
                        className={field}
                        value={draft.quiet_end}
                        onChange={(e) => setDraft((d) => (d ? { ...d, quiet_end: e.target.value } : d))}
                      />
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-2.5 pt-1">
                <div className="flex flex-wrap gap-1.5">
                  {draft.fixed_times.map((t) => (
                    <span key={t} className="inline-flex items-center gap-1 rounded-lg bg-amber-400/20 px-2.5 py-1 text-xs font-medium tabular-nums text-amber-800 dark:text-amber-300">
                      {t}
                      <button
                        type="button"
                        aria-label={`移除 ${t}`}
                        onClick={() => setDraft((d) => (d ? { ...d, fixed_times: d.fixed_times.filter((x) => x !== t) } : d))}
                        className="rounded-full p-0.5 hover:bg-black/10"
                      >
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                  {!draft.fixed_times.length && <span className="text-[11px] text-gray-400">尚未添加时间点</span>}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="time"
                    className={`${field} max-w-[140px]`}
                    value={draft.newTime}
                    onChange={(e) => setDraft((d) => (d ? { ...d, newTime: e.target.value } : d))}
                  />
                  <button
                    type="button"
                    className="rounded-lg bg-gray-100 px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-200"
                    onClick={() => {
                      if (!draft.newTime) return
                      setDraft((d) => {
                        if (!d || d.fixed_times.includes(d.newTime)) return d
                        return { ...d, fixed_times: [...d.fixed_times, d.newTime].sort() }
                      })
                    }}
                  >
                    + 添加时间点
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="space-y-2 border-t border-gray-100 pt-3.5">
            <div className="flex items-center justify-between">
              <span className="font-medium text-gray-800">重复日期</span>
              <div className="flex items-center gap-1.5 text-[11px]">
                <button type="button" className="rounded px-1.5 py-0.5 text-gray-500 hover:bg-gray-100" onClick={() => setDraft((d) => (d ? { ...d, weekdays: [1, 2, 3, 4, 5] } : d))}>工作日</button>
                <button type="button" className="rounded px-1.5 py-0.5 text-gray-500 hover:bg-gray-100" onClick={() => setDraft((d) => (d ? { ...d, weekdays: [1, 2, 3, 4, 5, 6, 7] } : d))}>每天</button>
                <button type="button" className="rounded px-1.5 py-0.5 text-gray-500 hover:bg-gray-100" onClick={() => setDraft((d) => (d ? { ...d, weekdays: [6, 7] } : d))}>周末</button>
              </div>
            </div>
            <div className="grid grid-cols-7 gap-1.5">
              {WEEKDAYS.map((day) => {
                const active = draft.weekdays.includes(day.value)
                return (
                  <button
                    key={day.value}
                    type="button"
                    onClick={() => setDraft((d) => {
                      if (!d) return d
                      const next = active ? d.weekdays.filter((v) => v !== day.value) : [...d.weekdays, day.value].sort((a, b) => a - b)
                      return { ...d, weekdays: next }
                    })}
                    className={`rounded-lg py-1.5 text-center text-xs font-medium transition-colors ${
                      active ? 'bg-amber-400 text-amber-950' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
                    }`}
                  >
                    周{day.label}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="space-y-2 border-t border-gray-100 pt-3.5">
            <span className="block font-medium text-gray-800">提醒通道</span>
            <div className="space-y-1.5">
              {(['all', 'browser', 'webhook'] as RecurringChannel[]).map((ch) => (
                <label
                  key={ch}
                  className={`flex cursor-pointer items-start gap-2.5 rounded-xl p-2.5 ring-1 transition-colors ${
                    draft.channel === ch ? 'bg-amber-400/10 ring-amber-400' : 'bg-gray-50 ring-transparent hover:ring-gray-200'
                  }`}
                >
                  <input
                    type="radio"
                    name="channel"
                    checked={draft.channel === ch}
                    onChange={() => setDraft((d) => (d ? { ...d, channel: ch } : d))}
                    className="mt-0.5 accent-amber-500"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-gray-800">{CHANNEL_META[ch].label}</span>
                    <span className="mt-0.5 block text-[11px] text-gray-400">{CHANNEL_META[ch].desc}</span>
                  </span>
                </label>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-gray-100 pt-3">
            <button
              type="button"
              className="rounded-lg px-3 py-2 text-xs text-gray-500 hover:bg-gray-100"
              onClick={() => setDraft(null)}
            >
              返回列表
            </button>
            <button type="submit" disabled={busyId === 'save'} className={submitBtn}>
              {busyId === 'save' ? '保存中…' : draft.id ? '保存修改' : '创建提醒'}
            </button>
          </div>
        </form>
      ) : (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-xs text-gray-600">
          {/* Quick templates */}
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-gray-800">一键添加常用提醒</span>
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded-lg bg-amber-400 px-2.5 py-1 text-[11px] font-medium text-amber-950 hover:bg-amber-300"
                onClick={() => setDraft(emptyDraft())}
              >
                <Plus size={12} />自定义提醒
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {REMINDER_PRESETS.map((preset) => {
                const sample = preset.input()
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={busyId === 'preset'}
                    onClick={() => void addPreset(sample)}
                    className="reminder-preset-btn flex flex-col items-start gap-1 rounded-xl bg-gray-50 p-2.5 text-left ring-1 ring-black/5 transition hover:ring-amber-400 disabled:opacity-50"
                  >
                    <span className="text-base leading-none">{sample.icon}</span>
                    <span className="font-medium text-gray-800">{preset.label}</span>
                    <span className="text-[10px] text-gray-400">{preset.hint}</span>
                  </button>
                )
              })}
            </div>
          </section>

          {/* External channel status bar */}
          <div className="flex items-center justify-between gap-2 rounded-xl bg-gray-50 px-3 py-2 text-[11px]">
            <span className="text-gray-500">
              {webhookActive
                ? '已接入外部推送通道（Server酱 / Webhook），定期提醒可直接同步推送到手机。'
                : '外部推送（Server酱 / Bark 等）尚未启用，当前仅通过网页与浏览器通知提醒。'}
            </span>
            <button
              type="button"
              onClick={onOpenNotifySettings}
              className="inline-flex shrink-0 items-center gap-1 font-medium text-amber-600 hover:text-amber-500"
            >
              通知设置<ExternalLink size={11} />
            </button>
          </div>

          {/* Reminders list */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="font-medium text-gray-800">我的定期提醒 · {reminders.length}</h3>
              <span className="text-[10px] text-gray-400">按本地时区（{browserTimezone()}）自动避开非活跃时段</span>
            </div>

            {reminders.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-gray-200 py-10 text-center text-gray-400">
                <Bell size={20} className="mx-auto mb-2 opacity-40" />
                <p>还没有定期提醒</p>
                <p className="mt-1 text-[11px]">点击上方「喝水提醒」或「起立走两步」即可一键启用</p>
              </div>
            ) : (
              <div className="space-y-2">
                {reminders.map((r) => {
                  const paused = isPausedToday(r, nowMs)
                  const busy = busyId === r.id
                  return (
                    <div
                      key={r.id}
                      className={`reminder-list-item rounded-xl p-3 ring-1 transition ${
                        r.enabled ? 'bg-gray-50 ring-black/5' : 'bg-gray-50/60 opacity-70 ring-black/5'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 flex-1 items-start gap-2.5">
                          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-400/15 text-base">
                            {r.icon}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate font-medium text-gray-800">{r.title}</span>
                              <span className="rounded-full bg-black/5 px-1.5 py-0.5 text-[10px] text-gray-500">
                                {CHANNEL_META[r.channel].short}
                              </span>
                            </div>
                            {r.message && <p className="mt-0.5 truncate text-[11px] text-gray-500">{r.message}</p>}
                            <p className="mt-1 text-[10px] text-gray-400">{formatScheduleSummary(r)}</p>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={busy}
                          aria-label={r.enabled ? '关闭提醒' : '开启提醒'}
                          onClick={() => void toggleEnabled(r)}
                          className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors ${
                            r.enabled ? 'bg-amber-400' : 'bg-gray-300'
                          }`}
                        >
                          <span
                            className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
                              r.enabled ? 'left-[18px]' : 'left-0.5'
                            }`}
                          />
                        </button>
                      </div>

                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-black/5 pt-2 text-[11px]">
                        <span className="inline-flex items-center gap-1 tabular-nums text-gray-500">
                          {r.enabled ? (
                            paused ? (
                              <>
                                <Pause size={11} className="text-amber-500" />
                                今日已暂停 · 下次 {formatClockTime(r.next_fire_at, nowMs)}
                              </>
                            ) : (
                              <>
                                <Clock size={11} className="text-amber-500" />
                                下次 {formatClockTime(r.next_fire_at, nowMs)}（{formatCountdown(r.next_fire_at, nowMs)}）
                              </>
                            )
                          ) : (
                            <>
                              <BellOff size={11} />
                              已关闭
                            </>
                          )}
                        </span>

                        <div className="flex flex-wrap items-center gap-1">
                          {r.enabled && (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void snooze(r, 10)}
                                className="rounded-md px-2 py-1 text-gray-600 hover:bg-black/5"
                                title="从现在起延后 10 分钟再提醒"
                              >
                                +10分
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void togglePauseToday(r)}
                                className="inline-flex items-center gap-0.5 rounded-md px-2 py-1 text-gray-600 hover:bg-black/5"
                              >
                                {paused ? <><Play size={10} />恢复</> : <><Pause size={10} />暂停今日</>}
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void sendTest(r)}
                            className="inline-flex items-center gap-0.5 rounded-md px-2 py-1 text-gray-600 hover:bg-black/5"
                            title="立即测试发送"
                          >
                            <Send size={10} />测试
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setDraft(draftFromReminder(r))}
                            className="rounded-md px-2 py-1 text-gray-600 hover:bg-black/5"
                          >
                            编辑
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            aria-label="删除"
                            onClick={() => void remove(r)}
                            className="rounded-md p-1 text-gray-400 hover:bg-red-500/10 hover:text-red-500"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </section>
        </div>
      )}
    </Modal>
  )
}
