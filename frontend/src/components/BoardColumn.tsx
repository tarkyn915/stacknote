import { Archive, ChevronsDownUp, ChevronsUpDown, FolderPlus, Plus, X } from 'lucide-react'
import { useRef, useState, type DragEvent, type ReactNode } from 'react'
import { COLUMN_MIME, COLORS, COLOR_LIST, EMPTY_SCHEDULE, type Column, type NoteSchedule, type Priority } from '../types'
import { startGhost } from '../lib/ghost'
import { useCanHover } from '../lib/useCanHover'
import { PriorityButton } from './PriorityPicker'
import { ScheduleButton } from './SchedulePicker'

interface Props {
  column: Column
  count: number
  placeholder: boolean
  removable: boolean
  draggable?: boolean
  dragging?: boolean
  highlightGap: boolean
  onDrop: (e: DragEvent<HTMLElement>) => void
  onHoverColumn: (after: boolean) => void
  onHoverGap: () => void
  onLeaveColumn: () => void
  onDragColumn: (id: string | null) => void
  onRename: (name: string) => void
  onColor: (color: Column['color']) => void
  onRemove: () => void
  onArchive: () => void
  onAdd: (text: string, schedule?: NoteSchedule, priority?: Priority | null) => Promise<boolean> | void
  onAddGroup: (name: string) => Promise<boolean>
  allGroupsClosed?: boolean
  onToggleGroups?: () => void
  done?: boolean
  hideHeader?: boolean
  children: ReactNode
}

export function BoardColumn({
  column, count, placeholder, removable, draggable, dragging, highlightGap, done, hideHeader, onDrop,
  onHoverColumn, onHoverGap, onLeaveColumn, onDragColumn, onRename, onColor, onRemove, onArchive,
  onAdd, onAddGroup, allGroupsClosed, onToggleGroups, children,
}: Props) {
  const canHover = useCanHover()
  const ref = useRef<HTMLElement>(null)
  const [editing, setEditing] = useState(false)
  const [palette, setPalette] = useState(false)
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState(column.name)
  const [text, setText] = useState('')
  const [schedule, setSchedule] = useState<NoteSchedule>(EMPTY_SCHEDULE)
  const [priority, setPriority] = useState<Priority | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [priorityOpen, setPriorityOpen] = useState(false)
  const [savingNote, setSavingNote] = useState(false)
  const noteInputRef = useRef<HTMLInputElement>(null)
  const [groupName, setGroupName] = useState('')
  const [addingGroup, setAddingGroup] = useState(false)
  const [savingGroup, setSavingGroup] = useState(false)
  const anyPopupOpen = pickerOpen || priorityOpen

  const closeNoteForm = () => {
    if (savingNote) return
    setAdding(false)
    setText('')
    setSchedule(EMPTY_SCHEDULE)
    setPriority(null)
    setPickerOpen(false)
    setPriorityOpen(false)
  }

  const submitNote = async () => {
    const value = text.trim()
    if (!value || savingNote) return
    setSavingNote(true)
    try {
      const ok = await onAdd(value, schedule.start_at || schedule.scheduled_at ? schedule : undefined, priority)
      if (ok !== false) {
        setAdding(false)
        setText('')
        setSchedule(EMPTY_SCHEDULE)
        setPriority(null)
        setPickerOpen(false)
        setPriorityOpen(false)
      }
    } finally {
      setSavingNote(false)
    }
  }

  const submit = () => {
    setEditing(false)
    if (draft.trim() && draft.trim() !== column.name) onRename(draft.trim())
  }

  const closeGroupForm = () => {
    setGroupName('')
    setAddingGroup(false)
  }

  const createGroup = async () => {
    if (!groupName.trim() || savingGroup) return
    setSavingGroup(true)
    try {
      if (await onAddGroup(groupName.trim())) closeGroupForm()
    } finally {
      setSavingGroup(false)
    }
  }

  return (
    <section
      ref={ref}
      data-over={highlightGap || undefined}
      className={`board-column flex h-full min-h-0 flex-1 flex-col rounded-xl bg-white/60 p-2.5 transition-[opacity,background-color,box-shadow] duration-300 ${hideHeader ? 'min-w-0' : 'min-w-[300px] max-w-[500px]'} ${
        dragging ? 'opacity-40' : ''
      }`}
      onDragOver={(e) => {
        e.preventDefault()
        if (e.dataTransfer.types.includes(COLUMN_MIME)) {
          const rect = e.currentTarget.getBoundingClientRect()
          onHoverColumn(e.clientX > rect.left + rect.width / 2)
        } else {
          onHoverGap()
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) onLeaveColumn()
      }}
      onDrop={(e) => {
        e.preventDefault()
        onDrop(e)
      }}
    >
      {!hideHeader && (
        <header
            draggable={draggable && !editing}
            title={draggable ? '拖动调整列顺序' : undefined}
            className={`group relative flex items-center gap-2 px-0.5 pb-2 pt-1 text-sm text-gray-500 ${draggable ? 'cursor-grab' : ''}`}
            onDragStart={(e) => {
              e.dataTransfer.setData(COLUMN_MIME, column.id)
              e.dataTransfer.effectAllowed = 'move'
              onDragColumn(column.id)
              startGhost(e, ref.current!, 3)
            }}
            onDragEnd={() => onDragColumn(null)}
            onMouseLeave={canHover ? () => setPalette(false) : undefined}
          >
            <button
              title="列颜色"
              className="h-3.5 w-3.5 shrink-0 rounded-full ring-1 ring-black/20 hover:ring-2 hover:ring-gray-500"
              style={{ backgroundColor: COLORS[column.color].hex }}
              onClick={() => setPalette((v) => !v)}
            />
            {palette && !canHover && <div className="fixed inset-0 z-[5]" onClick={() => setPalette(false)} />}
            {palette && (
              <div className="menu-pop-in-left absolute left-0 top-7 z-20 flex gap-1.5 rounded-full bg-white p-1.5 shadow-lg ring-1 ring-black/5">
                {COLOR_LIST.map((c) => (
                  <button
                    key={c}
                    title={c}
                    className={`h-4 w-4 rounded-full ring-1 ring-black/10 hover:ring-2 hover:ring-gray-500 ${c === column.color ? 'ring-2 ring-gray-700' : ''}`}
                    style={{ backgroundColor: COLORS[c].hex }}
                    onClick={() => {
                      setPalette(false)
                      if (c !== column.color) onColor(c)
                    }}
                  />
                ))}
              </div>
            )}
            {editing ? (
              <input
                autoFocus
                value={draft}
                maxLength={20}
                className="min-w-0 flex-1 rounded border-none bg-white px-1 text-sm text-gray-700 outline-none ring-1 ring-amber-400"
                onChange={(e) => setDraft(e.target.value)}
                onBlur={submit}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') submit()
                  if (e.key === 'Escape') {
                    setDraft(column.name)
                    setEditing(false)
                  }
                }}
              />
            ) : (
              <span
                title="点击重命名"
                className="flex-1 cursor-text truncate"
                onClick={() => {
                  setDraft(column.name)
                  setEditing(true)
                }}
              >
                {column.name} <span className="text-xs text-gray-400">{count}</span>
              </span>
            )}
            {done ? (
              <button title="一键归档本列" className="col-btn hover:text-gray-700" onClick={onArchive}>
                <Archive size={14} />
              </button>
            ) : (
              <>
                <button title="一键归档此列" className={`col-btn hover:text-gray-700 ${canHover ? 'hidden group-hover:block' : ''}`} onClick={onArchive}>
                  <Archive size={14} />
                </button>
                {allGroupsClosed !== undefined && onToggleGroups && (
                  <button
                    title={allGroupsClosed ? '全部展开分组' : '全部收起分组'}
                    aria-label={allGroupsClosed ? '全部展开分组' : '全部收起分组'}
                    className="col-btn hover:text-gray-700"
                    onClick={onToggleGroups}
                  >
                    {allGroupsClosed ? <ChevronsUpDown size={14} /> : <ChevronsDownUp size={14} />}
                  </button>
                )}
                <button
                  title="新建分组"
                  aria-label="新建分组"
                  className="col-btn hover:text-gray-700"
                  onClick={() => {
                    if (adding) closeNoteForm()
                    setAddingGroup(true)
                  }}
                >
                  <FolderPlus size={14} />
                </button>
                <button
                  title="在此列新建便签"
                  aria-label="在此列新建便签"
                  className="col-btn hover:text-gray-700"
                  onClick={() => {
                    if (addingGroup) closeGroupForm()
                    setAdding(true)
                  }}
                >
                  <Plus size={14} />
                </button>
              </>
            )}
            {removable && (
              <button title="删除此列" className={`col-btn hover:text-red-500 ${canHover ? 'hidden group-hover:block' : ''}`} onClick={onRemove}>
                <X size={14} />
              </button>
            )}
          </header>
          )}
      {!done && (addingGroup ? (
          <form
            className="group-composer composer-in mb-2 flex shrink-0 items-center gap-1 rounded-lg border border-amber-400/60 bg-white py-1 pl-2 pr-1"
            onSubmit={(event) => {
              event.preventDefault()
              void createGroup()
            }}
          >
            <input
              autoFocus aria-label="分组名称" placeholder="分组名称，如购物清单" maxLength={20}
              value={groupName} readOnly={savingGroup}
              className="min-w-0 flex-1 bg-transparent px-1 text-sm text-gray-700 outline-none"
              onChange={(event) => setGroupName(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
                if (event.key === 'Escape' && !savingGroup) closeGroupForm()
              }}
            />
            <button type="submit" disabled={savingGroup || !groupName.trim()} className="group-submit">创建</button>
            <button type="button" disabled={savingGroup} aria-label="取消新建分组" className="group-icon-btn" onClick={closeGroupForm}><X size={15} /></button>
          </form>
        ) : hideHeader ? (
          <div className="mb-2 flex shrink-0 items-center justify-between gap-1">
            <button className="group-tool-btn" onClick={() => setAddingGroup(true)}>
              <FolderPlus size={14} />新建分组
            </button>
            {allGroupsClosed !== undefined && onToggleGroups && (
              <button className="group-tool-btn" onClick={onToggleGroups}>
                {allGroupsClosed ? <ChevronsUpDown size={14} /> : <ChevronsDownUp size={14} />}
                {allGroupsClosed ? '全部展开' : '全部收起'}
              </button>
            )}
          </div>
        ) : null)}
      <div className="flex min-h-24 flex-1 flex-col gap-3 px-0.5 pb-0.5 board-scroll min-h-0 overflow-y-auto">
        {adding && (
          <form
            className="composer-in flex flex-col gap-2 rounded-lg bg-white p-2.5 text-sm shadow-sm ring-1 ring-amber-400"
            onSubmit={(e) => {
              e.preventDefault()
              void submitNote()
            }}
            onBlur={(e) => {
              if (!anyPopupOpen && !text.trim() && !schedule.start_at && !schedule.scheduled_at && !priority && !e.currentTarget.contains(e.relatedTarget)) {
                closeNoteForm()
              }
            }}
          >
            <input
              ref={noteInputRef}
              autoFocus
              value={text}
              readOnly={savingNote}
              placeholder="写点什么… 回车创建"
              className="w-full bg-transparent px-0.5 text-sm text-gray-700 outline-none placeholder:text-gray-400"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
                if (e.key === 'Escape' && !anyPopupOpen) closeNoteForm()
              }}
            />
            <div className="flex flex-wrap items-center gap-1.5 border-t border-gray-100 pt-1.5">
              <ScheduleButton
                value={schedule}
                disabled={savingNote}
                onChange={setSchedule}
                onOpenChange={setPickerOpen}
                onAfterClose={() => noteInputRef.current?.focus()}
              />
              <PriorityButton
                value={priority}
                disabled={savingNote}
                onChange={setPriority}
                onOpenChange={setPriorityOpen}
                onAfterClose={() => noteInputRef.current?.focus()}
              />
              <div className="ml-auto flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  disabled={savingNote}
                  aria-label="取消新建便签"
                  className="rounded-md px-2 py-1 text-xs text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600"
                  onClick={closeNoteForm}
                >
                  取消
                </button>
                <button type="submit" disabled={savingNote || !text.trim()} className="group-submit !h-7 px-2.5">
                  创建
                </button>
              </div>
            </div>
          </form>
        )}
        {placeholder && !adding ? (
          <button
            type="button"
            className="empty-placeholder flex min-h-24 w-full cursor-pointer items-center justify-center rounded-xl border border-dashed border-gray-300 text-xs text-gray-400 transition-colors hover:border-amber-400 hover:bg-amber-400/5 hover:text-gray-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70"
            onClick={() => setAdding(true)}
          >
            {canHover ? '拖拽至此，或点击直接新建' : '点击直接新建便签'}
          </button>
        ) : (
          children
        )}
      </div>
    </section>
  )
}
