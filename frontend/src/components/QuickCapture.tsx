import { Send } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { EMPTY_SCHEDULE, type Column, type NoteGroup, type NoteSchedule, type Priority } from '../types'
import { toast, uploadImage } from '../lib/toast'
import { PriorityButton } from './PriorityPicker'
import { ScheduleButton } from './SchedulePicker'

interface Props {
  columns: Column[]
  groups: NoteGroup[]
  initialColumn?: string
  onClose: () => void
  onSubmit: (status: string, text: string, group: string | null, schedule?: NoteSchedule, priority?: Priority | null) => Promise<boolean>
}

export function QuickCapture({ columns, groups, initialColumn, onClose, onSubmit }: Props) {
  const [text, setText] = useState('')
  const [status, setStatus] = useState(initialColumn ?? columns[0]?.id ?? '')
  const [groupId, setGroupId] = useState('')
  const [schedule, setSchedule] = useState<NoteSchedule>(EMPTY_SCHEDULE)
  const [priority, setPriority] = useState<Priority | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [priorityOpen, setPriorityOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const anyPopupOpen = pickerOpen || priorityOpen
  const available = columns.find((column) => column.id === status)?.color === 'green'
    ? [] : groups.filter((group) => group.column_id === status)
  const ref = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    ref.current?.focus()
  }, [])

  const submit = async () => {
    const value = text.trim()
    if (!value || saving) return
    setSaving(true)
    try {
      if (await onSubmit(status, value, groupId || null, schedule.start_at || schedule.scheduled_at ? schedule : undefined, priority)) onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="modal-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]" onMouseDown={(e) => !saving && !anyPopupOpen && e.target === e.currentTarget && onClose()}>
      <div className="modal-panel-in flex w-full min-w-0 max-w-lg flex-col gap-2 rounded-2xl bg-white p-4 text-gray-800 shadow-2xl">
        <textarea
          ref={ref}
          value={text}
          readOnly={saving}
          rows={3}
          placeholder="快速记一条…（回车提交，Shift+回车换行，Esc 取消）"
          className="resize-none rounded-lg border-0 bg-gray-50 px-3 py-2 text-sm outline-none ring-1 ring-gray-200 focus:ring-amber-400"
          onPaste={async (e) => {
            const image = [...e.clipboardData.files].find((f) => f.type.startsWith('image/'))
            if (!image) return
            e.preventDefault()
            const input = e.currentTarget
            const { selectionStart, selectionEnd } = input
            try {
              const md = await uploadImage(image)
              setText((v) => v.slice(0, selectionStart) + md + v.slice(selectionEnd))
            } catch {
              toast('图片上传失败')
            }
          }}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void submit()
            }
            if (e.key === 'Escape' && !saving && !anyPopupOpen) onClose()
          }}
        />
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="栏目" disabled={saving} value={status} className="min-w-0 rounded bg-gray-100 px-2 py-1 text-xs text-gray-600 outline-none" onChange={(e) => {
            setStatus(e.target.value)
            setGroupId('')
          }}>
            {columns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          {available.length > 0 && (
            <select aria-label="分组" disabled={saving} value={groupId} onChange={(e) => setGroupId(e.target.value)}
              className="min-w-0 rounded bg-gray-100 px-2 py-1 text-xs text-gray-600 outline-none">
              <option value="">默认分类</option>
              {available.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
            </select>
          )}
          <ScheduleButton
            value={schedule}
            disabled={saving}
            onChange={setSchedule}
            onOpenChange={setPickerOpen}
            onAfterClose={() => ref.current?.focus()}
          />
          <PriorityButton
            value={priority}
            disabled={saving}
            onChange={setPriority}
            onOpenChange={setPriorityOpen}
            onAfterClose={() => ref.current?.focus()}
          />
          <button disabled={saving || !text.trim()} className="btn-press ml-auto flex shrink-0 items-center gap-1 rounded-full bg-amber-400 px-3 py-1.5 text-xs text-amber-900 hover:bg-amber-300 disabled:opacity-60" onClick={submit}>
            <Send size={12} />
            保存
          </button>
        </div>
      </div>
    </div>
  )
}
