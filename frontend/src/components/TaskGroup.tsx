import { ChevronDown, MoreHorizontal, Plus, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { COLUMN_MIME, EMPTY_SCHEDULE, type NoteGroup, type NoteSchedule, type Priority } from '../types'
import { PriorityButton } from './PriorityPicker'
import { ScheduleButton } from './SchedulePicker'

interface Props {
  group: NoteGroup
  count: number
  open: boolean
  dragging: boolean
  highlighted: boolean
  onToggle: () => void
  onHover: () => void
  onDrop: (event: DragEvent<HTMLElement>) => void
  onAdd: (text: string, schedule?: NoteSchedule, priority?: Priority | null) => Promise<boolean>
  onRename: (name: string) => void
  onRemove: () => void
  children: ReactNode
}

export function TaskGroup({
  group, count, open, dragging, highlighted, onToggle, onHover, onDrop, onAdd, onRename, onRemove, children,
}: Props) {
  const id = useId()
  const [transition, setTransition] = useState({ open, present: open, settled: open })
  const [menu, setMenu] = useState<'above' | 'below' | null>(null)
  const menuButton = useRef<HTMLButtonElement>(null)
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(group.name)
  const [adding, setAdding] = useState(false)
  const [text, setText] = useState('')
  const [schedule, setSchedule] = useState<NoteSchedule>(EMPTY_SCHEDULE)
  const [priority, setPriority] = useState<Priority | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [priorityOpen, setPriorityOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const anyPopupOpen = pickerOpen || priorityOpen

  if (transition.open !== open) {
    setTransition({ open, present: open || transition.present, settled: false })
  }

  useEffect(() => {
    if (transition.settled === open && transition.present === open) return
    const timer = setTimeout(() => setTransition({ open, present: open, settled: open }), 240)
    return () => clearTimeout(timer)
  }, [open, transition.present, transition.settled])

  const startAdding = () => {
    if (!open) onToggle()
    setAdding(true)
    input.current?.focus()
  }

  const cancelAdding = () => {
    if (saving) return
    setAdding(false)
    setText('')
    setSchedule(EMPTY_SCHEDULE)
    setPriority(null)
    setPickerOpen(false)
    setPriorityOpen(false)
  }

  const addNote = async (keepOpen: boolean) => {
    if (!text.trim() || saving) return
    setSaving(true)
    try {
      if (await onAdd(text.trim(), schedule.start_at || schedule.scheduled_at ? schedule : undefined, priority)) {
        setText('')
        setSchedule(EMPTY_SCHEDULE)
        setPriority(null)
        setAdding(keepOpen && document.activeElement === input.current)
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <section
      data-group-id={group.id}
      data-open={open}
      data-over={highlighted}
      className="task-group shrink-0 rounded-xl border border-gray-200/80 bg-black/[0.025] transition-colors"
      onDragOver={(event) => {
        if (!dragging || event.dataTransfer.types.includes(COLUMN_MIME)) return
        event.preventDefault()
        event.stopPropagation()
        onHover()
      }}
      onDrop={(event) => {
        if (!dragging || event.dataTransfer.types.includes(COLUMN_MIME)) return
        event.stopPropagation()
        event.preventDefault()
        onDrop(event)
      }}
    >
      <header
        className="relative flex min-h-10 items-center gap-0.5 px-1"
        onKeyDown={(event) => {
          if (menu && event.key === 'Escape') {
            setMenu(null)
            menuButton.current?.focus()
          }
        }}
      >
        {editing ? (
          <input
            autoFocus aria-label="重命名分组" maxLength={20} value={name}
            className="min-w-0 flex-1 rounded bg-white px-2 py-1 text-sm text-gray-700 outline-none ring-1 ring-amber-400"
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => setName(event.target.value)}
            onBlur={() => {
              setEditing(false)
              if (name.trim() && name.trim() !== group.name) onRename(name.trim())
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
              if (event.key === 'Enter') event.currentTarget.blur()
              if (event.key === 'Escape') setEditing(false)
            }}
          />
        ) : (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={id}
            title={group.name}
            className="flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-lg px-1 text-left text-sm font-medium text-gray-700 outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70"
            onClick={onToggle}
          >
            <ChevronDown size={15} className="task-group-chevron shrink-0 text-gray-500" />
            <span className="truncate">{group.name}</span>
            <span className="shrink-0 rounded-full bg-zinc-500/10 px-1.5 text-[11px] font-normal leading-5 tabular-nums text-gray-500">{count} 项</span>
          </button>
        )}
        <button type="button" title={`在${group.name}中新建便签`} aria-label={`在${group.name}中新建便签`} className="group-icon-btn" onClick={startAdding}>
          <Plus size={16} />
        </button>
        <button
          type="button"
          ref={menuButton} title="分组菜单" aria-label={`${group.name}分组菜单`} aria-expanded={!!menu}
          className="group-icon-btn"
          onClick={(event) => {
            const button = event.currentTarget.getBoundingClientRect()
            const bottom = event.currentTarget.closest('.board-scroll')?.getBoundingClientRect().bottom ?? window.innerHeight
            setMenu(menu ? null : bottom - button.bottom < 110 ? 'above' : 'below')
          }}
        >
          <MoreHorizontal size={16} />
        </button>
        {menu && <>
          <div className="fixed inset-0 z-20" onClick={() => setMenu(null)} />
          <div className={`absolute right-1 z-30 flex w-48 max-w-full flex-col rounded-lg bg-white p-1.5 text-xs text-gray-700 shadow-lg ring-1 ring-black/5 ${menu === 'above' ? 'menu-pop-in-up bottom-full' : 'menu-pop-in top-full'}`}>
            <button
              autoFocus className="min-h-9 rounded px-3 py-2 text-left hover:bg-gray-100"
              onClick={() => {
                setName(group.name)
                setEditing(true)
                setMenu(null)
              }}
            >重命名分组</button>
            <button
              className="min-h-9 rounded px-3 py-2 text-left text-red-500 hover:bg-gray-100"
              onClick={() => {
                setMenu(null)
                onRemove()
              }}
            >删除分组（保留便签）</button>
          </div>
        </>}
      </header>
      <div id={id} className="task-group-content" aria-hidden={!open} {...{ inert: open ? undefined : '' }}>
        <div className={`min-h-0 ${open && transition.settled ? 'overflow-visible' : 'overflow-hidden'}`}>
          {transition.present && (
            <div className="flex flex-col gap-2 px-2 pb-2">
              {adding && (
                <form
                  className="group-composer composer-in flex flex-col gap-1.5 rounded-lg bg-white p-2 ring-1 ring-amber-400"
                  onSubmit={(event) => {
                    event.preventDefault()
                    void addNote(false)
                  }}
                  onBlur={(event) => {
                    if (!anyPopupOpen && !text.trim() && !schedule.start_at && !schedule.scheduled_at && !priority && !event.currentTarget.contains(event.relatedTarget)) {
                      cancelAdding()
                    }
                  }}
                >
                  <input
                    ref={input} autoFocus aria-label={`${group.name}新便签`} placeholder="回车连续添加"
                    value={text} readOnly={saving}
                    className="min-w-0 w-full bg-transparent px-0.5 text-sm text-gray-700 outline-none placeholder:text-gray-400"
                    onChange={(event) => setText(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
                      if (event.key === 'Escape' && !anyPopupOpen) cancelAdding()
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        void addNote(true)
                      }
                    }}
                  />
                  <div className="flex flex-wrap items-center gap-1 border-t border-gray-100 pt-1.5">
                    <ScheduleButton
                      value={schedule}
                      disabled={saving}
                      onChange={setSchedule}
                      onOpenChange={setPickerOpen}
                      onAfterClose={() => input.current?.focus()}
                    />
                    <PriorityButton
                      value={priority}
                      disabled={saving}
                      onChange={setPriority}
                      onOpenChange={setPriorityOpen}
                      onAfterClose={() => input.current?.focus()}
                    />
                    <div className="ml-auto flex shrink-0 items-center gap-0.5">
                      <button type="submit" disabled={saving || !text.trim()} className="group-submit !h-7 px-2">添加</button>
                      <button type="button" disabled={saving} aria-label="取消新增便签" className="group-icon-btn !h-7 !w-7" onClick={cancelAdding}><X size={14} /></button>
                    </div>
                  </div>
                </form>
              )}
              {children}
              {!count && !adding && (
                <button
                  type="button"
                  className="empty-placeholder min-h-9 rounded-lg border border-dashed border-gray-300 px-2 text-xs text-gray-500 transition-colors hover:border-amber-400 hover:bg-amber-400/5 hover:text-gray-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70"
                  onClick={startAdding}
                >
                  <span className="group-drag-hint">拖拽便签至此，或</span>点击添加
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
