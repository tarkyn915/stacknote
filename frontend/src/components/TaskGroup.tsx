import { ChevronDown, MoreHorizontal, Plus, X } from 'lucide-react'
import { useRef, useState, type DragEvent, type ReactNode } from 'react'
import { COLUMN_MIME, type NoteGroup } from '../types'

interface Props {
  group: NoteGroup
  count: number
  open: boolean
  dragging: boolean
  highlighted: boolean
  onToggle: () => void
  onHover: () => void
  onDrop: (event: DragEvent<HTMLElement>) => void
  onAdd: (text: string) => Promise<boolean>
  onRename: (name: string) => void
  onRemove: () => void
  children: ReactNode
}

export function TaskGroup({
  group, count, open, dragging, highlighted, onToggle, onHover, onDrop, onAdd, onRename, onRemove, children,
}: Props) {
  const [menu, setMenu] = useState<'above' | 'below' | null>(null)
  const menuButton = useRef<HTMLButtonElement>(null)
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(group.name)
  const [adding, setAdding] = useState(false)
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  const startAdding = () => {
    if (!open) onToggle()
    setAdding(true)
    input.current?.focus()
  }

  const cancelAdding = () => {
    if (saving) return
    setAdding(false)
    setText('')
  }

  const addNote = async (keepOpen: boolean) => {
    if (!text.trim() || saving) return
    setSaving(true)
    try {
      if (await onAdd(text.trim())) {
        setText('')
        setAdding(keepOpen && document.activeElement === input.current)
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <section
      data-group-id={group.id}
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
        className="relative flex min-h-10 items-center gap-0.5 pl-2 pr-1"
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
            aria-expanded={open} title={group.name}
            className="flex min-h-10 min-w-0 flex-1 items-center gap-2 text-left text-sm font-medium text-gray-700"
            onClick={onToggle}
          >
            <ChevronDown size={15} className={`shrink-0 text-gray-500 motion-safe:transition-transform ${open ? '' : '-rotate-90'}`} />
            <span className="truncate">{group.name}</span>
            <span className="shrink-0 rounded-full bg-zinc-500/10 px-1.5 text-[11px] font-normal leading-5 tabular-nums text-gray-500">{count} 项</span>
          </button>
        )}
        <button title={`在${group.name}中新建便签`} aria-label={`在${group.name}中新建便签`} className="group-icon-btn" onClick={startAdding}>
          <Plus size={16} />
        </button>
        <button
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
          <div className={`absolute right-1 z-30 flex w-48 max-w-full flex-col rounded-lg bg-white p-1.5 text-xs text-gray-700 shadow-lg ring-1 ring-black/5 ${menu === 'above' ? 'bottom-full' : 'top-full'}`}>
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
      {open && <div className="flex flex-col gap-2 px-2 pb-2">
        {adding && (
          <form
            className="group-composer flex items-center gap-1 rounded-lg bg-white py-1 pl-3 pr-1 ring-1 ring-amber-400"
            onSubmit={(event) => {
              event.preventDefault()
              void addNote(false)
            }}
            onBlur={(event) => {
              if (!text.trim() && !event.currentTarget.contains(event.relatedTarget)) cancelAdding()
            }}
          >
            <input
              ref={input} autoFocus aria-label={`${group.name}新便签`} placeholder="回车连续添加"
              value={text} readOnly={saving}
              className="min-w-0 flex-1 bg-transparent text-sm text-gray-700 outline-none placeholder:text-gray-400"
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
                if (event.key === 'Escape') cancelAdding()
                if (event.key === 'Enter') {
                  event.preventDefault()
                  void addNote(true)
                }
              }}
            />
            <button type="submit" disabled={saving || !text.trim()} className="group-submit">添加</button>
            <button type="button" disabled={saving} aria-label="取消新增便签" className="group-icon-btn" onClick={cancelAdding}><X size={15} /></button>
          </form>
        )}
        {children}
        {!count && !adding && (
          <button className="min-h-9 rounded-lg border border-dashed border-gray-300 px-2 text-xs text-gray-500 hover:text-gray-600" onClick={startAdding}>
            <span className="group-drag-hint">拖拽便签至此，或</span>点击添加
          </button>
        )}
      </div>}
    </section>
  )
}
